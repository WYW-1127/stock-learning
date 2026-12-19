// 业务组装层单测:getStatus(盘后判定/交易日解析)、getAccountOverview(账户视图)、
// refreshSnapshot(资产快照)、placeOrder(参数拦截/行情异常/引擎拒绝透传/串行队列不双花)
// store 与 market 全部 mock,不发真实网络、不读写真实 data/
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const h = vi.hoisted(() => {
  const state = { account: {}, positions: {}, trades: [], snapshots: {} };
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const store = {
    getAccount: () => clone(state.account),
    saveAccount: (a) => { state.account = clone(a); },
    getPositions: () => clone(state.positions),
    savePositions: (p) => { state.positions = clone(p); },
    getTrades: (limit) => {
      const all = clone(state.trades);
      return limit ? all.slice(-limit).reverse() : all;
    },
    addTrade: (t) => { state.trades.push(clone(t)); },
    getSnapshots: () => clone(state.snapshots),
    setSnapshot: (date, equity) => { state.snapshots[date] = equity; },
  };
  return { state, store };
});

const marketMock = vi.hoisted(() => ({
  getTradingDates: vi.fn(),
  getQuotes: vi.fn(),
}));

vi.mock('../src/store.js', () => ({ store: h.store }));
vi.mock('../src/market.js', () => ({ market: marketMock }));

import { getStatus, getAccountOverview, refreshSnapshot, placeOrder } from '../src/service.js';

const CAL = ['2026-06-11', '2026-06-12', '2026-06-15', '2026-06-16'];
const QUOTE_A = { name: '平安银行', last: 10, limitUp: 11, limitDown: 9 };

function useCalendar(dates = CAL) {
  marketMock.getTradingDates.mockResolvedValue(dates);
}
function useQuotes(map) {
  marketMock.getQuotes.mockImplementation(async (symbols) => {
    const out = {};
    for (const s of symbols) if (map[s]) out[s] = map[s];
    return out;
  });
}
function useQuoteA(overrides = {}) {
  useQuotes({ sz000001: { ...QUOTE_A, ...overrides } });
}

beforeEach(() => {
  vi.clearAllMocks();
  h.state.account = { initialCash: 100000, cash: 100000, createdAt: '2026-06-01T00:00:00.000Z' };
  h.state.positions = {};
  h.state.trades = [];
  h.state.snapshots = {};
  useCalendar();
  marketMock.getQuotes.mockResolvedValue({});
  // 2026-06-15 是周一;只伪造 Date,避免影响 Promise 调度
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 5, 15, 10, 0, 0));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('getStatus(盘后判定)', () => {
  it('交易日盘中 → live,tradeDate 为当天', async () => {
    const now = new Date(2026, 5, 15, 10, 0, 0);
    vi.setSystemTime(now);
    const r = await getStatus();
    expect(r).toEqual({ mode: 'live', time: now.toISOString(), tradeDate: '2026-06-15' });
  });

  it.each([
    ['09:29 开盘前', 9, 29, 'afterHours'],
    ['09:30 开盘', 9, 30, 'live'],
    ['11:29 上午收盘前', 11, 29, 'live'],
    ['11:30 午休', 11, 30, 'afterHours'],
    ['12:59 午休', 12, 59, 'afterHours'],
    ['13:00 下午开盘', 13, 0, 'live'],
    ['14:59 尾盘', 14, 59, 'live'],
    ['15:00 收盘', 15, 0, 'afterHours'],
  ])('交易时段边界 %s → %s', async (_label, hh, mm, mode) => {
    vi.setSystemTime(new Date(2026, 5, 15, hh, mm, 0));
    const r = await getStatus();
    expect(r.mode).toBe(mode);
    expect(r.tradeDate).toBe('2026-06-15');
  });

  it('周末 → afterHours,tradeDate 回溯到最近交易日', async () => {
    vi.setSystemTime(new Date(2026, 5, 13, 10, 0, 0)); // 周六
    const r = await getStatus();
    expect(r.mode).toBe('afterHours');
    expect(r.tradeDate).toBe('2026-06-12');
  });

  it('工作日但不在交易日历(节假日)→ afterHours,tradeDate 回溯', async () => {
    useCalendar(['2026-06-12', '2026-06-16']);
    vi.setSystemTime(new Date(2026, 5, 15, 10, 0, 0));
    const r = await getStatus();
    expect(r.mode).toBe('afterHours');
    expect(r.tradeDate).toBe('2026-06-12');
  });

  it('交易日历获取失败 → 降级按周一至周五判定', async () => {
    marketMock.getTradingDates.mockRejectedValue(new Error('network'));
    vi.setSystemTime(new Date(2026, 5, 15, 10, 0, 0));
    let r = await getStatus();
    expect(r.mode).toBe('live');
    expect(r.tradeDate).toBe('2026-06-15');

    vi.setSystemTime(new Date(2026, 5, 13, 10, 0, 0)); // 周六
    r = await getStatus();
    expect(r.mode).toBe('afterHours');
    expect(r.tradeDate).toBe('2026-06-13');
  });
});

describe('getAccountOverview(账户视图)', () => {
  beforeEach(() => {
    h.state.account = { initialCash: 100000, cash: 50000, createdAt: '2026-06-01T00:00:00.000Z' };
    h.state.positions = {
      sz000001: {
        symbol: 'sz000001',
        name: '平安银行',
        lots: [
          { qty: 1000, date: '2026-06-12', cost: 10000 }, // 历史批次 → 可卖
          { qty: 500, date: '2026-06-15', cost: 5200 }, // 当日买入 → T+1 锁定
        ],
      },
    };
  });

  it('汇总持仓:含费成本价、T+1 可用/锁定、市值、浮盈与总资产', async () => {
    useQuotes({ sz000001: { last: 11 } });
    const r = await getAccountOverview();
    expect(r.ok).toBe(true);
    expect(r.marketOk).toBe(true);
    expect(r.totalAssets).toBe(66500); // 50000 + 1500×11
    expect(r.account.cash).toBe(50000);
    expect(r.positions).toEqual([{
      symbol: 'sz000001',
      name: '平安银行',
      board: 'main',
      totalQty: 1500,
      availableQty: 1000,
      lockedQty: 500,
      costPrice: 10.13, // 15200 / 1500 → 10.13
      last: 11,
      marketValue: 16500,
      pnl: 1300,
      pnlPct: 8.55, // 1300 / 15200
    }]);
  });

  it('行情失败 → marketOk:false,现价相关字段为 null,不阻塞账户数据', async () => {
    marketMock.getQuotes.mockRejectedValue(new Error('down'));
    const r = await getAccountOverview();
    expect(r.marketOk).toBe(false);
    expect(r.positions[0]).toMatchObject({
      totalQty: 1500,
      availableQty: 1000,
      lockedQty: 500,
      costPrice: 10.13,
      last: null,
      marketValue: null,
      pnl: null,
      pnlPct: null,
    });
    expect(r.totalAssets).toBe(50000);
  });

  it('行情缺该股或 last 为空 → 该股按 null 处理,marketOk 仍为 true', async () => {
    marketMock.getQuotes.mockResolvedValue({ sz000001: {} });
    const r = await getAccountOverview();
    expect(r.marketOk).toBe(true);
    expect(r.positions[0].last).toBeNull();
    expect(r.positions[0].marketValue).toBeNull();
    expect(r.totalAssets).toBe(50000);
  });

  it('无持仓 → 不请求行情,总资产等于现金', async () => {
    h.state.positions = {};
    const r = await getAccountOverview();
    expect(marketMock.getQuotes).not.toHaveBeenCalled();
    expect(r.positions).toEqual([]);
    expect(r.totalAssets).toBe(50000);
    expect(r.marketOk).toBe(true);
  });
});

describe('refreshSnapshot(资产快照)', () => {
  it('写入当日快照:现金 + 持仓市值', async () => {
    h.state.account = { initialCash: 100000, cash: 50000, createdAt: '2026-06-01T00:00:00.000Z' };
    h.state.positions = {
      sz000001: { symbol: 'sz000001', name: '平安银行', lots: [{ qty: 1500, date: '2026-06-12', cost: 15200 }] },
    };
    useQuotes({ sz000001: { last: 10.55 } });
    await refreshSnapshot();
    expect(h.state.snapshots['2026-06-15']).toBe(65825); // 50000 + 1500×10.55
  });

  it('无持仓 → 快照等于现金,不请求行情', async () => {
    await refreshSnapshot();
    expect(h.state.snapshots['2026-06-15']).toBe(100000);
    expect(marketMock.getQuotes).not.toHaveBeenCalled();
  });

  it('写快照异常被吞掉,不向上抛出', async () => {
    const spy = vi.spyOn(h.store, 'setSnapshot').mockImplementationOnce(() => {
      throw new Error('disk full');
    });
    await expect(refreshSnapshot()).resolves.toBeUndefined();
    spy.mockRestore();
  });
});

describe('placeOrder(下单组装)', () => {
  it('买入成功:扣现金、建 T+1 批次含费成本、记流水、更新快照', async () => {
    useQuoteA();
    const r = await placeOrder({ symbol: 'sz000001', side: 'buy', price: 10, qty: 100, note: '  测试买入 ' });

    expect(r.ok).toBe(true);
    expect(r.trade).toMatchObject({
      id: 't0001',
      time: new Date(2026, 5, 15, 10, 0, 0).toISOString(),
      tradeDate: '2026-06-15',
      mode: 'live',
      note: '测试买入',
      symbol: 'sz000001',
      name: '平安银行',
      side: 'buy',
      price: 10,
      qty: 100,
      amount: 1000,
      fees: { commission: 5, stampTax: 0, transferFee: 0.01 },
      realizedPnl: null,
    });
    expect(h.state.account.cash).toBe(98994.99); // 100000 − 1000 − 5.01
    expect(h.state.positions.sz000001.name).toBe('平安银行');
    expect(h.state.positions.sz000001.lots).toEqual([{ qty: 100, date: '2026-06-15', cost: 1005.01 }]);
    expect(h.state.trades).toHaveLength(1);
    expect(h.state.snapshots['2026-06-15']).toBe(99994.99); // 98994.99 + 100×10
  });

  it('卖出成功:按 FIFO 扣批次、补记 closeLots.lots、回款并记盈亏', async () => {
    h.state.account = { initialCash: 100000, cash: 90000, createdAt: '2026-06-01T00:00:00.000Z' };
    h.state.positions = {
      sz000001: {
        symbol: 'sz000001',
        name: '平安银行',
        lots: [
          { qty: 100, date: '2026-06-12', cost: 1005.01 },
          { qty: 100, date: '2026-06-12', cost: 1210 },
        ],
      },
    };
    useQuoteA({ last: 12, limitUp: 13.2, limitDown: 9.6 });

    const r = await placeOrder({ symbol: 'sz000001', side: 'sell', price: 12, qty: 150 });

    expect(r.ok).toBe(true);
    expect(r.trade).toMatchObject({
      id: 't0001',
      side: 'sell',
      price: 12,
      qty: 150,
      amount: 1800,
      fees: { commission: 5, stampTax: 0.9, transferFee: 0.02 },
      realizedPnl: 184.07, // (1800 − 5.92) − 1610.01
      closeLots: {
        consumedCost: 1610.01,
        lots: [
          { date: '2026-06-12', qty: 100 },
          { date: '2026-06-12', qty: 50 },
        ],
      },
    });
    expect(h.state.account.cash).toBe(91794.08); // 90000 + 1794.08
    expect(h.state.positions.sz000001.lots).toEqual([{ qty: 50, date: '2026-06-12', cost: 605 }]);
    expect(h.state.snapshots['2026-06-15']).toBe(92394.08); // 91794.08 + 50×12
  });

  it('非法股票代码与非法方向直接拒绝,不请求行情', async () => {
    useQuoteA();
    let r = await placeOrder({ symbol: '平安银行', side: 'buy', price: 10, qty: 100 });
    expect(r).toEqual({ ok: false, reason: '股票代码格式不正确,请重新搜索选择' });

    r = await placeOrder({ symbol: 'sz000001', side: 'hold', price: 10, qty: 100 });
    expect(r).toEqual({ ok: false, reason: '订单方向不正确,请刷新页面重试' });

    r = await placeOrder();
    expect(r).toEqual({ ok: false, reason: '股票代码格式不正确,请重新搜索选择' });

    expect(marketMock.getQuotes).not.toHaveBeenCalled();
    expect(h.state.trades).toEqual([]);
  });

  it('行情获取抛异常 → 人话拒绝且账户状态不变', async () => {
    marketMock.getQuotes.mockRejectedValue(new Error('down'));
    const r = await placeOrder({ symbol: 'sz000001', side: 'buy', price: 10, qty: 100 });
    expect(r).toEqual({ ok: false, reason: '行情暂时获取失败,请稍后再试(已保留你的资金与持仓)' });
    expect(h.state.account.cash).toBe(100000);
    expect(h.state.positions).toEqual({});
    expect(h.state.trades).toEqual([]);
  });

  it('取不到该股最新价(last 为空/缺失)→ 拒绝', async () => {
    marketMock.getQuotes.mockResolvedValueOnce({ sz000001: { last: null } });
    let r = await placeOrder({ symbol: 'sz000001', side: 'buy', price: 10, qty: 100 });
    expect(r).toEqual({ ok: false, reason: '暂时获取不到该股票的最新行情,请稍后再试' });

    marketMock.getQuotes.mockResolvedValueOnce({});
    r = await placeOrder({ symbol: 'sz000001', side: 'buy', price: 10, qty: 100 });
    expect(r).toEqual({ ok: false, reason: '暂时获取不到该股票的最新行情,请稍后再试' });
    expect(h.state.trades).toEqual([]);
  });

  it('引擎拒绝(资金不足)原样透传,不落任何状态', async () => {
    useQuoteA();
    const r = await placeOrder({ symbol: 'sz000001', side: 'buy', price: 10, qty: 20000 });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('现金不足');
    expect(h.state.account.cash).toBe(100000);
    expect(h.state.positions).toEqual({});
    expect(h.state.trades).toEqual([]);
    expect(h.state.snapshots).toEqual({});
  });

  it('并发下单串行执行:两单同时买 9000 股只成交一单,不出现资金双花', async () => {
    useQuoteA();
    const [a, b] = await Promise.all([
      placeOrder({ symbol: 'sz000001', side: 'buy', price: 10, qty: 9000 }),
      placeOrder({ symbol: 'sz000001', side: 'buy', price: 10, qty: 9000 }),
    ]);
    const oks = [a, b].filter((r) => r.ok);
    const fails = [a, b].filter((r) => !r.ok);
    expect(oks).toHaveLength(1);
    expect(fails).toHaveLength(1);
    expect(fails[0].reason).toContain('现金不足');
    expect(h.state.account.cash).toBe(9976.6); // 100000 − 90000 − 23.4
    expect(h.state.trades).toHaveLength(1);
    expect(h.state.positions.sz000001.lots).toHaveLength(1);
  });

  it('备注 trim 后保存、超长截断 200 字;流水号递增', async () => {
    useQuoteA();
    const r1 = await placeOrder({
      symbol: 'sz000001', side: 'buy', price: 10, qty: 100, note: `  ${'a'.repeat(250)}  `,
    });
    expect(r1.ok).toBe(true);
    expect(r1.trade.note).toHaveLength(200);

    const r2 = await placeOrder({ symbol: 'sz000001', side: 'buy', price: 10, qty: 100, note: '   ' });
    expect(r2.ok).toBe(true);
    expect(r2.trade.note).toBeNull();
    expect(r2.trade.id).toBe('t0002');
  });
});
