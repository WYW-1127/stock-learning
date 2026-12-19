// 离线评估 runner — 真实 LLM + 真实工具,零侵入复用 runAgent 的 onEvent 事件流
// 用法:
//   node evals/run.mjs                    全量跑(增量写 reports/run-<时间戳>.jsonl)
//   node evals/run.mjs --only QA-001,GA-001 只跑指定用例(试跑/复验)
//   node evals/run.mjs --resume            接着最近一次未完成的 run-*.jsonl 继续跑
// 前置:~/.stock-learning/ai.json 已配置(或 ZHIPU_API_KEY 环境变量;AI_CONFIG_PATH 可重定向)
// 隔离:DATA_DIR 指向 evals/fixture(只读持仓/流水;每用例前清 chat.json 实现用例间隔离,
//       多轮用例内部不清以延续上下文);节流用 __resetThrottleForTest 复位(测试钩子复用)
// 注意:env 必须在动态 import agent/store 之前设好(模块加载时读 DATA_DIR)
// 逻辑与编排在 runner.mjs(可注入依赖,已有单测);本文件只做 CLI 接线
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, runSuite } from './runner.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_DIR = path.join(__dirname, 'fixture');
process.env.DATA_DIR = FIXTURE_DIR;
const CHAT_FILE = path.join(FIXTURE_DIR, 'chat.json');
const CASES = JSON.parse(fs.readFileSync(path.join(__dirname, 'cases.json'), 'utf8'));
const REPORT_DIR = path.join(__dirname, 'reports');

async function main() {
  const { runAgent, __resetThrottleForTest } = await import('../src/ai/agent.js');
  const { loadAiConfig } = await import('../src/ai/llm.js');
  const { scoreTurn, aggregate, renderMarkdown } = await import('./scoring.mjs');

  const cfg = loadAiConfig();
  if (!cfg) {
    console.error('AI 未配置:请先在 ~/.stock-learning/ai.json 填入 apiKey(或设 ZHIPU_API_KEY)');
    process.exit(1);
  }

  const { only, resume } = parseArgs(process.argv.slice(2));
  try {
    await runSuite({
      cases: CASES, only, resume, reportDir: REPORT_DIR, chatFile: CHAT_FILE, cfg,
      runAgent, resetThrottle: __resetThrottleForTest, scoreTurn, aggregate, renderMarkdown,
      log: console.log,
    });
  } catch (err) {
    if (err.code === 'NO_RESUME_FILE') {
      console.error(err.message);
      process.exit(1);
    }
    throw err;
  }
}

main().catch((err) => { console.error('eval runner crashed:', err); process.exit(1); });
