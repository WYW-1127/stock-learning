// 费用预览单测:fees.js 规则(佣金万2.5最低5元/印花税仅卖出0.05%/过户费万0.1/逐项四舍五入到分)
// 另做前后端规则一致性校验:同一笔成交,fees.js 预览结果必须与 server engine/fees.js 完全一致(防两边漂移)
import { describe, it, expect } from 'vitest';
import { calcFeesPreview, FEE_CONFIG } from '../src/fees.js';
import { calcFees as calcFeesServer } from '../../server/src/engine/fees.js';

describe('calcFeesPreview 边界与非法输入', () => {
  it.each([0, -1, -0.01, NaN, undefined, null, 'abc'])('金额 %s 不产生费用,全部返回 0', (amount) => {
    expect(calcFeesPreview('buy', amount)).toEqual({ commission: 0, stampTax: 0, transferFee: 0, total: 0 });
    expect(calcFeesPreview('sell', amount)).toEqual({ commission: 0, stampTax: 0, transferFee: 0, total: 0 });
  });

  it('配置常量与后端规则一致', () => {
    expect(FEE_CONFIG).toEqual({
      commissionRate: 0.00025,
      minCommission: 5,
      stampTaxRate: 0.0005,
      transferFeeRate: 0.00001,
    });
  });
});

describe('calcFeesPreview 买入', () => {
  it('小额成交佣金按最低 5 元收,无印花税', () => {
    // 100 股 × 10 元 = 1000 元:佣金 0.25→5,过户费 0.01
    expect(calcFeesPreview('buy', 1000)).toEqual({ commission: 5, stampTax: 0, transferFee: 0.01, total: 5.01 });
  });

  it('大额成交佣金按万 2.5 实算,过户费按万 0.1', () => {
    // 平安银行 1000 股 × 10 元 = 10000 元:佣金 2.5→5(仍触底),过户费 0.1
    expect(calcFeesPreview('buy', 10000)).toEqual({ commission: 5, stampTax: 0, transferFee: 0.1, total: 5.1 });
    // 100000 元:佣金 25,过户费 1
    expect(calcFeesPreview('buy', 100000)).toEqual({ commission: 25, stampTax: 0, transferFee: 1, total: 26 });
  });

  it('佣金最低 5 元临界点:20000 元恰好 5 元,30000 元起按比例实算', () => {
    expect(calcFeesPreview('buy', 20000).commission).toBe(5);
    expect(calcFeesPreview('buy', 20001).commission).toBe(5);
    expect(calcFeesPreview('buy', 30000).commission).toBe(7.5);
  });
});

describe('calcFeesPreview 卖出', () => {
  it('卖出加收印花税 0.05%', () => {
    // 1800 元:佣金 5,印花税 0.9,过户费 0.02 → 合计 5.92
    expect(calcFeesPreview('sell', 1800)).toEqual({ commission: 5, stampTax: 0.9, transferFee: 0.02, total: 5.92 });
  });

  it('大额卖出三项费用逐项四舍五入到分', () => {
    // 150000 元:佣金 37.5,印花税 75,过户费 1.5
    expect(calcFeesPreview('sell', 150000)).toEqual({ commission: 37.5, stampTax: 75, transferFee: 1.5, total: 114 });
  });

  it('非分位金额逐项四舍五入后再求和', () => {
    // 12345.67 元:佣金 3.086→最低5,印花税 6.172835→6.17,过户费 0.1234567→0.12
    expect(calcFeesPreview('sell', 12345.67)).toEqual({ commission: 5, stampTax: 6.17, transferFee: 0.12, total: 11.29 });
  });
});

describe('与后端 engine/fees.js 规则一致性(防两端漂移)', () => {
  const amounts = [
    1, 100, 1000, 1800, 5000, 9999.99, 10000, 12345.67, 19999, 20000, 20001,
    30000, 50000, 88888.88, 100000, 150000, 250000.5, 1000000,
  ];
  const sides = ['buy', 'sell'];

  it.each(sides)('%s 方向:全部样本逐字段一致', (side) => {
    for (const amount of amounts) {
      const preview = calcFeesPreview(side, amount);
      const server = calcFeesServer(side, amount);
      expect(preview, `side=${side} amount=${amount}`).toEqual({
        commission: server.commission,
        stampTax: server.stampTax,
        transferFee: server.transferFee,
        total: server.total,
      });
    }
  });
});
