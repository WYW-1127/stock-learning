// 进程级启动恢复集成:import index.js 时 store.init() 读取真实 DATA_DIR
// 主文件损坏 → 从 .bak 恢复并打印 ASCII 提示;无 .bak → 回退默认;HTTP 接口直接读到恢复后的数据
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const mocks = vi.hoisted(() => ({
  market: {
    getTradingDates: vi.fn(),
    getQuotes: vi.fn(),
    getIndices: vi.fn(),
    getKline: vi.fn(),
    getMinuteTimeline: vi.fn(),
    search: vi.fn(),
    getFundamentals: vi.fn(),
  },
  runAgent: vi.fn(),
}));

vi.mock('../src/market.js', () => ({ market: mocks.market }));
vi.mock('../src/ai/agent.js', () => ({ runAgent: mocks.runAgent }));

// 损坏数据必须在 import index.js(触发 store.init())之前写好
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stock-recovery-'));
const DATA_DIR = path.join(root, 'data');
const AI_CONFIG = path.join(root, 'ai.json');
fs.mkdirSync(DATA_DIR, { recursive: true });

const GOOD_ACCOUNT = { initialCash: 100000, cash: 88888.88, createdAt: '2026-06-01T00:00:00.000Z' };
const GOOD_POSITIONS = {
  sz000001: {
    symbol: 'sz000001', name: '平安银行', board: 'main',
    lots: [{ qty: 100, date: '2026-06-02', cost: 1000 }],
  },
};
fs.writeFileSync(path.join(DATA_DIR, 'account.json.bak'), JSON.stringify(GOOD_ACCOUNT));
fs.writeFileSync(path.join(DATA_DIR, 'account.json'), '{这不是合法JSON'); // 主文件损坏,有 .bak
fs.writeFileSync(path.join(DATA_DIR, 'positions.json.bak'), JSON.stringify(GOOD_POSITIONS));
fs.writeFileSync(path.join(DATA_DIR, 'positions.json'), 'not json'); // 主文件损坏,有 .bak
fs.writeFileSync(path.join(DATA_DIR, 'watchlist.json'), '<<<损坏且无备份>>>'); // 无 .bak → 默认
fs.writeFileSync(path.join(DATA_DIR, 'trades.json'), '{broken'); // 无 .bak → 空数组
fs.writeFileSync(path.join(DATA_DIR, 'snapshots.json'), '[1,2'); // 无 .bak → 空对象

process.env.DATA_DIR = DATA_DIR;
process.env.AI_CONFIG_PATH = AI_CONFIG;
for (const k of ['ZHIPU_API_KEY', 'AI_MODEL', 'AI_BASE_URL', 'AI_REASONING_EFFORT', 'AUTH_USER', 'AUTH_PASS']) {
  delete process.env[k];
}

// 捕获 import 期间 store.init() 打印的恢复提示(只收 [store] 前缀)
const initLogs = [];
const origLog = console.log;
console.log = (...args) => {
  const line = args.join(' ');
  if (line.startsWith('[store]')) initLogs.push(line);
};
let app;
try {
  ({ app } = await import('../src/index.js'));
} finally {
  console.log = origLog;
}

let server;
let baseUrl;
beforeAll(async () => {
  mocks.market.getTradingDates.mockResolvedValue(['2026-12-18']);
  mocks.market.getQuotes.mockResolvedValue({
    sz000001: { name: '平安银行', last: 10, limitUp: 11, limitDown: 9 },
  });
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(root, { recursive: true, force: true });
});

async function get(p) {
  const res = await fetch(baseUrl + p);
  return { status: res.status, json: await res.json() };
}

describe('应用启动时存储损坏恢复(index.js 调 store.init)', () => {
  it('启动日志打印 ASCII 恢复提示:有 .bak 的 restored-from-bak、无 .bak 的 reset-to-default', () => {
    expect(initLogs).toContain('[store] account.json restored-from-bak');
    expect(initLogs).toContain('[store] positions.json restored-from-bak');
    expect(initLogs).toContain('[store] watchlist.json reset-to-default');
    expect(initLogs).toContain('[store] trades.json reset-to-default');
    expect(initLogs).toContain('[store] snapshots.json reset-to-default');
    expect(initLogs.some((l) => /[^\x00-\x7F]/.test(l))).toBe(false); // 控制台可能是 GBK,日志只用 ASCII
  });

  it('主文件已用 .bak 重写为合法 JSON;GET /api/account 读到恢复后的现金与持仓', async () => {
    expect(JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'account.json'), 'utf8'))).toEqual(GOOD_ACCOUNT);
    expect(JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'positions.json'), 'utf8'))).toEqual(GOOD_POSITIONS);

    const r = await get('/api/account');
    expect(r.status).toBe(200);
    expect(r.json.ok).toBe(true);
    expect(r.json.account.cash).toBe(88888.88);
    expect(r.json.positions).toHaveLength(1);
    expect(r.json.positions[0]).toMatchObject({
      symbol: 'sz000001', totalQty: 100, availableQty: 100, costPrice: 10, last: 10, marketValue: 1000, pnl: 0,
    });
    expect(r.json.totalAssets).toBe(89888.88);
  });

  it('无备份的损坏文件回退默认:自选为默认两只、流水为空、快照为对象', async () => {
    expect((await get('/api/watchlist')).json.watchlist).toEqual(['sh600519', 'sz000001']);
    expect((await get('/api/trades')).json.trades).toEqual([]);
    const review = await get('/api/review/summary');
    expect(typeof review.json.snapshots).toBe('object');
    expect(Array.isArray(review.json.snapshots)).toBe(false); // 原损坏内容是数组 [1,2,已回退为空对象
    expect(review.json.summary.closedCount).toBe(0);
  });
});
