// agent.js + context.js 真实多轮历史集成(只 mock LLM 与工具执行,历史落盘走临时 DATA_DIR 真实 chat.json)
// 覆盖:问答落盘/下一轮带上历史、工具过程不落盘、LLM 抛错不落盘、用户消息落盘截断 500 字
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const mocks = vi.hoisted(() => ({
  chatCompletionStream: vi.fn(),
  executeTool: vi.fn(),
}));

vi.mock('../src/ai/llm.js', () => ({
  loadAiConfig: () => ({ apiKey: 'test-key', baseUrl: 'http://mock', model: 'mock', reasoningEffort: null }),
  chatCompletion: vi.fn(),
  chatCompletionStream: mocks.chatCompletionStream,
}));
vi.mock('../src/ai/tools.js', () => ({
  TOOL_SCHEMAS: [],
  executeTool: mocks.executeTool,
}));

// DATA_DIR 必须在 import agent/context 之前指向临时目录(绝不碰真实 data/)
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stock-agent-history-'));
const dataDir = path.join(root, 'data');
const CHAT_FILE = path.join(dataDir, 'chat.json');
process.env.DATA_DIR = dataDir;

const { runAgent, __resetThrottleForTest } = await import('../src/ai/agent.js');

const QA_JSON = JSON.stringify({
  intent: 'qa', symbol: null, decision: 'none', stanceText: '概念说明', confidence: 'low',
  facts: {}, analysis: { trend: null, technical: '' }, reasons: [], risks: [], coachQuestions: [],
  suggestion: '市盈率是市值除以净利润。',
});
const DATA_JSON = JSON.stringify({
  intent: 'sell_analysis', symbol: 'sz000001', decision: 'hold', stanceText: '偏向持有', confidence: 'medium',
  facts: { last: 10 }, analysis: { trend: 'neutral', technical: '' }, reasons: ['现价接近成本'], risks: [],
  coachQuestions: [], suggestion: '继续持有观察。',
});
const toolMsg = (name, args, id) => ({
  content: '', tool_calls: [{ id, function: { name, arguments: JSON.stringify(args) } }],
});
const readChat = () => JSON.parse(fs.readFileSync(CHAT_FILE, 'utf8'));

beforeAll(() => {
  // 隔离自检:历史文件必须落在临时目录内
  expect(CHAT_FILE.startsWith(root)).toBe(true);
});

beforeEach(() => {
  vi.clearAllMocks();
  __resetThrottleForTest(); // 每用例重置 10 秒节流
  fs.rmSync(dataDir, { recursive: true, force: true });
});

afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('runAgent 多轮历史落盘(真实 context.js)', () => {
  it('第一轮问答落盘 user+assistant;第二轮请求消息带上历史(仅 role/content)', async () => {
    mocks.chatCompletionStream
      .mockResolvedValueOnce({ content: QA_JSON })
      .mockResolvedValueOnce({ content: QA_JSON });

    const r1 = await runAgent('什么是市盈率?');
    expect(r1.ok).toBe(true);
    const chat1 = readChat();
    expect(chat1.map(({ role, content }) => ({ role, content }))).toEqual([
      { role: 'user', content: '什么是市盈率?' },
      { role: 'assistant', content: '市盈率是市值除以净利润。' },
    ]);
    expect(Number.isNaN(Date.parse(chat1[0].ts))).toBe(false);

    __resetThrottleForTest();
    await runAgent('那市净率呢?');
    const secondMsgs = mocks.chatCompletionStream.mock.calls[1][1];
    expect(secondMsgs.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(secondMsgs[1]).toEqual({ role: 'user', content: '什么是市盈率?' });
    expect(secondMsgs[2]).toEqual({ role: 'assistant', content: '市盈率是市值除以净利润。' });
    expect(secondMsgs[3]).toEqual({ role: 'user', content: '那市净率呢?' });
    // 历史里的 ts 不透传给 LLM
    expect(secondMsgs[1]).not.toHaveProperty('ts');
    expect(readChat()).toHaveLength(4);
  });

  it('工具调用过程不落盘:chat.json 只保留最终问答,但当轮上下文含工具结果', async () => {
    mocks.chatCompletionStream
      .mockResolvedValueOnce(toolMsg('get_account', {}, 't1'))
      .mockResolvedValueOnce({ content: DATA_JSON });
    mocks.executeTool.mockResolvedValue({ cash: 100000 });

    const r = await runAgent('分析一下平安银行');
    expect(r.ok).toBe(true);
    expect(r.toolCalls).toBe(1);
    expect(mocks.executeTool).toHaveBeenCalledWith('get_account', {});

    const chat = readChat();
    expect(chat.map((m) => [m.role, m.content])).toEqual([
      ['user', '分析一下平安银行'],
      ['assistant', '继续持有观察。'],
    ]);
    const secondCall = mocks.chatCompletionStream.mock.calls[1][1];
    expect(secondCall.some((m) => m.role === 'assistant' && m.tool_calls?.length === 1)).toBe(true);
    expect(secondCall.some((m) => m.role === 'tool' && m.tool_call_id === 't1')).toBe(true);
  });

  it('LLM 抛错:不落盘历史(用户重问不污染上下文)', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.chatCompletionStream.mockRejectedValueOnce(new Error('network down'));
    const r = await runAgent('网络抖动的一问');
    errSpy.mockRestore();

    expect(r.ok).toBe(true);
    expect(r.reply.intent).toBe('fallback');
    expect(fs.existsSync(CHAT_FILE)).toBe(false);
  });

  it('超长用户消息落盘截断到 500 字;传给 LLM 的当前消息截断到 1000 字', async () => {
    mocks.chatCompletionStream.mockResolvedValueOnce({ content: QA_JSON });
    const longMsg = '问'.repeat(1200);
    await runAgent(longMsg);
    expect(readChat()[0].content).toHaveLength(500);
    const msgs = mocks.chatCompletionStream.mock.calls[0][1];
    expect(msgs.at(-1).content).toHaveLength(1000);
  });
});
