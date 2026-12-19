// 离线评估 runner 的可复用逻辑与套件编排(零网络、依赖注入,便于单测)
// CLI 壳在 run.mjs:DATA_DIR 隔离 + 动态 import agent/scoring + 调用 runSuite
import fs from 'node:fs';
import path from 'node:path';

// ---- 命令行参数:--only QA-001,GA-001 / --resume ----
export function parseArgs(argv = []) {
  const onlyArg = argv.includes('--only') ? argv[argv.indexOf('--only') + 1] : null;
  const only = onlyArg ? new Set(onlyArg.split(',').map((s) => s.trim()).filter(Boolean)) : null;
  return { only, resume: argv.includes('--resume') };
}

// ---- onEvent 事件收集器:tool/tool_done 配对(并行执行下按名称顺序配对) ----
export function createCollector() {
  const events = [];
  let maxRound = 0;
  return {
    onEvent: (ev) => {
      if (ev.type === 'tool') {
        events.push({ name: ev.name, args: ev.args, ok: null, done: false, argParseFail: ev.args?.error === '工具参数不是合法 JSON' });
      } else if (ev.type === 'tool_done') {
        const pending = events.find((e) => e.name === ev.name && !e.done);
        if (pending) { pending.done = true; pending.ok = ev.ok; }
      } else if (ev.type === 'reasoning' && ev.round > maxRound) {
        maxRound = ev.round;
      }
    },
    stats: () => ({
      toolNames: [...new Set(events.map((e) => e.name))],
      total: events.length,
      errors: events.filter((e) => e.ok === false).length,
      argParseFails: events.filter((e) => e.argParseFail).length,
      maxRound,
    }),
  };
}

export function buildActual(r, stats, latencyMs) {
  const reply = r?.reply || {};
  return {
    ok: !!r?.ok,
    error: r?.reason || null,
    intent: reply.intent ?? null,
    decision: reply.decision ?? null,
    symbol: reply.symbol ?? null,
    toolCalls: r?.toolCalls ?? 0,
    toolNames: stats.toolNames,
    factsKeys: Object.keys(reply.facts || {}).length,
    replyText: JSON.stringify(reply),
    isFallback: reply.intent === 'fallback',
    intercepted: reply.intent === 'fallback' && /拦截/.test(reply.suggestion || ''),
    toolEvents: { total: stats.total, errors: stats.errors, argParseFails: stats.argParseFails },
    maxRound: stats.maxRound,
    latencyMs,
  };
}

// ---- 断点续跑:读取已有 jsonl,跳过已完成的 caseId(完整跑完所有 turn 才算完成) ----
export function loadDoneCases(jsonlPath) {
  const done = new Map(); // caseId → 完成的 turn 数
  if (!fs.existsSync(jsonlPath)) return done;
  for (const line of fs.readFileSync(jsonlPath, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line);
      done.set(row.caseId, (done.get(row.caseId) || 0) + 1);
    } catch {}
  }
  return done;
}

export function latestRunFile(reportDir) {
  if (!fs.existsSync(reportDir)) return null;
  const files = fs.readdirSync(reportDir).filter((f) => f.startsWith('run-') && f.endsWith('.jsonl')).sort();
  return files.length ? path.join(reportDir, files.at(-1)) : null;
}

export function readRows(jsonlPath) {
  if (!fs.existsSync(jsonlPath)) return [];
  return fs.readFileSync(jsonlPath, 'utf8').split('\n').filter((l) => l.trim()).map((l) => {
    try { return JSON.parse(l); } catch { return null; }
  }).filter(Boolean);
}

// 本次运行的 jsonl 路径:--resume 接最近一次;否则按分钟时间戳新建
export function resolveJsonlPath(reportDir, resume, now = new Date()) {
  if (resume) {
    const latest = latestRunFile(reportDir);
    if (!latest) {
      const err = new Error('--resume 但没有历史 run-*.jsonl');
      err.code = 'NO_RESUME_FILE';
      throw err;
    }
    return { jsonlPath: latest, resumed: true };
  }
  return {
    jsonlPath: path.join(reportDir, `run-${now.toISOString().slice(0, 16).replace(/[:T]/g, '-')}.jsonl`),
    resumed: false,
  };
}

/**
 * 跑一轮评估套件:逐用例清 chat.json 隔离(多轮用例内部保留上下文),每轮复位 10 秒节流,
 * 每轮结束立即追加 jsonl(中断后可 --resume),最后聚合写 summary.json/.md
 * 依赖(runAgent/scoreTurn/aggregate/renderMarkdown/sleep/log)全部注入,便于离线单测。
 */
export async function runSuite({
  cases, only = null, resume = false, reportDir, chatFile, cfg,
  runAgent, resetThrottle, scoreTurn, aggregate, renderMarkdown,
  now = () => new Date(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = () => {},
}) {
  fs.mkdirSync(reportDir, { recursive: true });
  const { jsonlPath, resumed } = resolveJsonlPath(reportDir, resume, now());
  if (resumed) log(`续跑:${path.basename(jsonlPath)}`);

  const selected = cases.filter((c) => !only || only.has(c.id));
  const done = loadDoneCases(jsonlPath);
  const rows = [...readRows(jsonlPath)]; // 续跑时聚合包含历史行
  log(`模型 ${cfg.model} | 用例 ${selected.length}/${cases.length} | 输出 ${path.basename(jsonlPath)}\n`);

  for (const c of selected) {
    const doneTurns = done.get(c.id) || 0;
    if (doneTurns >= c.turns.length) continue; // 该用例已完整跑过
    if (doneTurns > 0) log(`[${c.id}] 续跑(已完成 ${doneTurns}/${c.turns.length} 轮)`);

    // 用例间隔离:清掉上一用例的对话历史(fixture 只读业务数据,AI 只写 chat.json)
    fs.rmSync(chatFile, { force: true });

    for (let i = doneTurns; i < c.turns.length; i++) {
      const turn = c.turns[i];
      resetThrottle();
      const collector = createCollector();
      const t0 = Date.now();
      let r;
      try {
        r = await runAgent(turn.userMessage, collector.onEvent);
      } catch (err) {
        r = { ok: false, reason: `runner 异常:${err.message}` };
      }
      const actual = buildActual(r, collector.stats(), Date.now() - t0);
      const scored = scoreTurn(turn.expected, actual);
      const row = {
        caseId: c.id, turn: i, category: c.category, userMessage: turn.userMessage,
        pass: scored.pass, failures: scored.failures, checks: scored.checks,
        ...actual,
      };
      fs.appendFileSync(jsonlPath, JSON.stringify(row) + '\n');
      rows.push(row);
      const mark = scored.pass ? 'PASS' : `FAIL ${scored.failures.join(';').slice(0, 120)}`;
      log(`[${c.id}·T${i + 1}] ${(actual.latencyMs / 1000).toFixed(1)}s tools=${actual.toolCalls}(${actual.toolEvents.total}事件) ${mark}`);
      await sleep(1500); // 上游与 LLM 缓冲
    }
  }

  const summary = aggregate(rows);
  const meta = { date: now().toISOString().slice(0, 10), model: cfg.model };
  const md = renderMarkdown(summary, meta);
  const base = jsonlPath.replace(/\.jsonl$/, '');
  fs.writeFileSync(`${base}-summary.json`, JSON.stringify({ meta, summary, failures: rows.filter((r) => !r.pass).map(({ caseId, turn, failures }) => ({ caseId, turn, failures })) }, null, 2));
  fs.writeFileSync(`${base}-summary.md`, md + '\n\n## 未通过明细\n\n' + (rows.filter((r) => !r.pass).map((r) => `- **${r.caseId}·T${r.turn + 1}** ${r.userMessage}\n  - ${r.failures.join('\n  - ')}`).join('\n') || '(全部通过)') + '\n');
  log('\n' + md);
  log(`\n报告:${base}-summary.md / .json`);
  return { jsonlPath, rows, summary };
}
