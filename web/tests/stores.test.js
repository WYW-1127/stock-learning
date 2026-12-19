// Pinia store 单测(mock ../src/api.js,不发真实网络)
// 覆盖:account(刷新/盈亏计算/失败容错/重置)、content(术语与课程懒加载/查找)、
//      market(轮询合并去重/降级/定时器与页面隐藏暂停/自选增删/临时关注)
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';

const mocks = vi.hoisted(() => ({
  api: {
    getAccount: vi.fn(),
    resetAccount: vi.fn(),
    getTerms: vi.fn(),
    getLessons: vi.fn(),
    getStatus: vi.fn(),
    getIndices: vi.fn(),
    getWatchlist: vi.fn(),
    getQuotes: vi.fn(),
    addWatch: vi.fn(),
    removeWatch: vi.fn(),
  },
}));

vi.mock('../src/api.js', () => ({ api: mocks.api }));

import { useAccountStore } from '../src/stores/account.js';
import { useContentStore } from '../src/stores/content.js';
import { useMarketStore } from '../src/stores/market.js';

beforeEach(() => {
  setActivePinia(createPinia());
  vi.clearAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('useAccountStore', () => {
  it('初始状态:未加载、现金为空、无总盈亏', () => {
    const s = useAccountStore();
    expect(s.loaded).toBe(false);
    expect(s.cash).toBeNull();
    expect(s.totalAssets).toBeNull();
    expect(s.totalPnl).toBeNull();
    expect(s.positions).toEqual([]);
    expect(s.marketOk).toBe(true);
    expect(s.positionOf('sz000001')).toBeNull();
  });

  it('refresh 成功:写入账户/持仓/总资产/行情状态并标记已加载', async () => {
    mocks.api.getAccount.mockResolvedValue({
      ok: true,
      account: { cash: 50000, initialCash: 100000 },
      positions: [{ symbol: 'sz000001', name: '平安银行' }],
      totalAssets: 61000,
      marketOk: true,
    });
    const s = useAccountStore();
    await s.refresh();

    expect(s.loaded).toBe(true);
    expect(s.cash).toBe(50000);
    expect(s.totalAssets).toBe(61000);
    expect(s.totalPnl).toBe(-39000);
    expect(s.positions).toHaveLength(1);
    expect(s.positionOf('sz000001')).toMatchObject({ name: '平安银行' });
    expect(s.positionOf('sh600519')).toBeNull();
  });

  it('totalPnl 四舍五入到分,数据不完整时为 null', () => {
    const s = useAccountStore();
    s.$patch({ totalAssets: 1000.3, account: { cash: 1, initialCash: 1000.1 } });
    expect(s.totalPnl).toBe(0.2);
    s.$patch({ totalAssets: null });
    expect(s.totalPnl).toBeNull();
    s.$patch({ totalAssets: 100, account: { cash: 1, initialCash: null } });
    expect(s.totalPnl).toBeNull();
  });

  it('refresh 业务失败(ok:false)不改动已有状态', async () => {
    mocks.api.getAccount.mockResolvedValue({
      ok: true, account: { cash: 50000, initialCash: 100000 }, positions: [], totalAssets: 50000, marketOk: false,
    });
    const s = useAccountStore();
    await s.refresh();

    mocks.api.getAccount.mockResolvedValue({ ok: false });
    await s.refresh();
    expect(s.cash).toBe(50000);
    expect(s.marketOk).toBe(false);
    expect(s.loaded).toBe(true);
  });

  it('refresh 网络异常被吞掉,不向上抛出', async () => {
    mocks.api.getAccount.mockRejectedValue(new Error('network down'));
    const s = useAccountStore();
    await expect(s.refresh()).resolves.toBeUndefined();
    expect(s.loaded).toBe(false);
    expect(s.cash).toBeNull();
  });

  it('reset 先请求重置再刷新账户', async () => {
    const order = [];
    mocks.api.resetAccount.mockImplementation(async () => { order.push('reset'); return { ok: true }; });
    mocks.api.getAccount.mockImplementation(async () => {
      order.push('refresh');
      return { ok: true, account: { cash: 100000, initialCash: 100000 }, positions: [], totalAssets: 100000, marketOk: true };
    });
    const s = useAccountStore();
    await s.reset();
    expect(order).toEqual(['reset', 'refresh']);
    expect(s.cash).toBe(100000);
    expect(s.positions).toEqual([]);
    expect(s.loaded).toBe(true);
  });
});

describe('useContentStore', () => {
  const terms = [
    { id: 'turnover', term: '换手率', explain: '当天成交的股票数量占流通股的比例' },
    { id: 'limit-up', term: '涨停', explain: '当日价格涨到上限' },
  ];
  const lessons = [{ id: '01-what-is-stock', title: '股票是什么' }];

  it('ensureTerms 首次加载后缓存,重复调用不再请求', async () => {
    mocks.api.getTerms.mockResolvedValue({ ok: true, terms });
    const s = useContentStore();
    await s.ensureTerms();
    expect(s.terms).toEqual(terms);
    expect(mocks.api.getTerms).toHaveBeenCalledTimes(1);

    await s.ensureTerms();
    expect(mocks.api.getTerms).toHaveBeenCalledTimes(1);
  });

  it('findTerm 按词面精确查找,找不到返回 null', async () => {
    mocks.api.getTerms.mockResolvedValue({ ok: true, terms });
    const s = useContentStore();
    await s.ensureTerms();
    expect(s.findTerm('换手率')).toEqual(terms[0]);
    expect(s.findTerm('佣金')).toBeNull();
  });

  it('ensureTerms 请求失败或返回缺字段时容错为空数组,下次可重试', async () => {
    mocks.api.getTerms.mockRejectedValueOnce(new Error('down'));
    const s = useContentStore();
    await expect(s.ensureTerms()).resolves.toBeUndefined();
    expect(s.terms).toEqual([]);

    mocks.api.getTerms.mockResolvedValueOnce({ ok: false });
    await s.ensureTerms();
    expect(s.terms).toEqual([]);

    mocks.api.getTerms.mockResolvedValueOnce({ ok: true, terms });
    await s.ensureTerms();
    expect(s.terms).toEqual(terms);
    expect(mocks.api.getTerms).toHaveBeenCalledTimes(3);
  });

  it('ensureLessons 首次加载后缓存,失败容错', async () => {
    mocks.api.getLessons.mockRejectedValueOnce(new Error('down'));
    const s = useContentStore();
    await s.ensureLessons();
    expect(s.lessons).toEqual([]);

    mocks.api.getLessons.mockResolvedValue({ ok: true, lessons });
    await s.ensureLessons();
    expect(s.lessons).toEqual(lessons);
    await s.ensureLessons();
    expect(mocks.api.getLessons).toHaveBeenCalledTimes(2);
  });
});

describe('useMarketStore 数据刷新', () => {
  const indices = [
    { symbol: 'sh000001', name: '上证指数', last: 3000 },
    { symbol: 'sz399001', name: '深证成指', last: 10000 },
  ];

  it('refreshStatus 成功写入状态,失败保留旧值', async () => {
    mocks.api.getStatus.mockResolvedValueOnce({ mode: 'afterHours', tradeDate: '2026-06-15' });
    const s = useMarketStore();
    await s.refreshStatus();
    expect(s.status).toEqual({ mode: 'afterHours', tradeDate: '2026-06-15' });

    mocks.api.getStatus.mockRejectedValueOnce(new Error('down'));
    await s.refreshStatus();
    expect(s.status).toEqual({ mode: 'afterHours', tradeDate: '2026-06-15' });
  });

  it('loadIndices / loadWatchlist 成功写入,失败保留旧值', async () => {
    const s = useMarketStore();
    mocks.api.getIndices.mockResolvedValueOnce({ ok: true, indices });
    await s.loadIndices();
    expect(s.indices).toEqual(indices);
    mocks.api.getIndices.mockRejectedValueOnce(new Error('down'));
    await s.loadIndices();
    expect(s.indices).toEqual(indices);

    mocks.api.getWatchlist.mockResolvedValueOnce({ ok: true, watchlist: ['sh600519'] });
    await s.loadWatchlist();
    expect(s.watchlist).toEqual(['sh600519']);
    mocks.api.getWatchlist.mockRejectedValueOnce(new Error('down'));
    await s.loadWatchlist();
    expect(s.watchlist).toEqual(['sh600519']);
  });

  it('pollQuotes 合并指数+自选+额外代码并去重,报价合并后保留旧键', async () => {
    const s = useMarketStore();
    s.$patch({
      indices: [{ symbol: 'sh000001' }],
      watchlist: ['sz000001', 'sh000001'],
      quotes: { sh600000: { last: 8 } },
    });
    mocks.api.getQuotes.mockResolvedValue({
      ok: true,
      quotes: { sh000001: { last: 3010 }, sz000001: { last: 11 }, sh600036: { last: 40 } },
    });

    await s.pollQuotes(['sz000001', 'sh600036']);

    expect(mocks.api.getQuotes).toHaveBeenCalledWith(['sh000001', 'sz000001', 'sh600036']);
    expect(s.quotes).toEqual({
      sh600000: { last: 8 },
      sh000001: { last: 3010 },
      sz000001: { last: 11 },
      sh600036: { last: 40 },
    });
    expect(s.quotesError).toBe(false);
    expect(s.quoteTime).toBeInstanceOf(Date);
  });

  it('pollQuotes 无任何代码时不请求接口', async () => {
    const s = useMarketStore();
    await s.pollQuotes();
    expect(mocks.api.getQuotes).not.toHaveBeenCalled();
  });

  it('pollQuotes 行情失败:置降级标志但不清空旧报价', async () => {
    const s = useMarketStore();
    s.$patch({ watchlist: ['sz000001'], quotes: { sz000001: { last: 10 } } });
    mocks.api.getQuotes.mockRejectedValue(new Error('down'));

    await s.pollQuotes();
    expect(s.quotesError).toBe(true);
    expect(s.quotes.sz000001).toEqual({ last: 10 });

    // 下次成功自动解除降级
    mocks.api.getQuotes.mockResolvedValue({ ok: true, quotes: { sz000001: { last: 10.5 } } });
    await s.pollQuotes();
    expect(s.quotesError).toBe(false);
    expect(s.quotes.sz000001.last).toBe(10.5);
  });

  it('init 依次拉状态/指数/自选/报价并启动轮询', async () => {
    vi.useFakeTimers();
    mocks.api.getStatus.mockResolvedValue({ mode: 'live', tradeDate: '2026-06-15' });
    mocks.api.getIndices.mockResolvedValue({ ok: true, indices });
    mocks.api.getWatchlist.mockResolvedValue({ ok: true, watchlist: ['sz000001'] });
    mocks.api.getQuotes.mockResolvedValue({ ok: true, quotes: { sh000001: { last: 3000 } } });

    const s = useMarketStore();
    await s.init();
    expect(s.status.mode).toBe('live');
    expect(s.indices).toHaveLength(2);
    expect(s.watchlist).toEqual(['sz000001']);
    expect(mocks.api.getQuotes).toHaveBeenCalledWith(['sh000001', 'sz399001', 'sz000001']);
    expect(s.quotes.sh000001.last).toBe(3000);
    expect(s._timer).not.toBeNull();

    // 每 5 秒轮询一次
    mocks.api.getQuotes.mockClear();
    await vi.advanceTimersByTimeAsync(5000);
    expect(mocks.api.getQuotes).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10000);
    expect(mocks.api.getQuotes).toHaveBeenCalledTimes(3);
    s.stopPolling();
    await vi.advanceTimersByTimeAsync(10000);
    expect(mocks.api.getQuotes).toHaveBeenCalledTimes(3);
    expect(s._timer).toBeNull();
  });

  it('页面隐藏时轮询暂停,回到页面立即可见时立刻刷新', async () => {
    vi.useFakeTimers();
    let hidden = false;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    try {
      const s = useMarketStore();
      s.$patch({ watchlist: ['sz000001'] });
      mocks.api.getQuotes.mockResolvedValue({ ok: true, quotes: { sz000001: { last: 10 } } });
      s.startPolling();

      hidden = true;
      await vi.advanceTimersByTimeAsync(10000);
      expect(mocks.api.getQuotes).not.toHaveBeenCalled();

      hidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
      expect(mocks.api.getQuotes).toHaveBeenCalled();
      s.stopPolling();
    } finally {
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    }
  });

  it('track 把个股加入轮询并去重,untrack 移除后定时轮询不再带它', async () => {
    vi.useFakeTimers();
    const s = useMarketStore();
    s.$patch({ watchlist: ['sz000001'] });
    mocks.api.getQuotes.mockResolvedValue({ ok: true, quotes: {} });

    s.track('sh600519');
    expect(mocks.api.getQuotes).toHaveBeenLastCalledWith(['sz000001', 'sh600519']);
    s.track('sh600519');
    expect(s._extra).toEqual(['sh600519']);

    s.startPolling();
    mocks.api.getQuotes.mockClear();
    await vi.advanceTimersByTimeAsync(5000);
    expect(mocks.api.getQuotes).toHaveBeenLastCalledWith(['sz000001', 'sh600519']);

    s.untrack('sh600519');
    await vi.advanceTimersByTimeAsync(5000);
    expect(mocks.api.getQuotes).toHaveBeenLastCalledWith(['sz000001']);
    s.stopPolling();
  });
});

describe('useMarketStore.toggleWatch', () => {
  it('未自选时添加成功并同步服务端返回列表', async () => {
    mocks.api.addWatch.mockResolvedValue({ ok: true, watchlist: ['sh600519', 'sz000001', 'sh600036'] });
    const s = useMarketStore();
    s.watchlist = ['sh600519', 'sz000001'];
    await s.toggleWatch('sh600036');
    expect(mocks.api.addWatch).toHaveBeenCalledWith('sh600036');
    expect(s.watchlist).toEqual(['sh600519', 'sz000001', 'sh600036']);
  });

  it('添加被拒 → alert 原因,自选列表不变', async () => {
    const alertMock = vi.fn();
    vi.stubGlobal('alert', alertMock);
    mocks.api.addWatch.mockResolvedValue({ ok: false, reason: '自选最多 30 只,请先移除一些' });
    const s = useMarketStore();
    s.watchlist = ['sh600519'];
    await s.toggleWatch('sh600036');
    expect(alertMock).toHaveBeenCalledWith('自选最多 30 只,请先移除一些');
    expect(s.watchlist).toEqual(['sh600519']);
  });

  it('已在自选时取消关注,删除失败则列表不变', async () => {
    const s = useMarketStore();
    s.watchlist = ['sh600519', 'sz000001'];

    mocks.api.removeWatch.mockResolvedValueOnce({ ok: false });
    await s.toggleWatch('sz000001');
    expect(mocks.api.removeWatch).toHaveBeenCalledWith('sz000001');
    expect(s.watchlist).toEqual(['sh600519', 'sz000001']);

    mocks.api.removeWatch.mockResolvedValueOnce({ ok: true, watchlist: ['sh600519'] });
    await s.toggleWatch('sz000001');
    expect(s.watchlist).toEqual(['sh600519']);
  });
});
