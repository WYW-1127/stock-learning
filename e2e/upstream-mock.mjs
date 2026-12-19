// E2E 上游行情模拟 — 由 `node --import ./upstream-mock.mjs` 在服务端进程内预加载
// 只放行本机(127.0.0.1/localhost)的真实 HTTP;腾讯报价/K线/分时/搜索返回确定性假数据;
// 其余外部请求直接抛错:既保证离线可跑,也防止测试误触真实上游或消耗 LLM 额度。
import { createRequire } from 'node:module';

// 复用 server 已安装的 iconv-lite,把腾讯接口的 GBK 报文按真实编码返回
const require = createRequire(new URL('../server/package.json', import.meta.url));
const iconv = require('iconv-lite');

const realFetch = globalThis.fetch.bind(globalThis);

const pad2 = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const ymdCompact = (d) => `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`;
const round2 = (x) => Math.round(x * 100) / 100;
const TODAY = new Date();

// ---- 行情快照(与 E2E 断言中的数字一致;测试运行时不会变) ----
const INDEX_SET = new Set(['sh000001', 'sz399001', 'sz399006']);
const QUOTES = {
  sh000001: {
    name: '上证指数', last: 3200, prevClose: 3180, open: 3185, high: 3210, low: 3175,
    volume: 3200000, amountWan: 41000000, turnover: 1.1, pe: 13.2, pb: 1.3, floatMv: 520000, totalMv: 560000,
  },
  sz399001: {
    name: '深证成指', last: 10500, prevClose: 10480, open: 10490, high: 10520, low: 10460,
    volume: 4100000, amountWan: 52000000, turnover: 1.4, pe: 21.5, pb: 2.1, floatMv: 340000, totalMv: 360000,
  },
  sz399006: {
    name: '创业板指', last: 2200, prevClose: 2180, open: 2185, high: 2205, low: 2176,
    volume: 1200000, amountWan: 21000000, turnover: 1.8, pe: 31.2, pb: 3.6, floatMv: 130000, totalMv: 150000,
  },
  sz000001: {
    name: '平安银行', last: 10.5, prevClose: 10.4, open: 10.42, high: 10.6, low: 10.35,
    limitUp: 11.44, limitDown: 9.36, volume: 1234567, amountWan: 12963.61,
    turnover: 1.23, pe: 5.6, pb: 0.62, floatMv: 2037.2, totalMv: 2037.5,
    bids: [[10.5, 800], [10.49, 1200], [10.48, 950], [10.47, 600], [10.46, 430]],
    asks: [[10.51, 600], [10.52, 900], [10.53, 750], [10.54, 510], [10.55, 380]],
  },
  sh600519: {
    name: '贵州茅台', last: 1500, prevClose: 1490, open: 1495, high: 1510, low: 1488,
    limitUp: 1639, limitDown: 1341, volume: 32000, amountWan: 480000,
    turnover: 0.25, pe: 22.5, pb: 8.1, floatMv: 18840, totalMv: 18846,
    bids: [[1500, 5], [1499.99, 8], [1499.98, 12], [1499.97, 6], [1499.96, 9]],
    asks: [[1500.01, 4], [1500.02, 7], [1500.03, 10], [1500.04, 5], [1500.05, 11]],
  },
};

// 腾讯实时报价字段:1 名称 / 3 现价 / 4 昨收 / 5 开盘 / 9~18 买五档 / 19~28 卖五档 /
// 30 时间 / 31 涨跌额 / 32 涨跌幅 / 33 最高 / 34 最低 / 36 成交量 / 37 成交额(万) /
// 38 换手率 / 39 PE / 43 振幅 / 44 流通市值 / 45 总市值 / 46 PB / 47 涨停 / 48 跌停
function quoteLine(symbol, q) {
  const f = new Array(52).fill('');
  f[0] = '1';
  f[1] = q.name;
  f[2] = symbol.slice(2);
  f[3] = q.last.toFixed(2);
  f[4] = q.prevClose.toFixed(2);
  f[5] = q.open.toFixed(2);
  f[6] = String(q.volume);
  for (let i = 0; i < 5; i++) {
    const [bp, bq] = q.bids?.[i] || [0, 0];
    const [ap, aq] = q.asks?.[i] || [0, 0];
    f[9 + i * 2] = bp.toFixed(2);
    f[10 + i * 2] = String(bq);
    f[19 + i * 2] = ap.toFixed(2);
    f[20 + i * 2] = String(aq);
  }
  f[30] = `${ymdCompact(TODAY)}150000`;
  f[31] = (q.last - q.prevClose).toFixed(2);
  f[32] = (((q.last - q.prevClose) / q.prevClose) * 100).toFixed(2);
  f[33] = q.high.toFixed(2);
  f[34] = q.low.toFixed(2);
  f[36] = String(q.volume);
  f[37] = String(q.amountWan ?? 0);
  f[38] = String(q.turnover ?? 0);
  f[39] = String(q.pe ?? 0);
  f[43] = (((q.high - q.low) / q.prevClose) * 100).toFixed(2);
  f[44] = String(q.floatMv ?? 0);
  f[45] = String(q.totalMv ?? 0);
  f[46] = String(q.pb ?? 0);
  // 指数没有涨跌停:传 0,market.js 会归一为 null
  f[47] = q.limitUp != null ? q.limitUp.toFixed(2) : '0';
  f[48] = q.limitDown != null ? q.limitDown.toFixed(2) : '0';
  return `v_${symbol}="${f.join('~')}";`;
}

// 生成日/周K:最后 N 根,最后一根收盘价=快照现价(指数日历最后一根落在今天)
function makeBars(symbol, klt, limit) {
  const base = QUOTES[symbol]?.last ?? 10;
  const n = Math.min(Math.max(limit, 1), 320);
  const rows = [];
  let prev = round2(base * 0.94);
  for (let offset = n - 1; offset >= 0; offset--) {
    const idx = n - 1 - offset;
    const d = new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate() - (klt === 'week' ? offset * 7 : offset));
    const close = offset === 0 ? base : round2(base * (0.94 + 0.06 * (((idx * 7) % 23) / 22)));
    const open = prev;
    const high = round2(Math.max(open, close) * 1.008);
    const low = round2(Math.min(open, close) * 0.992);
    const volume = 10000 + idx * 137;
    rows.push([ymd(d), open.toFixed(2), close.toFixed(2), high.toFixed(2), low.toFixed(2), String(volume)]);
    prev = close;
  }
  return rows;
}

function handleFqkline(url) {
  const [symbol, klt = 'day', , , limitStr] = (url.searchParams.get('param') || '').split(',');
  const limit = Number.parseInt(limitStr, 10) || 120;
  const key = klt === 'week'
    ? (INDEX_SET.has(symbol) ? 'week' : 'qfqweek')
    : (INDEX_SET.has(symbol) ? 'day' : 'qfqday');
  return jsonResponse({ code: 0, msg: '', data: { [symbol]: { [key]: makeBars(symbol, klt, limit) } } });
}

function handleMinute(url) {
  const symbol = url.searchParams.get('code') || '';
  const q = QUOTES[symbol] || { last: 10, prevClose: 10 };
  const rows = [];
  for (let i = 0; i < 30; i++) {
    const minutes = 9 * 60 + 30 + i;
    const hhmm = `${pad2(Math.floor(minutes / 60))}${pad2(minutes % 60)}`;
    const price = round2(q.last * (1 + 0.004 * Math.sin(i / 4)));
    const cumVol = (i + 1) * 100;
    const cumAmount = round2(cumVol * price * 100);
    rows.push(`${hhmm} ${price} ${cumVol} ${cumAmount.toFixed(2)}`);
  }
  return jsonResponse({
    code: 0,
    data: {
      [symbol]: {
        data: { date: ymdCompact(TODAY), data: rows },
        qt: { [symbol]: ['', '', '', '', q.prevClose.toFixed(2)] },
      },
    },
  });
}

// 腾讯 smartbox 搜索:返回 v_hint="市场~代码~名称~拼音~类型^..."(GBK 文本)
const SEARCH_ROWS = [
  { market: 'sh', code: '600519', name: '贵州茅台', pinyin: 'guizhoumaotai', type: 'GP-A', keys: ['茅台', '600519', 'gzmt', 'maotai'] },
  { market: 'sz', code: '000001', name: '平安银行', pinyin: 'pinganyinhang', type: 'GP-A', keys: ['平安', '000001', 'payh', 'pingan', '银行'] },
];

function handleSearch(url) {
  const q = (url.searchParams.get('q') || '').trim().toLowerCase();
  const hits = SEARCH_ROWS.filter((r) => r.keys.some((k) => q.includes(k) || k.includes(q)));
  const hint = hits.map((r) => [r.market, r.code, r.name, r.pinyin, r.type].join('~')).join('^');
  return new Response(iconv.encode(`v_hint="${hint}"`, 'gbk'), {
    status: 200,
    headers: { 'content-type': 'text/plain; charset=gbk' },
  });
}

function jsonResponse(obj) {
  return new Response(JSON.stringify(obj), {
    status: 200,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

globalThis.fetch = async (input, init) => {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const url = new URL(raw);
  if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') {
    return realFetch(input, init); // 本机前后端真实 HTTP 放行
  }
  if (url.hostname === 'qt.gtimg.cn') {
    // 真实接口形如 https://qt.gtimg.cn/q=sh000001,sz399001(没有 "?"),查询串在 pathname 里
    const rawQ = url.searchParams.get('q') || decodeURIComponent(url.pathname.replace(/^\/+/, '').replace(/^q=/, ''));
    const symbols = rawQ.split(',').map((s) => s.trim()).filter(Boolean);
    const lines = symbols.filter((s) => QUOTES[s]).map((s) => quoteLine(s, QUOTES[s]));
    return new Response(iconv.encode(lines.join('\n') + '\n', 'gbk'), {
      status: 200,
      headers: { 'content-type': 'text/plain; charset=gbk' },
    });
  }
  if (url.hostname === 'web.ifzq.gtimg.cn') {
    if (url.pathname === '/appstock/app/fqkline/get') return handleFqkline(url);
    if (url.pathname === '/appstock/app/minute/query') return handleMinute(url);
    return new Response('not mocked', { status: 404 });
  }
  if (url.hostname === 'smartbox.gtimg.cn') return handleSearch(url);
  // 未覆盖的外部请求直接失败(不触网):如意外走到真实 LLM/基本面接口,用例应立刻暴露
  throw new Error(`E2E 上游模拟未覆盖的外部请求: ${url.origin}${url.pathname}`);
};
