// API 客户端 api.js 单测:stub 全局 fetch,不发真实网络
// 覆盖:请求地址/方法/头/体、业务失败原样返回、HTTP 非 2xx 抛错、SSE 流式逐事件解析与容错
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { api } from '../src/api.js';

const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const encoder = new TextEncoder();
function sseResponse(chunks, status = 200) {
  const stream = new ReadableStream({
    start(ctrl) {
      for (const chunk of chunks) ctrl.enqueue(encoder.encode(chunk));
      ctrl.close();
    },
  });
  return new Response(stream, { status, headers: { 'Content-Type': 'text/event-stream' } });
}

let fetchMock;
beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('基础请求封装', () => {
  it('GET 请求带统一 JSON 头并解析 JSON', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true, mode: 'live', tradeDate: '2026-06-15' }));
    const r = await api.getStatus();
    expect(r).toEqual({ ok: true, mode: 'live', tradeDate: '2026-06-15' });
    expect(fetchMock).toHaveBeenCalledWith('/api/meta/status', {
      headers: { 'Content-Type': 'application/json' },
    });
  });

  it('业务失败(200 + ok:false)原样返回,不抛错', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: false, reason: '现金不足' }));
    expect(await api.placeOrder({ symbol: 'sz000001' })).toEqual({ ok: false, reason: '现金不足' });
  });

  it('HTTP 非 2xx 抛错并带状态码', async () => {
    fetchMock.mockResolvedValue(new Response('boom', { status: 500 }));
    await expect(api.getAccount()).rejects.toThrow('请求失败(500)');
    fetchMock.mockResolvedValue(new Response('', { status: 401 }));
    await expect(api.getAccount()).rejects.toThrow('请求失败(401)');
  });

  it('网络异常向上抛出', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(api.getAccount()).rejects.toThrow('Failed to fetch');
  });
});

describe('各接口地址/方法/请求体', () => {
  it('行情类:quotes 逗号拼接、search 编码、kline 带参数', async () => {
    fetchMock.mockImplementation(async () => jsonResponse({ ok: true }));
    await api.getIndices();
    expect(fetchMock.mock.calls.at(-1)[0]).toBe('/api/market/indices');

    await api.getQuotes(['sz000001', 'sh600519']);
    expect(fetchMock.mock.calls.at(-1)[0]).toBe('/api/market/quotes?symbols=sz000001,sh600519');

    await api.getKline('sz000001', 'day');
    expect(fetchMock.mock.calls.at(-1)[0]).toBe('/api/market/kline?symbol=sz000001&klt=day&limit=120');
    await api.getKline('sz000001', 'week', 60);
    expect(fetchMock.mock.calls.at(-1)[0]).toBe('/api/market/kline?symbol=sz000001&klt=week&limit=60');

    await api.search('茅台 银行');
    expect(fetchMock.mock.calls.at(-1)[0]).toBe('/api/market/search?q=%E8%8C%85%E5%8F%B0%20%E9%93%B6%E8%A1%8C');
  });

  it('自选类:增/删/查', async () => {
    fetchMock.mockImplementation(async () => jsonResponse({ ok: true }));
    await api.getWatchlist();
    expect(fetchMock.mock.calls.at(-1)[0]).toBe('/api/watchlist');

    await api.addWatch('sh600036');
    let [url, init] = fetchMock.mock.calls.at(-1);
    expect(url).toBe('/api/watchlist');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ symbol: 'sh600036' });

    await api.removeWatch('sh600036');
    [url, init] = fetchMock.mock.calls.at(-1);
    expect(url).toBe('/api/watchlist/sh600036');
    expect(init.method).toBe('DELETE');
  });

  it('交易类:下单/流水/复盘/重置', async () => {
    fetchMock.mockImplementation(async () => jsonResponse({ ok: true }));
    await api.placeOrder({ symbol: 'sz000001', side: 'buy', price: 10, qty: 100 });
    let [url, init] = fetchMock.mock.calls.at(-1);
    expect(url).toBe('/api/orders');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ symbol: 'sz000001', side: 'buy', price: 10, qty: 100 });

    await api.getTrades();
    expect(fetchMock.mock.calls.at(-1)[0]).toBe('/api/trades?limit=100');
    await api.getTrades(5);
    expect(fetchMock.mock.calls.at(-1)[0]).toBe('/api/trades?limit=5');

    await api.getReview();
    expect(fetchMock.mock.calls.at(-1)[0]).toBe('/api/review/summary');

    await api.resetAccount();
    [url, init] = fetchMock.mock.calls.at(-1);
    expect(url).toBe('/api/account/reset');
    expect(init.method).toBe('POST');
    expect(init.body).toBe('{}');
  });

  it('内容类:术语/课程列表/课程详情', async () => {
    fetchMock.mockImplementation(async () => jsonResponse({ ok: true }));
    await api.getTerms();
    expect(fetchMock.mock.calls.at(-1)[0]).toBe('/api/content/terms');
    await api.getLessons();
    expect(fetchMock.mock.calls.at(-1)[0]).toBe('/api/content/lessons');
    await api.getLesson('01-what-is-stock');
    expect(fetchMock.mock.calls.at(-1)[0]).toBe('/api/content/lessons/01-what-is-stock');
  });

  it('AI 配置类:status/save/verify/clear/chat 清空', async () => {
    fetchMock.mockImplementation(async () => jsonResponse({ ok: true }));
    await api.aiStatus();
    expect(fetchMock.mock.calls.at(-1)[0]).toBe('/api/ai/status');

    await api.aiSaveConfig({ provider: 'deepseek', apiKey: 'sk-x', model: 'deepseek-chat' });
    let [url, init] = fetchMock.mock.calls.at(-1);
    expect(url).toBe('/api/ai/config');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ provider: 'deepseek', apiKey: 'sk-x', model: 'deepseek-chat' });

    await api.aiVerifyConfig({ model: 'deepseek-chat' });
    [url, init] = fetchMock.mock.calls.at(-1);
    expect(url).toBe('/api/ai/config/verify');
    expect(init.method).toBe('POST');

    await api.aiClearConfig();
    [url, init] = fetchMock.mock.calls.at(-1);
    expect(url).toBe('/api/ai/config');
    expect(init.method).toBe('DELETE');

    await api.aiChat('你好');
    [url, init] = fetchMock.mock.calls.at(-1);
    expect(url).toBe('/api/ai/chat');
    expect(JSON.parse(init.body)).toEqual({ message: '你好' });

    await api.aiClear();
    [url, init] = fetchMock.mock.calls.at(-1);
    expect(url).toBe('/api/ai/chat');
    expect(init.method).toBe('DELETE');
  });
});

describe('aiChatStream(SSE 流式对话)', () => {
  it('请求体带 stream:true,逐事件回调(含被网络分片切开的行)', async () => {
    fetchMock.mockResolvedValue(sseResponse([
      'data: {"type":"reasoning","text":"先查',
      '账户"}\n\ndata: {"type":"answer_delta","text":"你好"}\n\n',
      ': 心跳注释行\n',
      'data: {"type":"answer","reply":{"intent":"qa"}}\n\n',
    ]));
    const events = [];
    await api.aiChatStream('平安银行能卖吗', (ev) => events.push(ev));

    expect(events).toEqual([
      { type: 'reasoning', text: '先查账户' },
      { type: 'answer_delta', text: '你好' },
      { type: 'answer', reply: { intent: 'qa' } },
    ]);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/ai/chat');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ message: '平安银行能卖吗', stream: true });
  });

  it('单个坏事件(非法 JSON)被跳过,不中断后续事件', async () => {
    fetchMock.mockResolvedValue(sseResponse([
      'data: {坏JSON}\n',
      'data: {"type":"answer_delta","text":"正常"}\n',
    ]));
    const events = [];
    await api.aiChatStream('hi', (ev) => events.push(ev));
    expect(events).toEqual([{ type: 'answer_delta', text: '正常' }]);
  });

  it('无事件流也能正常结束', async () => {
    fetchMock.mockResolvedValue(sseResponse([]));
    const onEvent = vi.fn();
    await expect(api.aiChatStream('hi', onEvent)).resolves.toBeUndefined();
    expect(onEvent).not.toHaveBeenCalled();
  });

  it('HTTP 非 2xx 抛错', async () => {
    fetchMock.mockResolvedValue(new Response('err', { status: 500 }));
    await expect(api.aiChatStream('hi', () => {})).rejects.toThrow('请求失败(500)');
  });

  it('响应没有可读流时抛错', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
    await expect(api.aiChatStream('hi', () => {})).rejects.toThrow('请求失败(200)');
  });
});
