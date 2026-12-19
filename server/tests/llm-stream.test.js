// chatCompletionStream 流式请求单测(stub 全局 fetch,不发真实网络)
// 覆盖:请求 URL/头/体、reasoning_effort 仅智谱透传、tools 透传、SSE 增量回调与消息拼装、
//      401 不重试、429 退避重试、网络错误重试 3 次后抛出
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { chatCompletionStream } from '../src/ai/llm.js';

const encoder = new TextEncoder();
const line = (obj) => `data: ${JSON.stringify(obj)}\n`;

function sseResponse(chunks, status = 200) {
  const stream = new ReadableStream({
    start(controller) {
      for (const c of chunks) controller.enqueue(encoder.encode(c));
      controller.close();
    },
  });
  return new Response(stream, { status, headers: { 'Content-Type': 'text/event-stream' } });
}

const CFG = { baseUrl: 'http://mock/v1', apiKey: 'test-key', model: 'mock-model', provider: 'deepseek', reasoningEffort: 'low' };

let fetchMock;
beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('chatCompletionStream', () => {
  it('流式成功:reasoning/content/tool_calls 拼装完整,增量回调实时触发', async () => {
    fetchMock.mockResolvedValue(sseResponse([
      line({ choices: [{ delta: { reasoning_content: '先查' } }] }),
      line({ choices: [{ delta: { reasoning_content: '账户' } }] }),
      line({ choices: [{ delta: { content: '你好' } }] }),
      line({ choices: [{ delta: { content: '!' } }] }),
      line({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name: 'get_account', arguments: '{}' } }] } }] }),
      line({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }),
      'data: [DONE]\n',
    ]));
    const onDelta = vi.fn();
    const tools = [{ type: 'function', function: { name: 'get_account' } }];

    const msg = await chatCompletionStream(CFG, [{ role: 'user', content: 'hi' }], tools, onDelta);

    expect(msg.content).toBe('你好!');
    expect(msg.tool_calls).toEqual([
      { id: 'call_1', type: 'function', function: { name: 'get_account', arguments: '{}' } },
    ]);
    expect(onDelta).toHaveBeenCalledWith({ reasoning: '先查' });
    expect(onDelta).toHaveBeenCalledWith({ reasoning: '账户' });
    expect(onDelta).toHaveBeenCalledWith({ content: '你好' });
    expect(onDelta).toHaveBeenCalledWith({ content: '!' });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://mock/v1/chat/completions');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ 'Content-Type': 'application/json', Authorization: 'Bearer test-key' });
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({
      model: 'mock-model',
      stream: true,
      temperature: 0.3,
      messages: [{ role: 'user', content: 'hi' }],
      tools,
      tool_choice: 'auto',
    });
    // reasoning_effort 仅智谱透传:非 zhipu 提供商即使配置了也不发
    expect(body).not.toHaveProperty('reasoning_effort');
  });

  it('zhipu 提供商透传 reasoning_effort;无工具时不发 tools 字段', async () => {
    fetchMock.mockResolvedValue(sseResponse(['data: [DONE]\n']));
    const cfg = { ...CFG, provider: 'zhipu' };
    const msg = await chatCompletionStream(cfg, [{ role: 'user', content: 'hi' }]);
    expect(msg).toEqual({ content: '' });

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.reasoning_effort).toBe('low');
    expect(body).not.toHaveProperty('tools');
    expect(body).not.toHaveProperty('tool_choice');
  });

  it('HTTP 401 鉴权失败 → 直接抛错,不重试', async () => {
    fetchMock.mockResolvedValue(new Response('invalid key', { status: 401 }));
    await expect(chatCompletionStream(CFG, [])).rejects.toMatchObject({
      message: expect.stringContaining('LLM HTTP 401'),
      status: 401,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('HTTP 429 限流 → 退避 5 秒后重试成功(回包前重试不会重复吐字)', async () => {
    vi.useFakeTimers();
    fetchMock
      .mockResolvedValueOnce(new Response('rate limited', { status: 429 }))
      .mockResolvedValueOnce(sseResponse([
        line({ choices: [{ delta: { content: '重试成功' } }] }),
        'data: [DONE]\n',
      ]));

    const p = chatCompletionStream(CFG, []);
    await vi.advanceTimersByTimeAsync(0); // 让首个 429 响应处理完并挂上退避定时器
    await vi.advanceTimersByTimeAsync(5000);
    const msg = await p;

    expect(msg.content).toBe('重试成功');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('网络错误 → 退避重试 3 次后抛出最后一次错误', async () => {
    vi.useFakeTimers();
    fetchMock.mockRejectedValue(new Error('network down'));

    const p = chatCompletionStream(CFG, []);
    const assertion = expect(p).rejects.toThrow('network down');
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(5000);
    await vi.advanceTimersByTimeAsync(15000);
    await assertion;
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
