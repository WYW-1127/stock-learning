// E2E 后端启动器 — 由 Playwright webServer 以 `node --import ./upstream-mock.mjs ./start-server.mjs` 拉起
// 职责:全新临时 DATA_DIR + 失效的 AI 配置路径 + 指定端口(仅本机访问),然后启动真实 server/src/index.js
// 上游行情已在 preload 里替换为进程内模拟;这里绝不触碰仓库 data/ 与用户真实 ~/.stock-learning/ai.json
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const distIndex = path.join(ROOT, 'web', 'dist', 'index.html');
if (!fs.existsSync(distIndex)) {
  console.error('[e2e] 缺少 web/dist,请先执行: npm --prefix web run build');
  process.exit(1);
}

const PORT = String(process.env.E2E_PORT || 18090);
const dataRoot = path.join(os.tmpdir(), 'stock-learning-e2e');
const dataDir = path.join(dataRoot, 'data');
fs.rmSync(dataRoot, { recursive: true, force: true }); // 每次都是全新数据:10 万初始资金、默认自选
fs.mkdirSync(dataDir, { recursive: true });

// 隔离:清掉外部 AI Key/鉴权/数据目录等环境变量,避免开发机环境污染测试结果
for (const k of [
  'ZHIPU_API_KEY', 'AI_MODEL', 'AI_BASE_URL', 'AI_REASONING_EFFORT',
  'AUTH_USER', 'AUTH_PASS', 'DATA_DIR', 'AI_CONFIG_PATH', 'PORT',
]) {
  delete process.env[k];
}
process.env.DATA_DIR = dataDir;
process.env.AI_CONFIG_PATH = path.join(dataRoot, 'ai.json'); // 不存在 → AI 未配置,不会请求 LLM
process.env.PORT = PORT;

const cleanup = () => {
  try { fs.rmSync(dataRoot, { recursive: true, force: true }); } catch {}
};
process.on('exit', cleanup);
for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK']) {
  process.on(sig, () => { cleanup(); process.exit(0); });
}

const { startServer } = await import('../server/src/index.js');
startServer();
