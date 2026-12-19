// 交易引擎统一入口 processOrder 单测:校验 → 撮合的纯函数组合
import { describe, it, expect } from 'vitest';
import { processOrder } from '../src/engine/index.js';

const quote = { last: 10.5, limitUp: 11.0, limitDown: 10.0, name: '浦发银行' };
const tradeDate = '2026-08-28';

describe('processOrder(校验→撮合组合)', () => {
  it('合法买单:校验通过后撮合成交,且不修改入参', () => {
    const account = { cash: 100000 };
    const positions = {};
    const r = processOrder({
      order: { symbol: 'sh600519', side: 'buy', price: 10.6, qty: 100 },
      quote, account, positions, tradeDate,
    });
    expect(r.ok).toBe(true);
    expect(r.trade).toMatchObject({ symbol: 'sh600519', side: 'buy', price: 10.5, qty: 100, amount: 1050 });
    expect(r.account.cash).toBe(100000 - 1050 - 5.01);
    expect(r.positions.sh600519.lots).toEqual([{ qty: 100, date: tradeDate, cost: 1055.01 }]);
    // 纯函数:原入参不被修改
    expect(account.cash).toBe(100000);
    expect(positions).toEqual({});
  });

  it('校验拒绝(数量非 100 整数倍):直接返回拒绝原因,不进入撮合', () => {
    const r = processOrder({
      order: { symbol: 'sh600519', side: 'buy', price: 10.6, qty: 50 },
      quote, account: { cash: 100000 }, positions: {}, tradeDate,
    });
    expect(r).toEqual({ ok: false, reason: '买入数量必须是 100 股的整数倍' });
  });

  it('校验拒绝(资金不足):返回拒绝原因,不产生成交', () => {
    const r = processOrder({
      order: { symbol: 'sh600519', side: 'buy', price: 10.6, qty: 20000 },
      quote, account: { cash: 100000 }, positions: {}, tradeDate,
    });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('现金不足');
    expect(r.trade).toBeUndefined();
  });

  it('校验拒绝(卖出 T+1 锁定):当日买入当日卖被拒', () => {
    const positions = {
      sh600519: { symbol: 'sh600519', name: '浦发银行', lots: [{ qty: 100, date: tradeDate, cost: 1055.01 }] },
    };
    const r = processOrder({
      order: { symbol: 'sh600519', side: 'sell', price: 10.5, qty: 100 },
      quote, account: { cash: 100000 }, positions, tradeDate,
    });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('T+1');
  });

  it('校验通过但撮合拒绝(买价低于现价):透传撮合拒绝原因', () => {
    const r = processOrder({
      order: { symbol: 'sh600519', side: 'buy', price: 10.4, qty: 100 },
      quote, account: { cash: 100000 }, positions: {}, tradeDate,
    });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('未成交');
  });
});
