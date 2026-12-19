// OrderPanel.vue 下单抽屉组件单测(mock api,tmp Pinia 供 TermPopover 使用)
// 覆盖:初始价/模式徽标、费用预览与净额、快捷手数/仓位、前端轻校验、提交成功回执(买/卖)、
//      业务拒绝/网络异常/提交中状态、切换买卖清拒绝、关闭事件
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils';
import { createPinia } from 'pinia';

const mocks = vi.hoisted(() => ({
  api: {
    placeOrder: vi.fn(),
    getTerms: vi.fn(),
  },
}));

vi.mock('../src/api.js', () => ({ api: mocks.api }));

import OrderPanel from '../src/components/OrderPanel.vue';

// 每个用例后自动卸载组件,避免 TermPopover 的 document 点击监听残留
enableAutoUnmount(afterEach);

const QUOTE = { last: 10, limitUp: 11, limitDown: 9 };
const POSITION = { totalQty: 500, availableQty: 200 };
const BUY_TRADE = {
  id: 't0001', side: 'buy', symbol: 'sz000001', name: '平安银行',
  price: 10, qty: 100, amount: 1000,
  fees: { commission: 5, stampTax: 0, transferFee: 0.01 }, realizedPnl: null,
};

async function mountPanel(props = {}) {
  const wrapper = mount(OrderPanel, {
    props: {
      symbol: 'sz000001',
      name: '平安银行',
      quote: QUOTE,
      position: POSITION,
      cash: 100000,
      mode: 'live',
      initialSide: 'buy',
      ...props,
    },
    global: { plugins: [createPinia()] },
  });
  await flushPromises();
  return wrapper;
}

const inputs = (w) => w.findAll('input');
const priceInput = (w) => inputs(w)[0];
const qtyInput = (w) => inputs(w)[1];
const noteInput = (w) => inputs(w)[2];
const warnText = (w) => (w.find('.warn').exists() ? w.find('.warn').text() : '');
const feesText = (w) => w.find('.fees').text();

async function fillOrder(w, { price, qty, note } = {}) {
  if (price !== undefined) await priceInput(w).setValue(price);
  if (qty !== undefined) await qtyInput(w).setValue(qty);
  if (note !== undefined) await noteInput(w).setValue(note);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.api.getTerms.mockResolvedValue({ ok: true, terms: [] });
  mocks.api.placeOrder.mockReset();
});

describe('OrderPanel 初始渲染与费用预览', () => {
  it('买入默认态:价格预填现价、标题/可用资金/涨跌停提示正确', async () => {
    const w = await mountPanel();
    expect(w.find('h2').text()).toBe('买入 平安银行');
    expect(w.find('.code').text()).toBe('sz000001');
    expect(priceInput(w).element.value).toBe('10');
    expect(w.find('.ctx').text()).toContain('当前价 10');
    expect(w.find('.ctx').text()).toContain('可用资金 ¥100000.00');
    expect(w.find('.hint.num').text()).toContain('涨停 11');
    expect(w.find('.hint.num').text()).toContain('跌停 9');
    expect(w.find('.mode-badge').exists()).toBe(false);
    expect(warnText(w)).toBe('');
    expect(w.find('.confirm').text()).toBe('确认买入');
    expect(w.find('.confirm').attributes('disabled')).toBeUndefined();
  });

  it('盘后模式显示徽标;现价缺失时价格留空并按收盘价撮合', async () => {
    const w = await mountPanel({ mode: 'afterHours', quote: { last: null, limitUp: null, limitDown: null } });
    expect(priceInput(w).element.value).toBe('');
    expect(w.find('.mode-badge').text()).toBe('盘后模式 · 按 收盘价 撮合');
    expect(w.find('.ctx').text()).toContain('当前价 --');
    expect(w.find('.hint.num').text()).toContain('涨停 --');

    const w2 = await mountPanel({ mode: 'afterHours' });
    expect(w2.find('.mode-badge').text()).toBe('盘后模式 · 按 10 撮合');
  });

  it('买入 100 股 @10:成交金额/佣金(最低5元)/过户费/合计扣款正确,无印花税行', async () => {
    const w = await mountPanel();
    await fillOrder(w, { qty: '100' });
    expect(feesText(w)).toContain('成交金额¥1000.00');
    expect(feesText(w)).toContain('佣金(最低 ¥5)¥5.00');
    expect(feesText(w)).toContain('过户费¥0.01');
    expect(feesText(w)).toContain('合计扣款¥1005.01');
    expect(feesText(w)).not.toContain('印花税');
  });

  it('卖出 100 股 @10:加收印花税,显示今日可卖与预计净得', async () => {
    const w = await mountPanel({ initialSide: 'sell' });
    expect(w.find('h2').text()).toBe('卖出 平安银行');
    expect(w.find('.ctx').text()).toContain('今日可卖 200 股');
    await fillOrder(w, { qty: '100' });

    expect(feesText(w)).toContain('成交金额¥1000.00');
    expect(feesText(w)).toContain('印花税(仅卖出)¥0.50');
    expect(feesText(w)).toContain('过户费¥0.01');
    expect(feesText(w)).toContain('预计净得¥994.49');
    expect(w.find('.confirm').text()).toBe('确认卖出');
  });

  it('买入/卖出 tab 切换文案与上下文联动', async () => {
    const w = await mountPanel();
    await w.find('.tab.sell').trigger('click');
    expect(w.find('h2').text()).toBe('卖出 平安银行');
    expect(w.find('.ctx').text()).toContain('今日可卖 200 股');
    expect(feesText(w)).toContain('印花税');
    expect(w.find('.confirm').text()).toBe('确认卖出');

    await w.find('.tab.buy').trigger('click');
    expect(w.find('h2').text()).toBe('买入 平安银行');
    expect(w.find('.ctx').text()).toContain('可用资金 ¥100000.00');
    expect(feesText(w)).not.toContain('印花税');
  });

  it('initialSide 非 sell 一律回落到买入', async () => {
    const w = await mountPanel({ initialSide: 'hold' });
    expect(w.find('h2').text()).toBe('买入 平安银行');
  });
});

describe('OrderPanel 快捷手数与仓位', () => {
  it('1手 / 5手 按钮设置对应股数', async () => {
    const w = await mountPanel();
    await w.findAll('.quick')[0].trigger('click');
    expect(qtyInput(w).element.value).toBe('100');
    await w.findAll('.quick')[1].trigger('click');
    expect(qtyInput(w).element.value).toBe('500');
  });

  it('买入 半仓 / 全仓 按可用资金估算整手数量(预留费用)', async () => {
    const w = await mountPanel();
    await w.findAll('.quick')[2].trigger('click');
    expect(qtyInput(w).element.value).toBe('4900');
    await w.findAll('.quick')[3].trigger('click');
    expect(qtyInput(w).element.value).toBe('9900');
    expect(warnText(w)).toBe(''); // 9900 股总扣款 99025.74 未超现金
  });

  it('卖出 半仓 / 全仓 按今日可用股数向下取整到整手', async () => {
    const w = await mountPanel({ initialSide: 'sell', position: { totalQty: 500, availableQty: 250 } });
    await w.findAll('.quick')[2].trigger('click');
    expect(qtyInput(w).element.value).toBe('100');
    await w.findAll('.quick')[3].trigger('click');
    expect(qtyInput(w).element.value).toBe('200');
  });
});

describe('OrderPanel 前端轻校验(localError)', () => {
  it('委托价高于涨停 → 提示并禁用确认按钮', async () => {
    const w = await mountPanel();
    await fillOrder(w, { price: '11.01', qty: '100' });
    expect(warnText(w)).toContain('委托价超出今日涨停价 11,请调整价格');
    expect(w.find('.confirm').attributes('disabled')).toBeDefined();
  });

  it('委托价低于跌停 → 提示并禁用', async () => {
    const w = await mountPanel();
    await fillOrder(w, { price: '8.99', qty: '100' });
    expect(warnText(w)).toContain('委托价低于今日跌停价 9,请调整价格');
    expect(w.find('.confirm').attributes('disabled')).toBeDefined();
  });

  it('买入合计扣款超过现金 → 提示并禁用', async () => {
    const w = await mountPanel();
    await fillOrder(w, { qty: '20000' });
    // 200000 + 佣金 50 + 过户费 2 = 200052
    expect(warnText(w)).toContain('现金不足:合计需 ¥200052.00,可用 ¥100000.00。试试更少的数量。');
    expect(w.find('.confirm').attributes('disabled')).toBeDefined();

    // 改回可承受数量后提示消失、按钮恢复
    await fillOrder(w, { qty: '100' });
    expect(warnText(w)).toBe('');
    expect(w.find('.confirm').attributes('disabled')).toBeUndefined();
  });

  it('卖出数量超过今日可用 → 提示并禁用', async () => {
    const w = await mountPanel({ initialSide: 'sell' });
    await fillOrder(w, { qty: '300' });
    expect(warnText(w)).toContain('卖出数量超过今日可用:持有 500 股,今日可用 200 股(T+1 规则)');
    expect(w.find('.confirm').attributes('disabled')).toBeDefined();

    await fillOrder(w, { qty: '200' });
    expect(warnText(w)).toBe('');
    expect(w.find('.confirm').attributes('disabled')).toBeUndefined();
  });

  it('价格为空不报本地错(由提交与后端兜底)', async () => {
    const w = await mountPanel({ quote: { last: null, limitUp: null, limitDown: null } });
    await fillOrder(w, { qty: '100' });
    expect(warnText(w)).toBe('');
  });
});

describe('OrderPanel 提交与回执', () => {
  it('价格/数量无效时直接拒绝,不请求接口', async () => {
    const w = await mountPanel();
    await fillOrder(w, { qty: '' });
    await w.find('.confirm').trigger('click');
    expect(warnText(w)).toContain('请输入有效的价格和数量');
    expect(mocks.api.placeOrder).not.toHaveBeenCalled();
  });

  it('买入成功:请求体正确、emit done、显示回执并清空数量与备注', async () => {
    mocks.api.placeOrder.mockResolvedValue({ ok: true, trade: BUY_TRADE });
    const w = await mountPanel();
    await fillOrder(w, { qty: '100', note: '首次买入' });
    await w.find('.confirm').trigger('click');
    await flushPromises();

    expect(mocks.api.placeOrder).toHaveBeenCalledWith({
      symbol: 'sz000001', side: 'buy', price: 10, qty: 100, note: '首次买入',
    });
    expect(w.emitted('done')).toEqual([[BUY_TRADE]]);
    const receipt = w.find('.receipt');
    expect(receipt.exists()).toBe(true);
    expect(receipt.text()).toContain('✓ 买入成交');
    expect(receipt.text()).toContain('平安银行');
    expect(receipt.text()).toContain('sz000001');
    expect(receipt.text()).toContain('成交价10');
    expect(receipt.text()).toContain('数量100 股');
    expect(receipt.text()).toContain('成交额¥1000.00');
    expect(receipt.text()).toContain('佣金¥5.00');
    expect(receipt.text()).toContain('过户费¥0.01');
    expect(receipt.text()).not.toContain('印花税');
    expect(receipt.text()).not.toContain('实现盈亏');

    expect(qtyInput(w).element.value).toBe('');
    expect(noteInput(w).element.value).toBe('');

    await receipt.find('.btn-ghost').trigger('click');
    expect(w.find('.receipt').exists()).toBe(false);
  });

  it('备注留空时请求体 note 为 null', async () => {
    mocks.api.placeOrder.mockResolvedValue({ ok: true, trade: BUY_TRADE });
    const w = await mountPanel();
    await fillOrder(w, { qty: '100' });
    await w.find('.confirm').trigger('click');
    await flushPromises();
    expect(mocks.api.placeOrder.mock.calls[0][0].note).toBeNull();
  });

  it('卖出成功:回执显示印花税、实现盈亏与 FIFO 卖出批次', async () => {
    const trade = {
      side: 'sell', price: 12, qty: 150, amount: 1800,
      fees: { commission: 5, stampTax: 0.9, transferFee: 0.02 },
      realizedPnl: 184.07,
      closeLots: { consumedCost: 1610.01, lots: [{ date: '2026-06-12', qty: 100 }, { date: '2026-06-12', qty: 50 }] },
    };
    mocks.api.placeOrder.mockResolvedValue({ ok: true, trade });
    const w = await mountPanel({ initialSide: 'sell', quote: { last: 12, limitUp: 13.2, limitDown: 9.6 } });
    await fillOrder(w, { qty: '150' });
    await w.find('.confirm').trigger('click');
    await flushPromises();

    expect(mocks.api.placeOrder.mock.calls[0][0]).toMatchObject({ side: 'sell', price: 12, qty: 150, note: null });
    const receipt = w.find('.receipt');
    expect(receipt.text()).toContain('✓ 卖出成交');
    expect(receipt.text()).toContain('印花税¥0.90');
    expect(receipt.text()).toContain('实现盈亏 +184.07');
    expect(receipt.text()).toContain('FIFO:买入于 2026-06-12 × 100股、2026-06-12 × 50股');
    expect(receipt.find('.r-pnl').classes()).toContain('up');
    expect(w.emitted('done')).toEqual([[trade]]);
  });

  it('卖出亏损回执:实现盈亏带负号、语义色为 down,无 FIFO 批次时不显示括号', async () => {
    const trade = {
      side: 'sell', price: 10, qty: 100, amount: 1000,
      fees: { commission: 5, stampTax: 0.5, transferFee: 0.01 }, realizedPnl: -10.52,
    };
    mocks.api.placeOrder.mockResolvedValue({ ok: true, trade });
    const w = await mountPanel({ initialSide: 'sell' });
    await fillOrder(w, { qty: '100' });
    await w.find('.confirm').trigger('click');
    await flushPromises();

    const pnl = w.find('.r-pnl');
    expect(pnl.text()).toBe('实现盈亏 -10.52');
    expect(pnl.classes()).toContain('down');
  });

  it('服务端业务拒绝:显示人话原因,不弹回执,不清空数量;切换买卖后清除拒绝', async () => {
    mocks.api.placeOrder.mockResolvedValue({ ok: false, reason: '今天买入的 100 股明天才能卖(A股 T+1 规则)' });
    const w = await mountPanel();
    await fillOrder(w, { qty: '100' });
    await w.find('.confirm').trigger('click');
    await flushPromises();

    expect(warnText(w)).toContain('今天买入的 100 股明天才能卖(A股 T+1 规则)');
    expect(w.find('.receipt').exists()).toBe(false);
    expect(qtyInput(w).element.value).toBe('100');
    expect(w.emitted('done')).toBeUndefined();
    expect(w.find('.confirm').attributes('disabled')).toBeUndefined();

    await w.find('.tab.sell').trigger('click');
    expect(warnText(w)).toBe('');
  });

  it('网络异常:显示兜底提示,恢复可提交', async () => {
    mocks.api.placeOrder.mockRejectedValue(new TypeError('Failed to fetch'));
    const w = await mountPanel();
    await fillOrder(w, { qty: '100' });
    await w.find('.confirm').trigger('click');
    await flushPromises();

    expect(warnText(w)).toContain('网络异常,请稍后再试(资金与持仓未受影响)');
    expect(w.find('.confirm').attributes('disabled')).toBeUndefined();
    expect(w.find('.confirm').text()).toBe('确认买入');
  });

  it('提交中按钮禁用并显示提交中…,完成后恢复', async () => {
    let resolveOrder;
    mocks.api.placeOrder.mockImplementation(() => new Promise((r) => { resolveOrder = r; }));
    const w = await mountPanel();
    await fillOrder(w, { qty: '100' });
    await w.find('.confirm').trigger('click');

    expect(w.find('.confirm').text()).toBe('提交中…');
    expect(w.find('.confirm').attributes('disabled')).toBeDefined();
    expect(mocks.api.placeOrder).toHaveBeenCalledTimes(1);

    resolveOrder({ ok: true, trade: BUY_TRADE });
    await flushPromises();
    expect(w.find('.confirm').text()).toBe('确认买入');
    expect(w.find('.receipt').exists()).toBe(true);
  });
});

describe('OrderPanel 关闭交互', () => {
  it('点 ✕ 与点遮罩空白处都 emit close', async () => {
    const w = await mountPanel();
    await w.find('.close').trigger('click');
    expect(w.emitted('close')).toHaveLength(1);

    await w.find('.scrim').trigger('click');
    expect(w.emitted('close')).toHaveLength(2);
  });
});
