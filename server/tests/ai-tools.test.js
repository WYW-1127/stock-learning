// Agent 工具层 tools.js 真实执行器单测(mock market/store/service/indicators,不发真实网络)
// 覆盖 10 个只读工具的参数校验、取值组装、错误兜底,以及 executeTool 的异常包装与超时
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const m = vi.hoisted(() => ({
  market: {
    search: vi.fn(),
    getQuotes: vi.fn(),
    getKline: vi.fn(),
    getIndices: vi.fn(),
    getFundamentals: vi.fn(),
  },
  store: {
    getPositions: vi.fn(),
    getTrades: vi.fn(),
  },
  service: {
    getAccountOverview: vi.fn(),
    getStatus: vi.fn(),
  },
  indicators: {
    calcIndicators: vi.fn(),
    riskSnapshotFields: vi.fn(),
  },
}));

vi.mock('../src/market.js', () => ({ market: m.market }));
vi.mock('../src/store.js', () => ({ store: m.store }));
vi.mock('../src/service.js', () => ({
  getAccountOverview: m.service.getAccountOverview,
  getStatus: m.service.getStatus,
}));
vi.mock('../src/ai/indicators.js', () => ({
  calcIndicators: m.indicators.calcIndicators,
  riskSnapshotFields: m.indicators.riskSnapshotFields,
}));

import { executeTool } from '../src/ai/tools.js';

beforeEach(() => {
  vi.clearAllMocks();
  m.indicators.calcIndicators.mockReturnValue({});
  m.indicators.riskSnapshotFields.mockReturnValue({});
});

afterEach(() => {
  vi.useRealTimers();
});

describe('search_stock', () => {
  it('关键词截断到 20 字,候选最多返回 8 条', async () => {
    m.market.search.mockResolvedValue(
      Array.from({ length: 12 }, (_, i) => ({ symbol: `sz00000${i}`, name: `股票${i}` })),
    );
    const r = await executeTool('search_stock', { keyword: '银'.repeat(30) });
    expect(m.market.search).toHaveBeenCalledWith('银'.repeat(20));
    expect(r.candidates).toHaveLength(8);
    expect(r.candidates[0]).toEqual({ symbol: 'sz000000', name: '股票0' });
  });

  it('未传关键词按空串搜索', async () => {
    m.market.search.mockResolvedValue([]);
    const r = await executeTool('search_stock', {});
    expect(m.market.search).toHaveBeenCalledWith('');
    expect(r).toEqual({ candidates: [] });
  });
});

describe('get_account', () => {
  it('只透出 LLM 需要的字段(现金/总资产/持仓摘要/行情状态)', async () => {
    m.service.getAccountOverview.mockResolvedValue({
      ok: true,
      account: { cash: 50000, initialCash: 100000, createdAt: 'x' },
      totalAssets: 60000,
      positions: [{
        symbol: 'sz000001', name: '平安银行', board: 'main', totalQty: 1500, availableQty: 1000,
        lockedQty: 500, costPrice: 10.13, last: 11, marketValue: 16500, pnl: 1300, pnlPct: 8.55,
      }],
      marketOk: true,
    });
    const r = await executeTool('get_account', {});
    expect(r).toEqual({
      cash: 50000,
      totalAssets: 60000,
      positions: [{
        symbol: 'sz000001', name: '平安银行', totalQty: 1500, availableQty: 1000,
        lockedQty: 500, costPrice: 10.13, last: 11, pnl: 1300, pnlPct: 8.55,
      }],
      marketOk: true,
    });
  });

  it('账户概览不可用 → error 提示', async () => {
    m.service.getAccountOverview.mockResolvedValue({ ok: false });
    expect(await executeTool('get_account', {})).toEqual({ error: '账户数据暂不可用' });
  });
});

describe('get_position', () => {
  const positions = {
    sz000001: {
      symbol: 'sz000001', name: '平安银行',
      lots: [
        { qty: 1000, date: '2026-06-12', cost: 10000 },
        { qty: 500, date: '2026-06-15', cost: 5200 },
      ],
    },
  };

  it('非法 symbol → error,不查持仓', async () => {
    const r = await executeTool('get_position', { symbol: '平安银行' });
    expect(r.error).toContain('symbol 格式不正确');
    expect(m.store.getPositions).not.toHaveBeenCalled();
  });

  it('未持有该股 → error 并提示先看账户', async () => {
    m.store.getPositions.mockReturnValue({});
    const r = await executeTool('get_position', { symbol: 'sh600519' });
    expect(r.error).toBe('用户没有持有 sh600519');
    expect(r.candidates).toContain('get_account');
  });

  it('持有该股 → 批次明细、聚合成本、T+1 可用量与浮盈', async () => {
    m.store.getPositions.mockReturnValue(positions);
    m.service.getStatus.mockResolvedValue({ tradeDate: '2026-06-15' });
    m.market.getQuotes.mockResolvedValue({ sz000001: { last: 11, time: '2026-06-15 10:00' } });

    const r = await executeTool('get_position', { symbol: 'SZ000001' });
    expect(m.market.getQuotes).toHaveBeenCalledWith(['sz000001']);
    expect(r).toEqual({
      symbol: 'sz000001',
      name: '平安银行',
      totalQty: 1500,
      availableQty: 1000,
      lots: [
        { qty: 1000, buyDate: '2026-06-12', avgBuyPrice: 10, cost: 10000 },
        { qty: 500, buyDate: '2026-06-15', avgBuyPrice: 10.4, cost: 5200 },
      ],
      aggregatedCostPrice: 10.13,
      last: 11,
      quoteTime: '2026-06-15 10:00',
      pnl: 1300,
      pnlPct: 8.55,
    });
  });

  it('行情失败 → 现价与浮盈字段置 null,不抛错', async () => {
    m.store.getPositions.mockReturnValue(positions);
    m.service.getStatus.mockResolvedValue({ tradeDate: '2026-06-15' });
    m.market.getQuotes.mockRejectedValue(new Error('down'));

    const r = await executeTool('get_position', { symbol: 'sz000001' });
    expect(r.last).toBeNull();
    expect(r.quoteTime).toBeNull();
    expect(r.pnl).toBeNull();
    expect(r.pnlPct).toBeNull();
    expect(r.totalQty).toBe(1500);
  });
});

describe('get_trade_history', () => {
  const trades = [
    {
      time: 't1', tradeDate: '2026-06-12', symbol: 'sz000001', name: '平安银行', side: 'sell',
      price: 12, qty: 150, amount: 1800,
      fees: { commission: 5, stampTax: 0.9, transferFee: 0.02 }, note: '', realizedPnl: 184.07,
    },
    {
      time: 't2', tradeDate: '2026-06-12', symbol: 'sh600519', name: '贵州茅台', side: 'buy',
      price: 1500, qty: 100, amount: 150000,
      fees: { commission: 37.5, stampTax: 0, transferFee: 1.5 }, realizedPnl: null,
    },
  ];

  it('limit 限幅 1~100,缺省 20', async () => {
    m.store.getTrades.mockReturnValue([]);
    await executeTool('get_trade_history', { limit: 500 });
    expect(m.store.getTrades).toHaveBeenLastCalledWith(100);
    await executeTool('get_trade_history', { limit: -5 });
    expect(m.store.getTrades).toHaveBeenLastCalledWith(1);
    await executeTool('get_trade_history', {});
    expect(m.store.getTrades).toHaveBeenLastCalledWith(20);
    await executeTool('get_trade_history', { limit: 'abc' });
    expect(m.store.getTrades).toHaveBeenLastCalledWith(20);
  });

  it('按 symbol 过滤并映射字段:总费用、备注空值、已实现盈亏', async () => {
    m.store.getTrades.mockReturnValue(trades);
    const r = await executeTool('get_trade_history', { symbol: 'SZ000001' });
    expect(r.trades).toHaveLength(1);
    expect(r.trades[0]).toMatchObject({
      symbol: 'sz000001', side: 'sell', totalFees: 5.92, note: null, realizedPnl: 184.07,
    });

    const all = await executeTool('get_trade_history', {});
    expect(all.trades).toHaveLength(2);
    expect(all.trades[1]).toMatchObject({ symbol: 'sh600519', totalFees: 39, note: null, realizedPnl: null });
  });
});

describe('get_stock_quote', () => {
  it('非法 symbol → error', async () => {
    const r = await executeTool('get_stock_quote', { symbol: '600519' });
    expect(r.error).toContain('symbol 格式不正确');
    expect(m.market.getQuotes).not.toHaveBeenCalled();
  });

  it('行情成功 → 透出报价字段与买卖一档', async () => {
    m.market.getQuotes.mockResolvedValue({
      sz000001: {
        name: '平安银行', last: 11, changePct: 1.2, change: 0.13, open: 10.9, prevClose: 10.87,
        high: 11.1, low: 10.8, volume: 1000000, amount: 11000000, turnoverRate: 1.5,
        pe: 6.5, pb: 0.8, amplitude: 2.7, limitUp: 11.96, limitDown: 9.78,
        bid: [{ price: 11, volume: 100 }], ask: [{ price: 11.01, volume: 200 }], time: '2026-06-15 10:00',
      },
    });
    const r = await executeTool('get_stock_quote', { symbol: 'SZ000001' });
    expect(r).toMatchObject({
      symbol: 'sz000001', name: '平安银行', last: 11, changePct: 1.2, open: 10.9, prevClose: 10.87,
      limitUp: 11.96, limitDown: 9.78,
      bid1: { price: 11, volume: 100 }, ask1: { price: 11.01, volume: 200 },
      time: '2026-06-15 10:00',
    });
  });

  it('行情缺失或请求失败 → error', async () => {
    m.market.getQuotes.mockResolvedValue({});
    expect(await executeTool('get_stock_quote', { symbol: 'sz000001' }))
      .toEqual({ error: '获取 sz000001 行情失败' });

    m.market.getQuotes.mockRejectedValue(new Error('down'));
    expect(await executeTool('get_stock_quote', { symbol: 'sz000001' }))
      .toEqual({ error: '获取 sz000001 行情失败' });
  });
});

describe('get_stock_kline', () => {
  it('非法 symbol → error', async () => {
    const r = await executeTool('get_stock_kline', { symbol: 'bad' });
    expect(r.error).toContain('symbol 格式不正确');
  });

  it('周期归一(非 week 一律 day)与 limit 限幅 10~250', async () => {
    const bars = [{ close: 11 }, { close: 11.2 }, { close: 11.1 }];
    m.market.getKline.mockResolvedValue(bars);

    const r = await executeTool('get_stock_kline', { symbol: 'SZ000001', period: 'week', limit: 999 });
    expect(m.market.getKline).toHaveBeenCalledWith('sz000001', 'week', 250);
    expect(r).toEqual({ symbol: 'sz000001', period: 'week', count: 3, bars });

    await executeTool('get_stock_kline', { symbol: 'sz000001', period: 'month', limit: 5 });
    expect(m.market.getKline).toHaveBeenLastCalledWith('sz000001', 'day', 10);

    await executeTool('get_stock_kline', { symbol: 'sz000001' });
    expect(m.market.getKline).toHaveBeenLastCalledWith('sz000001', 'day', 60);
  });

  it('K 线获取失败(返回 null 或抛错)→ error', async () => {
    m.market.getKline.mockResolvedValue(null);
    expect(await executeTool('get_stock_kline', { symbol: 'sz000001' }))
      .toEqual({ error: '获取 sz000001 K线失败' });

    m.market.getKline.mockRejectedValue(new Error('down'));
    expect(await executeTool('get_stock_kline', { symbol: 'sz000001' }))
      .toEqual({ error: '获取 sz000001 K线失败' });
  });
});

describe('calculate_indicators', () => {
  it('非法 symbol → error', async () => {
    const r = await executeTool('calculate_indicators', { symbol: 'sh60051' });
    expect(r.error).toContain('symbol 格式不正确');
  });

  it('K 线不足 2 根或获取失败 → error', async () => {
    m.market.getKline.mockResolvedValue([{ close: 11 }]);
    expect(await executeTool('calculate_indicators', { symbol: 'sz000001' }))
      .toEqual({ error: '获取 sz000001 K线失败,无法计算指标' });

    m.market.getKline.mockResolvedValue(null);
    expect(await executeTool('calculate_indicators', { symbol: 'sz000001' }))
      .toEqual({ error: '获取 sz000001 K线失败,无法计算指标' });
  });

  it('成功:按指定周期取 60 根 K 线并展开指标结果', async () => {
    const bars = [{ close: 11 }, { close: 11.2 }];
    m.market.getKline.mockResolvedValue(bars);
    m.indicators.calcIndicators.mockReturnValue({ ma5: 11.1, rsi: 55 });

    const r = await executeTool('calculate_indicators', { symbol: 'SZ000001', period: 'week' });
    expect(m.market.getKline).toHaveBeenCalledWith('sz000001', 'week', 60);
    expect(m.indicators.calcIndicators).toHaveBeenCalledWith(bars);
    expect(r).toEqual({ symbol: 'sz000001', ma5: 11.1, rsi: 55 });
  });
});

describe('get_stock_fundamentals', () => {
  it('非法 symbol → error', async () => {
    const r = await executeTool('get_stock_fundamentals', { symbol: 'bad' });
    expect(r.error).toContain('symbol 格式不正确');
  });

  it('基本面获取失败 → 提示可继续基于技术面分析', async () => {
    m.market.getFundamentals.mockResolvedValue(null);
    m.market.getQuotes.mockResolvedValue({});
    const r = await executeTool('get_stock_fundamentals', { symbol: 'sz000001' });
    expect(r.error).toContain('获取 sz000001 基本面数据失败');
    expect(r.error).toContain('技术面');
  });

  it('成功:基本面 + 实时估值(PE/PB/总市值)合并', async () => {
    m.market.getFundamentals.mockResolvedValue({ roe: 12.3, reportPeriods: ['2025', '2024'] });
    m.market.getQuotes.mockResolvedValue({ sz000001: { name: '平安银行', pe: 6.5, pb: 0.8, totalMv: 2500 } });

    const r = await executeTool('get_stock_fundamentals', { symbol: 'SZ000001' });
    expect(m.market.getFundamentals).toHaveBeenCalledWith('sz000001');
    expect(r).toMatchObject({
      roe: 12.3,
      reportPeriods: ['2025', '2024'],
      name: '平安银行',
      valuation: { pe: 6.5, pb: 0.8, totalMarketCapYi: 2500 },
    });
    expect(typeof r.valuationNote).toBe('string');
  });

  it('实时报价失败 → 基本面仍返回,名称与估值置 null', async () => {
    m.market.getFundamentals.mockResolvedValue({ roe: 12.3 });
    m.market.getQuotes.mockRejectedValue(new Error('down'));

    const r = await executeTool('get_stock_fundamentals', { symbol: 'sz000001' });
    expect(r.roe).toBe(12.3);
    expect(r.name).toBeNull();
    expect(r.valuation).toEqual({ pe: null, pb: null, totalMarketCapYi: null });
  });
});

describe('get_market_context', () => {
  it('返回大盘指数摘要与当前模式/交易日', async () => {
    m.service.getStatus.mockResolvedValue({ mode: 'afterHours', tradeDate: '2026-06-15' });
    m.market.getIndices.mockResolvedValue([
      { name: '上证指数', symbol: 'sh000001', last: 3000, changePct: 0.5, extra: 'x' },
      { name: '深证成指', symbol: 'sz399001', last: 10000, changePct: -0.2, extra: 'y' },
    ]);

    const r = await executeTool('get_market_context', {});
    expect(r).toEqual({
      mode: 'afterHours',
      tradeDate: '2026-06-15',
      indices: [
        { name: '上证指数', symbol: 'sh000001', last: 3000, changePct: 0.5 },
        { name: '深证成指', symbol: 'sz399001', last: 10000, changePct: -0.2 },
      ],
    });
  });

  it('指数接口失败(降级为空数组)仍返回模式', async () => {
    m.service.getStatus.mockResolvedValue({ mode: 'live', tradeDate: '2026-06-15' });
    m.market.getIndices.mockRejectedValue(new Error('down'));
    const r = await executeTool('get_market_context', {});
    expect(r).toEqual({ mode: 'live', tradeDate: '2026-06-15', indices: [] });
  });
});

describe('get_portfolio_risk_snapshot', () => {
  it('空仓 → 直接返回提示,不请求行情/指标', async () => {
    m.store.getPositions.mockReturnValue({});
    const r = await executeTool('get_portfolio_risk_snapshot', {});
    expect(r).toEqual({ positions: [], note: '当前空仓' });
    expect(m.market.getQuotes).not.toHaveBeenCalled();
    expect(m.service.getStatus).not.toHaveBeenCalled();
    expect(m.market.getKline).not.toHaveBeenCalled();
  });

  it('多持仓 → 计算盈亏/可用量/风险字段,并按复合风险分排序', async () => {
    m.store.getPositions.mockReturnValue({
      sz000001: {
        symbol: 'sz000001', name: '平安银行',
        lots: [
          { qty: 1000, date: '2026-06-12', cost: 10000 },
          { qty: 500, date: '2026-06-15', cost: 5200 },
        ],
      },
      sh600519: {
        symbol: 'sh600519', name: '贵州茅台',
        lots: [{ qty: 100, date: '2026-06-12', cost: 150000 }],
      },
    });
    m.market.getQuotes.mockResolvedValue({ sz000001: { last: 11 }, sh600519: { last: 1400 } });
    m.service.getStatus.mockResolvedValue({ tradeDate: '2026-06-15' });
    m.market.getKline.mockImplementation(async (s) => [{ symbol: s }]);
    m.indicators.calcIndicators.mockImplementation((bars) => ({ rsi: bars[0].symbol === 'sh600519' ? 80 : 50 }));
    m.indicators.riskSnapshotFields.mockImplementation((ind) => ({
      rsi: ind.rsi,
      range20Position: ind.rsi === 80 ? 0.9 : 0.3,
      volatility20: 0.02,
    }));

    const r = await executeTool('get_portfolio_risk_snapshot', {});
    expect(r.positions.map((p) => p.symbol)).toEqual(['sh600519', 'sz000001']); // 风险分高的在前
    expect(r.positions[0]).toMatchObject({
      symbol: 'sh600519', name: '贵州茅台', totalQty: 100, availableQty: 100,
      costPrice: 1500, last: 1400, pnlPct: -6.67, rsi: 80,
    });
    expect(r.positions[1]).toMatchObject({
      symbol: 'sz000001', name: '平安银行', totalQty: 1500, availableQty: 1000,
      costPrice: 10.13, last: 11, pnlPct: 8.55, rsi: 50,
    });
    expect(m.market.getKline).toHaveBeenCalledWith('sz000001', 'day', 60);
    expect(m.market.getKline).toHaveBeenCalledWith('sh600519', 'day', 60);
    expect(typeof r.rankedBy).toBe('string');
  });

  it('行情与 K 线都失败 → 仍返回持仓行,现价/盈亏为 null', async () => {
    m.store.getPositions.mockReturnValue({
      sz000001: { symbol: 'sz000001', name: '平安银行', lots: [{ qty: 1000, date: '2026-06-12', cost: 10000 }] },
    });
    m.market.getQuotes.mockRejectedValue(new Error('down'));
    m.service.getStatus.mockResolvedValue({ tradeDate: '2026-06-15' });
    m.market.getKline.mockRejectedValue(new Error('down'));

    const r = await executeTool('get_portfolio_risk_snapshot', {});
    expect(r.positions).toHaveLength(1);
    expect(r.positions[0]).toMatchObject({ symbol: 'sz000001', last: null, pnlPct: null, totalQty: 1000 });
  });
});

describe('executeTool 异常包装与超时', () => {
  it('执行器抛异常 → 包装为 error,不向上抛出', async () => {
    m.store.getPositions.mockImplementation(() => { throw new Error('boom'); });
    const r = await executeTool('get_position', { symbol: 'sz000001' });
    expect(r).toEqual({ error: '工具执行失败:boom' });
  });

  it('默认工具 3 秒超时 → 返回超时 error', async () => {
    vi.useFakeTimers();
    m.service.getAccountOverview.mockImplementation(() => new Promise(() => {})); // 永不返回
    const p = executeTool('get_account', {});
    await vi.advanceTimersByTimeAsync(3000);
    expect(await p).toEqual({ error: '工具执行失败:工具执行超时(3s)' });
  });

  it('基本面工具专属 8 秒超时', async () => {
    vi.useFakeTimers();
    m.market.getFundamentals.mockImplementation(() => new Promise(() => {}));
    m.market.getQuotes.mockImplementation(() => new Promise(() => {}));
    const p = executeTool('get_stock_fundamentals', { symbol: 'sz000001' });
    await vi.advanceTimersByTimeAsync(7999);
    let settled = false;
    p.then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await p).toEqual({ error: '工具执行失败:工具执行超时(8s)' });
  });
});
