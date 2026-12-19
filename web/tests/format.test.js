// 展示格式化 format.js 单测:金额/百分比/涨跌文案/语义色/大数汉化/时间
import { describe, it, expect } from 'vitest';
import {
  fmtMoney, fmtMoneyK, fmtNum, fmtPct, fmtChange, clsOf,
  fmtHand, fmtYuan, fmtYi, boardName, fmtTime,
} from '../src/format.js';

describe('金额与数字格式化', () => {
  it('fmtMoney 保留两位小数,非数字显示 --', () => {
    expect(fmtMoney(1000)).toBe('¥1000.00');
    expect(fmtMoney(5.01)).toBe('¥5.01');
    expect(fmtMoney(-10.52)).toBe('¥-10.52');
    expect(fmtMoney(0)).toBe('¥0.00');
    expect(fmtMoney(NaN)).toBe('--');
    expect(fmtMoney(null)).toBe('--');
    expect(fmtMoney(undefined)).toBe('--');
    expect(fmtMoney(Infinity)).toBe('--');
  });

  it('fmtMoneyK 带千分位', () => {
    expect(fmtMoneyK(1456)).toBe('¥1,456.00');
    expect(fmtMoneyK(1234567.891)).toBe('¥1,234,567.89');
    expect(fmtMoneyK(NaN)).toBe('--');
  });

  it('fmtNum 支持指定小数位与千分位', () => {
    expect(fmtNum(12345.678)).toBe('12,345.68');
    expect(fmtNum(12345.678, 0)).toBe('12,346');
    expect(fmtNum(0.5, 3)).toBe('0.500');
    expect(fmtNum(undefined)).toBe('--');
  });

  it('fmtPct / fmtChange', () => {
    expect(fmtPct(1.2)).toBe('1.20%');
    expect(fmtPct(-0.5)).toBe('-0.50%');
    expect(fmtPct(NaN)).toBe('--');
    expect(fmtChange(0.13, 1.2)).toBe('+0.13 (+1.20%)');
    expect(fmtChange(-0.13, -1.2)).toBe('-0.13 (-1.20%)');
    expect(fmtChange(0, 0)).toBe('+0.00 (+0.00%)');
    expect(fmtChange(NaN, 1)).toBe('--');
    expect(fmtChange(1, undefined)).toBe('--');
  });
});

describe('clsOf 涨跌语义色(A股红涨绿跌)', () => {
  it.each([
    [1, 'up'],
    [0.0001, 'up'],
    [-0.01, 'down'],
    [0, 'flat'],
    [1e-12, 'flat'], // 浮点误差视为平
    [NaN, 'flat'],
    [null, 'flat'],
    [undefined, 'flat'],
  ])('clsOf(%s) → %s', (v, expected) => {
    expect(clsOf(v)).toBe(expected);
  });
});

describe('大数汉化', () => {
  it('fmtHand 成交量(手)', () => {
    expect(fmtHand(123)).toBe('123.00手');
    expect(fmtHand(12345)).toBe('1.23万手');
    expect(fmtHand(9999)).toBe('9999.00手');
    expect(fmtHand(10000)).toBe('1.00万手');
    expect(fmtHand(123456789)).toBe('1.23亿手');
    expect(fmtHand(NaN)).toBe('--');
  });

  it('fmtYuan 成交额(元)', () => {
    expect(fmtYuan(100)).toBe('100.00');
    expect(fmtYuan(12345)).toBe('1.23万');
    expect(fmtYuan(250000000)).toBe('2.50亿');
    expect(fmtYuan(1.2e12)).toBe('1.20万亿');
    expect(fmtYuan(undefined)).toBe('--');
  });

  it('fmtYi 市值(亿元)', () => {
    expect(fmtYi(123.456)).toBe('123.46亿');
    expect(fmtYi(9999)).toBe('9999.00亿');
    expect(fmtYi(15000)).toBe('1.50万亿');
    expect(fmtYi(null)).toBe('--');
  });
});

describe('板块名称与时间格式化', () => {
  it('boardName 覆盖四个板块', () => {
    expect(boardName).toEqual({ main: '主板', gem: '创业板', star: '科创板', bjs: '北交所' });
  });

  it('fmtTime 输出 YYYY-MM-DD HH:mm(本地时区),空值显示 --', () => {
    const iso = new Date(2026, 5, 15, 9, 5).toISOString();
    expect(fmtTime(iso)).toBe('2026-06-15 09:05');
    expect(fmtTime('')).toBe('--');
    expect(fmtTime(null)).toBe('--');
  });
});
