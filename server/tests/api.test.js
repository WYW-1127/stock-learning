// HTTP 接口集成测试:导入真实 app(进程内监听随机端口),market 与 AI agent 用 mock
// 存储走临时 DATA_DIR,AI 配置走临时 AI_CONFIG_PATH;不碰真实 data/、不碰真实 key、不发外部网络
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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

// ---- 环境隔离:必须在 import 应用模块之前设置 ----
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stock-api-'));
const DATA_DIR = path.join(root, 'data');
const AI_CONFIG = path.join(root, 'ai.json');
process.env.DATA_DIR = DATA_DIR;
process.env.AI_CONFIG_PATH = AI_CONFIG;
for (const k of ['ZHIPU_API_KEY', 'AI_MODEL', 'AI_BASE_URL', 'AI_REASONING_EFFORT', 'AUTH_USER', 'AUTH_PASS']) {
  delete process.env[k];
}

const { app } = await import('../src/index.js');
const { clearAiConfig, __resetVerifyThrottleForTest } = await import('../src/ai/llm.js');

const now = new Date();
const TODAY = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

const dataFile = (name) => path.join(DATA_DIR, `${name}.json`);
function writeData(name, data) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(dataFile(name), JSON.stringify(data, null, 2));
}
const readData = (name) => JSON.parse(fs.readFileSync(dataFile(name), 'utf8'));

function seedDefault({
  cash = 100000,
  positions = {},
  trades = [],
  watchlist = ['sh600519', 'sz000001'],
  snapshots = {},
} = {}) {
  writeData('account', { initialCash: 100000, cash, createdAt: '2026-06-01T00:00:00.000Z' });
  writeData('positions', positions);
  writeData('trades', trades);
  writeData('watchlist', watchlist);
  writeData('snapshots', snapshots);
  fs.rmSync(dataFile('chat'), { force: true });
}

let quoteMap;
function defaultQuotes() {
  return {
    sz000001: { name: '平安银行', last: 10, limitUp: 11, limitDown: 9 },
    sh600519: { name: '贵州茅台', last: 1500, limitUp: 1650, limitDown: 1350 },
    sh688001: { name: '华兴源创', last: 20, limitUp: 24, limitDown: 16 },
  };
}

let server;
let baseUrl;

beforeAll(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(root, { recursive: true, force: true });
});

beforeEach(() => {
  vi.clearAllMocks();
  for (const k of ['ZHIPU_API_KEY', 'AI_MODEL', 'AI_BASE_URL', 'AI_REASONING_EFFORT']) delete process.env[k];
  seedDefault();
  clearAiConfig();
  __resetVerifyThrottleForTest();

  quoteMap = defaultQuotes();
  mocks.market.getTradingDates.mockResolvedValue([TODAY]);
  mocks.market.getQuotes.mockImplementation(async (symbols) => Object.fromEntries(
    symbols.filter((s) => quoteMap[s]).map((s) => [s, quoteMap[s]]),
  ));
  mocks.market.getIndices.mockResolvedValue([
    { name: '上证指数', symbol: 'sh000001', last: 3000, changePct: 0.5 },
    { name: '深证成指', symbol: 'sz399001', last: 10000, changePct: -0.2 },
    { name: '创业板指', symbol: 'sz399006', last: 2000, changePct: 1.1 },
  ]);
  mocks.market.getKline.mockResolvedValue([{ close: 10, volume: 100 }, { close: 10.5, volume: 200 }]);
  mocks.market.getMinuteTimeline.mockResolvedValue({ prevClose: 10, points: [{ price: 10.1 }] });
  mocks.market.search.mockResolvedValue([{ symbol: 'sz000001', name: '平安银行' }]);
  mocks.runAgent.mockReset();
});

async function request(method, urlPath, body) {
  const opts = { method, headers: {} };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(baseUrl + urlPath, opts);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text, headers: res.headers };
}
const get = (p) => request('GET', p);
const post = (p, body) => request('POST', p, body);
const del = (p) => request('DELETE', p);

describe('GET /api/meta/status', () => {
  it('返回 ok/mode/tradeDate/time,交易日历来自行情层', async () => {
    const r = await get('/api/meta/status');
    expect(r.status).toBe(200);
    expect(r.json.ok).toBe(true);
    expect(['live', 'afterHours']).toContain(r.json.mode);
    expect(r.json.tradeDate).toBe(TODAY);
    expect(Number.isNaN(Date.parse(r.json.time))).toBe(false);
  });
});

describe('行情只读接口(契约与参数校验)', () => {
  it('GET /api/market/indices 返回三大指数', async () => {
    const r = await get('/api/market/indices');
    expect(r.json).toEqual({
      ok: true,
      indices: [
        { name: '上证指数', symbol: 'sh000001', last: 3000, changePct: 0.5 },
        { name: '深证成指', symbol: 'sz399001', last: 10000, changePct: -0.2 },
        { name: '创业板指', symbol: 'sz399006', last: 2000, changePct: 1.1 },
      ],
    });
  });

  it('GET /api/market/quotes 代码转小写、过滤非法并最多取 100 只', async () => {
    let r = await get('/api/market/quotes?symbols=SZ000001,%20bad,sh600519');
    expect(mocks.market.getQuotes).toHaveBeenLastCalledWith(['sz000001', 'sh600519']);
    expect(r.json.ok).toBe(true);
    expect(r.json.quotes.sz000001.last).toBe(10);
    expect(r.json.quotes.sh600519.last).toBe(1500);

    const many = Array.from({ length: 105 }, (_, i) => `sz${100000 + i}`).join(',');
    await get(`/api/market/quotes?symbols=${many}`);
    expect(mocks.market.getQuotes.mock.calls.at(-1)[0]).toHaveLength(100);
  });

  it('GET /api/market/quotes 未带有效代码 → 不请求行情,返回空对象', async () => {
    const r = await get('/api/market/quotes?symbols=bad');
    expect(r.json).toEqual({ ok: true, quotes: {} });
    expect(mocks.market.getQuotes).not.toHaveBeenCalled();
  });

  it('GET /api/market/kline 非法代码 → 业务拒绝', async () => {
    const r = await get('/api/market/kline?symbol=600519');
    expect(r.json).toEqual({ ok: false, reason: '股票代码格式不正确' });
    expect(mocks.market.getKline).not.toHaveBeenCalled();
  });

  it('GET /api/market/kline 默认日K 120 根,week 透传,limit 限幅 1~800', async () => {
    let r = await get('/api/market/kline?symbol=SZ000001');
    expect(mocks.market.getKline).toHaveBeenLastCalledWith('sz000001', 'day', 120);
    expect(r.json).toEqual({ ok: true, bars: [{ close: 10, volume: 100 }, { close: 10.5, volume: 200 }] });

    await get('/api/market/kline?symbol=sz000001&klt=week&limit=9999');
    expect(mocks.market.getKline).toHaveBeenLastCalledWith('sz000001', 'week', 800);

    await get('/api/market/kline?symbol=sz000001&klt=xx&limit=-5');
    expect(mocks.market.getKline).toHaveBeenLastCalledWith('sz000001', 'day', 1);
  });

  it('GET /api/market/kline klt=minute 返回分时 timeline', async () => {
    const r = await get('/api/market/kline?symbol=sz000001&klt=minute&limit=30');
    expect(mocks.market.getMinuteTimeline).toHaveBeenCalledWith('sz000001');
    expect(r.json).toEqual({ ok: true, timeline: { prevClose: 10, points: [{ price: 10.1 }] } });
    expect(mocks.market.getKline).not.toHaveBeenCalled();
  });

  it('GET /api/market/search 空关键词返回空列表;关键词 trim 后搜索', async () => {
    let r = await get('/api/market/search?q=%20%20');
    expect(r.json).toEqual({ ok: true, list: [] });
    expect(mocks.market.search).not.toHaveBeenCalled();

    r = await get(`/api/market/search?q=${encodeURIComponent('  茅台  ')}`);
    expect(mocks.market.search).toHaveBeenCalledWith('茅台');
    expect(r.json).toEqual({ ok: true, list: [{ symbol: 'sz000001', name: '平安银行' }] });
  });
});

describe('自选 /api/watchlist', () => {
  it('GET 返回当前自选', async () => {
    const r = await get('/api/watchlist');
    expect(r.json).toEqual({ ok: true, watchlist: ['sh600519', 'sz000001'] });
  });

  it('POST 新增(转小写并落盘),重复添加幂等', async () => {
    let r = await post('/api/watchlist', { symbol: 'SH600036' });
    expect(r.json).toEqual({ ok: true, watchlist: ['sh600519', 'sz000001', 'sh600036'] });
    expect(readData('watchlist')).toContain('sh600036');

    r = await post('/api/watchlist', { symbol: 'sh600036' });
    expect(r.json).toEqual({ ok: true, watchlist: ['sh600519', 'sz000001', 'sh600036'] });
    expect(readData('watchlist')).toHaveLength(3);
  });

  it('POST 非法代码 → 业务拒绝,自选不变', async () => {
    for (const body of [{ symbol: '600519' }, {}, { symbol: 'sh60051' }]) {
      const r = await post('/api/watchlist', body);
      expect(r.json).toEqual({ ok: false, reason: '股票代码格式不正确' });
    }
    expect(readData('watchlist')).toEqual(['sh600519', 'sz000001']);
  });

  it('POST 超过 30 只上限 → 业务拒绝', async () => {
    const thirty = Array.from({ length: 30 }, (_, i) => `sz${String(i + 1).padStart(6, '0')}`);
    writeData('watchlist', thirty);
    const r = await post('/api/watchlist', { symbol: 'sh600036' });
    expect(r.json).toEqual({ ok: false, reason: '自选最多 30 只,请先移除一些' });
    expect(readData('watchlist')).toHaveLength(30);
  });

  it('DELETE 删除代码(大小写不敏感),删除不存在的代码也成功', async () => {
    let r = await del('/api/watchlist/SZ000001');
    expect(r.json).toEqual({ ok: true, watchlist: ['sh600519'] });
    expect(readData('watchlist')).toEqual(['sh600519']);

    r = await del('/api/watchlist/sz999999');
    expect(r.json).toEqual({ ok: true, watchlist: ['sh600519'] });
  });
});

describe('账户与交易 /api/account /api/orders', () => {
  it('GET /api/account 空仓:总资产=现金,并写入当日资产快照', async () => {
    const r = await get('/api/account');
    expect(r.json).toMatchObject({ ok: true, marketOk: true, totalAssets: 100000, positions: [] });
    expect(r.json.account.cash).toBe(100000);
    expect(mocks.market.getQuotes).not.toHaveBeenCalled();
    expect(readData('snapshots')[TODAY]).toBe(100000);
  });

  it('GET /api/account 有持仓:汇总市值/浮盈/T+1 可用量,并刷新快照', async () => {
    quoteMap.sz000001 = { name: '平安银行', last: 11, limitUp: 12.1, limitDown: 9.9 };
    seedDefault({
      cash: 50000,
      positions: {
        sz000001: {
          symbol: 'sz000001', name: '平安银行',
          lots: [{ qty: 1000, date: '2020-01-02', cost: 10000 }],
        },
      },
    });
    const r = await get('/api/account');
    expect(r.json).toMatchObject({ ok: true, marketOk: true, totalAssets: 61000 });
    expect(r.json.positions).toEqual([{
      symbol: 'sz000001', name: '平安银行', board: 'main',
      totalQty: 1000, availableQty: 1000, lockedQty: 0,
      costPrice: 10, last: 11, marketValue: 11000, pnl: 1000, pnlPct: 10,
    }]);
    expect(readData('snapshots')[TODAY]).toBe(61000);
  });

  it('GET /api/account 行情失败:降级 marketOk:false,总资产按现金,快照同步降级', async () => {
    seedDefault({
      cash: 50000,
      positions: {
        sz000001: {
          symbol: 'sz000001', name: '平安银行',
          lots: [{ qty: 1000, date: '2020-01-02', cost: 10000 }],
        },
      },
    });
    mocks.market.getQuotes.mockRejectedValue(new Error('down'));
    const r = await get('/api/account');
    expect(r.status).toBe(200);
    expect(r.json.marketOk).toBe(false);
    expect(r.json.totalAssets).toBe(50000);
    expect(r.json.positions[0]).toMatchObject({ last: null, marketValue: null, pnl: null, pnlPct: null });
    expect(readData('snapshots')[TODAY]).toBe(50000);
  });

  it('POST /api/orders 买入成功:响应成交回执,三份 JSON 落盘一致,账户视图勾稽', async () => {
    const r = await post('/api/orders', {
      symbol: 'sz000001', side: 'buy', price: 10, qty: 100, note: '首次买入',
    });
    expect(r.status).toBe(200);
    expect(r.json.ok).toBe(true);
    const trade = r.json.trade;
    expect(trade).toMatchObject({
      id: 't0001',
      tradeDate: TODAY,
      note: '首次买入',
      symbol: 'sz000001',
      name: '平安银行',
      side: 'buy',
      price: 10,
      qty: 100,
      amount: 1000,
      fees: { commission: 5, stampTax: 0, transferFee: 0.01 },
      realizedPnl: null,
    });
    expect(Number.isNaN(Date.parse(trade.time))).toBe(false);

    // 落盘断言:account / positions / trades / snapshots
    expect(readData('account').cash).toBe(98994.99); // 100000 − 1000 − 5.01
    expect(readData('positions').sz000001).toMatchObject({ symbol: 'sz000001', name: '平安银行' });
    expect(readData('positions').sz000001.lots).toEqual([{ qty: 100, date: TODAY, cost: 1005.01 }]);
    expect(readData('trades')).toHaveLength(1);
    expect(readData('trades')[0].id).toBe('t0001');
    expect(readData('snapshots')[TODAY]).toBe(99994.99);

    // 账户视图勾稽
    const acc = await get('/api/account');
    expect(acc.json.totalAssets).toBe(99994.99);
    expect(acc.json.positions[0]).toMatchObject({
      symbol: 'sz000001', totalQty: 100, availableQty: 0, lockedQty: 100,
      costPrice: 10.05, last: 10, marketValue: 1000, pnl: -5.01, pnlPct: -0.5,
    });
    const trades = await get('/api/trades');
    expect(trades.json.trades).toHaveLength(1);
    expect(trades.json.trades[0].id).toBe('t0001');
  });

  it.each([
    ['股票代码格式非法', { symbol: '600519', side: 'buy', price: 10, qty: 100 }, '股票代码格式不正确'],
    ['订单方向非法', { symbol: 'sz000001', side: 'hold', price: 10, qty: 100 }, '订单方向不正确'],
    ['买入数量非 100 整数倍', { symbol: 'sz000001', side: 'buy', price: 10, qty: 150 }, '买入数量必须是 100 股的整数倍'],
    ['委托价非分位精度', { symbol: 'sz000001', side: 'buy', price: 10.005, qty: 100 }, '委托价格精确到分'],
    ['委托价超涨停', { symbol: 'sz000001', side: 'buy', price: 11.01, qty: 100 }, '超出今日涨停价'],
    ['委托价低于跌停', { symbol: 'sz000001', side: 'buy', price: 8.99, qty: 100 }, '超出今日跌停价'],
    ['买价低于现价不成交', { symbol: 'sz000001', side: 'buy', price: 9.99, qty: 100 }, '未成交'],
    ['卖出未持有股票', { symbol: 'sz000001', side: 'sell', price: 10, qty: 100 }, '没有持有该股票'],
    ['现金不足', { symbol: 'sz000001', side: 'buy', price: 10, qty: 20000 }, '现金不足'],
    ['科创板买入不足 200 股', { symbol: 'sh688001', side: 'buy', price: 20, qty: 100 }, '科创板买入数量至少 200 股'],
  ])('POST /api/orders 拒绝矩阵:%s → 200 + ok:false,不落任何状态', async (_label, body, reasonPart) => {
    const r = await post('/api/orders', body);
    expect(r.status).toBe(200);
    expect(r.json.ok).toBe(false);
    expect(r.json.reason).toContain(reasonPart);
    expect(readData('account').cash).toBe(100000);
    expect(readData('positions')).toEqual({});
    expect(readData('trades')).toEqual([]);
  });

  it('T+1:当日买入的股票当日卖出被拒', async () => {
    seedDefault({
      positions: {
        sz000001: {
          symbol: 'sz000001', name: '平安银行',
          lots: [{ qty: 100, date: TODAY, cost: 1005.01 }],
        },
      },
    });
    const r = await post('/api/orders', { symbol: 'sz000001', side: 'sell', price: 10, qty: 100 });
    expect(r.json).toEqual({ ok: false, reason: '今天买入的 100 股明天才能卖(A股 T+1 规则)' });
    expect(readData('trades')).toEqual([]);
  });

  it('T+1:卖出数量超过今日可用被拒', async () => {
    seedDefault({
      positions: {
        sz000001: {
          symbol: 'sz000001', name: '平安银行',
          lots: [
            { qty: 100, date: '2020-01-02', cost: 1005.01 },
            { qty: 100, date: TODAY, cost: 1005.01 },
          ],
        },
      },
    });
    const r = await post('/api/orders', { symbol: 'sz000001', side: 'sell', price: 10, qty: 150 });
    expect(r.json).toEqual({
      ok: false, reason: '卖出数量超过今日可用:持有 200 股,今日可用 100 股(T+1 规则)',
    });
  });

  it('卖出 FIFO:部分平仓盈亏正确、剩余批次成本按比例缩减、复盘统计勾稽', async () => {
    quoteMap.sz000001 = { name: '平安银行', last: 12, limitUp: 13.2, limitDown: 9.6 };
    seedDefault({
      cash: 90000,
      positions: {
        sz000001: {
          symbol: 'sz000001', name: '平安银行',
          lots: [
            { qty: 100, date: '2020-01-02', cost: 1005.01 },
            { qty: 100, date: '2020-01-03', cost: 1210 },
          ],
        },
      },
    });

    const r = await post('/api/orders', { symbol: 'sz000001', side: 'sell', price: 12, qty: 150 });
    expect(r.json.ok).toBe(true);
    expect(r.json.trade).toMatchObject({
      id: 't0001', side: 'sell', price: 12, qty: 150, amount: 1800,
      fees: { commission: 5, stampTax: 0.9, transferFee: 0.02 },
      realizedPnl: 184.07,
      closeLots: {
        consumedCost: 1610.01,
        lots: [{ date: '2020-01-02', qty: 100 }, { date: '2020-01-03', qty: 50 }],
      },
    });
    expect(readData('account').cash).toBe(91794.08);
    expect(readData('positions').sz000001.lots).toEqual([{ qty: 50, date: '2020-01-03', cost: 605 }]);
    expect(readData('snapshots')[TODAY]).toBe(92394.08);

    const rev = await get('/api/review/summary');
    expect(rev.json.summary).toMatchObject({
      closedCount: 1, winCount: 1, winRate: 100,
      totalRealizedPnl: 184.07, maxWin: 184.07, maxLoss: 184.07,
    });
    expect(typeof rev.json.summary.avgHoldDays).toBe('number');
    expect(rev.json.closedTrades).toHaveLength(1);
    expect(rev.json.closedTrades[0]).toMatchObject({
      symbol: 'sz000001', side: 'sell', realizedPnl: 184.07, holdDays: rev.json.summary.avgHoldDays,
    });
    expect(rev.json.snapshots[TODAY]).toBe(92394.08);
  });

  it('卖出清仓:持仓键被删除', async () => {
    quoteMap.sz000001 = { name: '平安银行', last: 10, limitUp: 11, limitDown: 9 };
    seedDefault({
      cash: 90000,
      positions: {
        sz000001: {
          symbol: 'sz000001', name: '平安银行',
          lots: [{ qty: 100, date: '2020-01-02', cost: 1005.01 }],
        },
      },
    });
    const r = await post('/api/orders', { symbol: 'sz000001', side: 'sell', price: 10, qty: 100 });
    expect(r.json.ok).toBe(true);
    expect(r.json.trade.realizedPnl).toBe(-10.52); // 净得 994.49 − 成本 1005.01
    expect(readData('positions')).toEqual({});
  });
});

describe('流水 /api/trades 与复盘 /api/review/summary', () => {
  it('GET /api/trades:默认全部(旧→新),limit 取最近 N 笔且最新在前', async () => {
    const trades = [
      { id: 't0001', side: 'buy', symbol: 'sz000001' },
      { id: 't0002', side: 'buy', symbol: 'sz000001' },
      { id: 't0003', side: 'sell', symbol: 'sz000001' },
    ];
    seedDefault({ trades });

    let r = await get('/api/trades');
    expect(r.json.ok).toBe(true);
    expect(r.json.trades.map((t) => t.id)).toEqual(['t0001', 't0002', 't0003']);

    r = await get('/api/trades?limit=2');
    expect(r.json.trades.map((t) => t.id)).toEqual(['t0003', 't0002']);

    r = await get('/api/trades?limit=abc');
    expect(r.json.trades).toHaveLength(3);
  });

  it('GET /api/review/summary 空数据:统计为默认值', async () => {
    const r = await get('/api/review/summary');
    expect(r.json).toEqual({
      ok: true,
      summary: {
        closedCount: 0, winCount: 0, winRate: null, totalRealizedPnl: 0,
        avgHoldDays: null, maxWin: null, maxLoss: null,
      },
      closedTrades: [],
      snapshots: {},
    });
  });
});

describe('POST /api/account/reset', () => {
  it('账户回 10 万、持仓/流水/快照清空,自选保留', async () => {
    seedDefault({
      cash: 123,
      positions: { sz000001: { symbol: 'sz000001', name: '平安银行', lots: [{ qty: 100, date: '2020-01-02', cost: 1005 }] } },
      trades: [{ id: 't0001' }],
      watchlist: ['sh600036'],
      snapshots: { '2026-01-01': 1 },
    });
    const r = await post('/api/account/reset', {});
    expect(r.json).toEqual({ ok: true });
    const account = readData('account');
    expect(account).toMatchObject({ initialCash: 100000, cash: 100000 });
    expect(readData('positions')).toEqual({});
    expect(readData('trades')).toEqual([]);
    expect(readData('snapshots')).toEqual({});
    expect(readData('watchlist')).toEqual(['sh600036']);

    const acc = await get('/api/account');
    expect(acc.json).toMatchObject({ ok: true, totalAssets: 100000, positions: [] });
  });
});

describe('学习内容接口', () => {
  it('GET /api/content/terms 返回术语表', async () => {
    const r = await get('/api/content/terms');
    expect(r.json.ok).toBe(true);
    expect(Array.isArray(r.json.terms)).toBe(true);
    expect(r.json.terms.length).toBeGreaterThan(0);
    expect(r.json.terms[0]).toHaveProperty('term');
  });

  it('GET /api/content/lessons 与详情;不存在/非法 id 返回 404', async () => {
    const list = await get('/api/content/lessons');
    expect(list.json.ok).toBe(true);
    expect(list.json.lessons.length).toBeGreaterThan(0);

    const id = list.json.lessons[0].id;
    const detail = await get(`/api/content/lessons/${id}`);
    expect(detail.json).toMatchObject({ ok: true, id, title: list.json.lessons[0].title });
    expect(detail.json.markdown.length).toBeGreaterThan(0);

    for (const bad of ['no-such-lesson', 'BAD_ID', '..%5Cterms']) {
      const r = await get(`/api/content/lessons/${bad}`);
      expect(r.status).toBe(404);
      expect(r.json).toEqual({ ok: false, error: 'lesson not found' });
    }
  });
});

describe('AI 配置与对话路由 /api/ai/*', () => {
  const saveBody = { provider: 'deepseek', apiKey: 'sk-test-secret-12345678', model: 'deepseek-chat' };

  it('GET /api/ai/status 未配置:返回预设列表与配置路径,不泄露密钥', async () => {
    const r = await get('/api/ai/status');
    expect(r.json).toMatchObject({
      ok: true, configured: false, provider: null, providerLabel: null,
      baseUrl: null, model: null, configPath: AI_CONFIG, source: null, keyTail: null,
    });
    expect(r.json.providers.map((p) => p.id)).toEqual([
      'zhipu', 'moonshot', 'deepseek', 'qwen', 'openrouter', 'ollama', 'custom',
    ]);
    for (const p of r.json.providers) {
      expect(Object.keys(p).sort()).toEqual(['baseUrl', 'id', 'keyOptional', 'label', 'modelHint']);
    }
  });

  it('POST /api/ai/chat 未配置 / 空消息的提示', async () => {
    let r = await post('/api/ai/chat', { message: '   ' });
    expect(r.json).toEqual({ ok: false, reason: '请输入你的问题' });

    r = await post('/api/ai/chat', { message: '平安银行能卖吗' });
    expect(r.json).toMatchObject({ ok: false, notConfigured: true });
    expect(r.json.reason).toContain('AI 未配置');
    expect(mocks.runAgent).not.toHaveBeenCalled();
  });

  it('POST /api/ai/config 保存成功:status 立即生效且只回 Key 尾号掩码', async () => {
    const save = await post('/api/ai/config', saveBody);
    expect(save.json).toEqual({ ok: true, provider: 'deepseek', model: 'deepseek-chat' });

    const s = await get('/api/ai/status');
    expect(s.json).toMatchObject({
      ok: true, configured: true, provider: 'deepseek', providerLabel: 'DeepSeek',
      baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat',
      source: 'file', keyTail: '****5678',
    });
    expect(s.text).not.toContain(saveBody.apiKey); // 完整 Key 永不回传
    expect(JSON.parse(fs.readFileSync(AI_CONFIG, 'utf8'))).toMatchObject({
      provider: 'deepseek', apiKey: saveBody.apiKey, model: 'deepseek-chat',
    });
  });

  it('POST /api/ai/config 参数校验:未知提供商 / 缺 Key / 缺模型 / 非法 Base URL', async () => {
    let r = await post('/api/ai/config', { provider: 'unknown', apiKey: 'sk-12345678', model: 'm' });
    expect(r.json).toEqual({ ok: false, reason: '不支持的提供商:unknown' });

    r = await post('/api/ai/config', { provider: 'deepseek', apiKey: '', model: 'deepseek-chat' });
    expect(r.json).toEqual({ ok: false, reason: 'DeepSeek 需要填写 API Key' });

    r = await post('/api/ai/config', { provider: 'deepseek', apiKey: 'sk-12345678', model: '' });
    expect(r.json).toEqual({ ok: false, reason: '请填写模型名称' });

    r = await post('/api/ai/config', { provider: 'custom', apiKey: 'sk-12345678', model: 'm', baseUrl: 'ftp://x' });
    expect(r.json).toEqual({ ok: false, reason: 'Base URL 必须以 http:// 或 https:// 开头' });
    expect(fs.existsSync(AI_CONFIG)).toBe(false);
  });

  it('DELETE /api/ai/config 清除配置,可重复调用', async () => {
    await post('/api/ai/config', saveBody);
    let r = await del('/api/ai/config');
    expect(r.json).toEqual({ ok: true });
    expect(fs.existsSync(AI_CONFIG)).toBe(false);
    let s = await get('/api/ai/status');
    expect(s.json.configured).toBe(false);

    r = await del('/api/ai/config');
    expect(r.json).toEqual({ ok: true });
  });

  it('环境变量 ZHIPU_API_KEY 优先:status 显示 source:env,页面保存/清除被拒', async () => {
    process.env.ZHIPU_API_KEY = 'sk-env-secret-abcdefgh';
    const s = await get('/api/ai/status');
    expect(s.json).toMatchObject({
      ok: true, configured: true, provider: 'zhipu', source: 'env',
      keyTail: '****efgh', model: 'glm-5.3-flash',
    });
    expect(s.text).not.toContain('sk-env-secret-abcdefgh');

    const save = await post('/api/ai/config', saveBody);
    expect(save.json.ok).toBe(false);
    expect(save.json.reason).toContain('环境变量');

    const delr = await del('/api/ai/config');
    expect(delr.json.ok).toBe(false);
    expect(delr.json.reason).toContain('环境变量');
  });

  it('POST /api/ai/config/verify 参数缺失与 10 秒节流(不触网)', async () => {
    let r = await post('/api/ai/config/verify', {});
    expect(r.json).toEqual({ ok: false, reason: '请填写模型名称后再验证' });

    r = await post('/api/ai/config/verify', {});
    expect(r.json).toEqual({ ok: false, reason: '验证太频繁,请 10 秒后再试' });
  });

  // 只拦截发往外部端点的 fetch,本地 127.0.0.1 的真实 HTTP 请求走原 fetch
  function stubUpstreamFetch(handler) {
    const real = globalThis.fetch;
    const calls = [];
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.url;
      if (url.startsWith(baseUrl)) return real.call(globalThis, input, init);
      calls.push({ url, init });
      return handler(url, init);
    });
    return { spy, calls };
  }

  it('POST /api/ai/config/verify 成功:省略字段回落已保存配置,返回 { ok:true, model },响应不回传 Key', async () => {
    await post('/api/ai/config', saveBody);
    const { spy, calls } = stubUpstreamFetch(
      async () => new Response(JSON.stringify({ choices: [{ message: { content: '好' } }] }), { status: 200 }),
    );
    try {
      const r = await post('/api/ai/config/verify', {});
      expect(r.status).toBe(200);
      expect(r.json).toEqual({ ok: true, model: 'deepseek-chat' });
      expect(r.text).not.toContain(saveBody.apiKey);

      // 真正打到已保存配置的端点,带上 Authorization 与最小请求体
      expect(calls).toHaveLength(1);
      expect(calls[0].url).toBe('https://api.deepseek.com/v1/chat/completions');
      expect(calls[0].init.method).toBe('POST');
      expect(calls[0].init.headers.Authorization).toBe(`Bearer ${saveBody.apiKey}`);
      expect(JSON.parse(calls[0].init.body)).toMatchObject({
        model: 'deepseek-chat', max_tokens: 256,
        messages: [{ role: 'user', content: '请回复:好' }],
      });
    } finally {
      spy.mockRestore();
    }
  });

  it('POST /api/ai/config/verify 失败映射:401/404/网络异常/无 Key 成功均为 200 + ok:false/true', async () => {
    let next = async () => new Response('{"error":"auth"}', { status: 401 });
    const { spy } = stubUpstreamFetch(async () => next());
    const body = { apiKey: 'sk-bad-12345678', model: 'm', baseUrl: 'https://custom.example/v1' };
    try {
      let r = await post('/api/ai/config/verify', body);
      expect(r.status).toBe(200);
      expect(r.json).toEqual({ ok: false, reason: 'Key 无效或已被禁用,请检查后重新粘贴' });
      expect(r.text).not.toContain(body.apiKey);

      __resetVerifyThrottleForTest();
      next = async () => new Response('{"error":"nf"}', { status: 404 });
      r = await post('/api/ai/config/verify', body);
      expect(r.json).toEqual({ ok: false, reason: '端点地址或模型名不正确,请检查 Base URL 与模型名' });

      __resetVerifyThrottleForTest();
      next = async () => { throw new Error('ECONNREFUSED'); };
      r = await post('/api/ai/config/verify', body);
      expect(r.json).toEqual({ ok: false, reason: '网络异常,无法连接该端点' });

      __resetVerifyThrottleForTest();
      next = async () => new Response('{}', { status: 200 });
      r = await post('/api/ai/config/verify', { model: 'qwen3', baseUrl: 'http://localhost:11434/v1' }); // 无 Key(ollama 类)也放行
      expect(r.json).toEqual({ ok: true, model: 'qwen3' });
    } finally {
      spy.mockRestore();
    }
  });

  it('POST /api/ai/chat stream:true → SSE 按序下发事件与 answer', async () => {
    await post('/api/ai/config', saveBody);
    const reply = { intent: 'sell_analysis', stanceText: '偏向持有' };
    mocks.runAgent.mockImplementation(async (message, onEvent) => {
      expect(message).toBe('平安银行能卖吗');
      onEvent({ type: 'reasoning', round: 1, text: '先查账户' });
      onEvent({ type: 'answer_delta', text: '你好' });
      onEvent({ type: 'tool', name: 'get_account', args: {} });
      return { ok: true, reply, toolCalls: 1 };
    });

    const r = await post('/api/ai/chat', { message: '  平安银行能卖吗  ', stream: true });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toContain('text/event-stream');
    const events = r.text.split('\n\n').filter((c) => c.trim()).map((c) => JSON.parse(c.replace(/^data: /, '')));
    expect(events).toEqual([
      { type: 'reasoning', round: 1, text: '先查账户' },
      { type: 'answer_delta', text: '你好' },
      { type: 'tool', name: 'get_account', args: {} },
      { type: 'answer', reply, toolCalls: 1 },
    ]);
    expect(mocks.runAgent).toHaveBeenCalledTimes(1);
  });

  it('POST /api/ai/chat stream:true Agent 失败 → SSE 下发 error 事件收尾', async () => {
    await post('/api/ai/config', saveBody);
    mocks.runAgent.mockImplementation(async (_message, onEvent) => {
      onEvent({ type: 'reasoning', round: 1, text: '思考中' });
      return { ok: false, reason: '问得太快啦,喝口水 10 秒后再问~' };
    });
    const r = await post('/api/ai/chat', { message: '再问一次', stream: true });
    const events = r.text.split('\n\n').filter((c) => c.trim()).map((c) => JSON.parse(c.replace(/^data: /, '')));
    expect(events).toEqual([
      { type: 'reasoning', round: 1, text: '思考中' },
      { type: 'error', reason: '问得太快啦,喝口水 10 秒后再问~' },
    ]);
  });

  it('POST /api/ai/chat 非流式:直接返回 runAgent 结果', async () => {
    await post('/api/ai/config', saveBody);
    mocks.runAgent.mockResolvedValue({ ok: true, reply: { intent: 'qa' }, toolCalls: 0 });
    const r = await post('/api/ai/chat', { message: '你好' });
    expect(r.json).toEqual({ ok: true, reply: { intent: 'qa' }, toolCalls: 0 });
    expect(mocks.runAgent).toHaveBeenCalledWith('你好');
  });

  it('DELETE /api/ai/chat 清空会话历史文件为 []', async () => {
    writeData('chat', [{ role: 'user', content: 'old', ts: '2026-06-01T00:00:00.000Z' }]);
    const r = await del('/api/ai/chat');
    expect(r.json).toEqual({ ok: true });
    expect(JSON.parse(fs.readFileSync(dataFile('chat'), 'utf8'))).toEqual([]);
  });
});

describe('统一错误兜底', () => {
  it('路由抛异常 → 500 + { ok:false, error:"internal error" }', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.market.getIndices.mockRejectedValue(new Error('boom'));
    const r = await get('/api/market/indices');
    expect(r.status).toBe(500);
    expect(r.json).toEqual({ ok: false, error: 'internal error' });
    spy.mockRestore();
  });
});

describe('静态资源托管与 SPA 回退', () => {
  const distIndex = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'web', 'dist', 'index.html');
  const hasDist = fs.existsSync(distIndex); // 未执行过前端构建时跳过依赖 dist 的用例

  it('未知 /api/* 路由返回 404,不落 SPA 回退', async () => {
    const r = await get('/api/not-exists');
    expect(r.status).toBe(404);
    expect(r.text).not.toContain('<div id="app">');
  });

  it.skipIf(!hasDist)('GET / 返回构建后的 index.html;未知前端路由回退到 index.html;静态资源可访问', async () => {
    const html = fs.readFileSync(distIndex, 'utf8');
    const root = await get('/');
    expect(root.status).toBe(200);
    expect(root.headers.get('content-type')).toContain('text/html');
    expect(root.text).toContain('<div id="app">');

    // 前端路由深链(如 /stock/sz000001)直接刷新时回退 index.html
    const spa = await get('/stock/sz000001');
    expect(spa.status).toBe(200);
    expect(spa.headers.get('content-type')).toContain('text/html');
    expect(spa.text).toContain('<div id="app">');

    // index.html 引用的构建产物真实存在于 dist/assets
    const asset = html.match(/\/assets\/[^"]+\.js/)?.[0];
    expect(asset).toBeTruthy();
    const js = await get(asset);
    expect(js.status).toBe(200);
    expect(js.headers.get('content-type')).toContain('javascript');
  });
});
