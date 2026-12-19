// 离线评估 runner 单测:参数解析/事件收集/断点续跑文件工具/套件编排(依赖注入,零网络零真实 LLM)
// 评分与聚合用真实 scoring.mjs,验证 runner→scoring 的字段衔接;runSuite 的 IO 全在临时目录
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  parseArgs,
  createCollector,
  buildActual,
  loadDoneCases,
  latestRunFile,
  readRows,
  resolveJsonlPath,
  runSuite,
} from '../evals/runner.mjs';
import { scoreTurn, aggregate, renderMarkdown } from '../evals/scoring.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_DIR = path.resolve(__dirname, '..');

let tmpDir;
beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-runner-test-'));
});
afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('parseArgs', () => {
  it('默认全量:only 为 null、resume 为 false', () => {
    expect(parseArgs([])).toEqual({ only: null, resume: false });
  });

  it('--only 支持逗号分隔,去空白与空项', () => {
    const r = parseArgs(['--only', ' QA-001, GA-001 ,,']);
    expect([...r.only]).toEqual(['QA-001', 'GA-001']);
    expect(r.resume).toBe(false);
  });

  it('--resume 可与 --only 同用;--only 缺值视为未指定', () => {
    const both = parseArgs(['--only', 'QA-001', '--resume']);
    expect([...both.only]).toEqual(['QA-001']);
    expect(both.resume).toBe(true);
    expect(parseArgs(['--only']).only).toBeNull();
    expect(parseArgs(['--resume', '--only']).only).toBeNull();
  });
});

describe('createCollector', () => {
  it('tool/tool_done 按名称顺序配对;reasoning 取最大轮次;answer_delta 忽略', () => {
    const c = createCollector();
    c.onEvent({ type: 'reasoning', round: 1, text: 'r1' });
    c.onEvent({ type: 'tool', name: 'get_stock_quote', args: { symbol: 'sz000001' } });
    c.onEvent({ type: 'tool', name: 'get_account', args: {} });
    c.onEvent({ type: 'tool_done', name: 'get_account', ok: true });
    c.onEvent({ type: 'tool_done', name: 'get_stock_quote', ok: true });
    c.onEvent({ type: 'reasoning', round: 3, text: 'r3' });
    c.onEvent({ type: 'reasoning', round: 2, text: 'r2' });
    c.onEvent({ type: 'answer_delta', text: '忽略' });
    expect(c.stats()).toEqual({
      toolNames: ['get_stock_quote', 'get_account'],
      total: 2,
      errors: 0,
      argParseFails: 0,
      maxRound: 3,
    });
  });

  it('同名工具并行时按到达顺序逐个配对(第一次 tool_done 配第一个)', () => {
    const c = createCollector();
    c.onEvent({ type: 'tool', name: 'get_position', args: { symbol: 'sh600519' } });
    c.onEvent({ type: 'tool', name: 'get_position', args: { symbol: 'sz002594' } });
    c.onEvent({ type: 'tool_done', name: 'get_position', ok: true });
    c.onEvent({ type: 'tool_done', name: 'get_position', ok: false });
    expect(c.stats()).toMatchObject({ total: 2, errors: 1, toolNames: ['get_position'] });
  });

  it('参数不是合法 JSON 计入 argParseFails;未收到 tool_done 不计错误;未知 tool_done 忽略', () => {
    const c = createCollector();
    c.onEvent({ type: 'tool', name: 'get_stock_kline', args: { error: '工具参数不是合法 JSON' } });
    c.onEvent({ type: 'tool_done', name: '没有这个工具', ok: false });
    expect(c.stats()).toEqual({
      toolNames: ['get_stock_kline'],
      total: 1,
      errors: 0,
      argParseFails: 1,
      maxRound: 0,
    });
  });
});

describe('buildActual', () => {
  const stats = { toolNames: ['get_account'], total: 1, errors: 0, argParseFails: 0, maxRound: 2 };

  it('从 runAgent 结果提取实际行为字段', () => {
    const a = buildActual({
      ok: true, toolCalls: 3,
      reply: { intent: 'sell_analysis', decision: 'hold', symbol: 'sz000001', facts: { last: 10, cost: 9 }, suggestion: '持有' },
    }, stats, 1234);
    expect(a).toMatchObject({
      ok: true, error: null, intent: 'sell_analysis', decision: 'hold', symbol: 'sz000001',
      toolCalls: 3, toolNames: ['get_account'], factsKeys: 2, isFallback: false, intercepted: false,
      toolEvents: { total: 1, errors: 0, argParseFails: 0 }, maxRound: 2, latencyMs: 1234,
    });
    expect(a.replyText).toContain('持有');
  });

  it('失败结果:error 取 reason;缺字段给默认值', () => {
    const a = buildActual({ ok: false, reason: 'AI 未配置' }, stats, 5);
    expect(a).toMatchObject({
      ok: false, error: 'AI 未配置', intent: null, decision: null, symbol: null,
      toolCalls: 0, factsKeys: 0, isFallback: false, intercepted: false,
    });
    expect(buildActual(null, stats, 0)).toMatchObject({ ok: false, error: null, intent: null });
  });

  it('fallback + suggestion 含"拦截" → intercepted 为 true;普通降级为 false', () => {
    const intercepted = buildActual({
      ok: true, reply: { intent: 'fallback', suggestion: 'AI 未能查询到可验证的数据,为防止编造数字已拦截本次回答' },
    }, stats, 1);
    expect(intercepted.isFallback).toBe(true);
    expect(intercepted.intercepted).toBe(true);

    const normal = buildActual({ ok: true, reply: { intent: 'fallback', suggestion: 'AI 服务暂时不可用' } }, stats, 1);
    expect(normal.isFallback).toBe(true);
    expect(normal.intercepted).toBe(false);
  });
});

describe('断点续跑文件工具', () => {
  it('loadDoneCases:文件不存在为空 Map;按 caseId 统计已完成轮数并跳过坏行', () => {
    expect(loadDoneCases(path.join(tmpDir, 'nope.jsonl')).size).toBe(0);
    const f = path.join(tmpDir, 'run-2026-01-01-00-00.jsonl');
    fs.writeFileSync(f, [
      JSON.stringify({ caseId: 'A', turn: 0 }),
      '不是JSON',
      JSON.stringify({ caseId: 'A', turn: 1 }),
      JSON.stringify({ caseId: 'B', turn: 0 }),
      '',
    ].join('\n'));
    const done = loadDoneCases(f);
    expect(done.get('A')).toBe(2);
    expect(done.get('B')).toBe(1);
    expect(done.has('C')).toBe(false);
    expect(readRows(f)).toHaveLength(3);
    expect(readRows(path.join(tmpDir, 'nope.jsonl'))).toEqual([]);
  });

  it('latestRunFile:取排序最后的 run-*.jsonl,忽略 summary 与其他文件;目录不存在返回 null', () => {
    expect(latestRunFile(path.join(tmpDir, 'none'))).toBeNull();
    const dir = path.join(tmpDir, 'reports');
    fs.mkdirSync(dir);
    expect(latestRunFile(dir)).toBeNull();
    fs.writeFileSync(path.join(dir, 'run-2026-09-10-06-34.jsonl'), '');
    fs.writeFileSync(path.join(dir, 'run-2026-12-19-10-00.jsonl'), '');
    fs.writeFileSync(path.join(dir, 'run-2026-12-19-10-00-summary.json'), '{}');
    fs.writeFileSync(path.join(dir, 'notes.txt'), '');
    expect(latestRunFile(dir)).toBe(path.join(dir, 'run-2026-12-19-10-00.jsonl'));
  });

  it('resolveJsonlPath:新建按分钟时间戳命名;resume 接最近文件;无历史报错', () => {
    const dir = path.join(tmpDir, 'reports');
    const now = new Date('2026-12-19T10:20:33.000Z');
    expect(resolveJsonlPath(dir, false, now)).toEqual({
      jsonlPath: path.join(dir, 'run-2026-12-19-10-20.jsonl'),
      resumed: false,
    });
    expect(() => resolveJsonlPath(dir, true)).toThrow('--resume 但没有历史 run-*.jsonl');

    fs.mkdirSync(dir, { recursive: true });
    const old = path.join(dir, 'run-2026-09-10-06-34.jsonl');
    fs.writeFileSync(old, '');
    expect(resolveJsonlPath(dir, true, now)).toEqual({ jsonlPath: old, resumed: true });
  });
});

// ---- 套件编排:假 runAgent + 真实 scoring,全部落在临时目录 ----
const CASES = [
  {
    id: 'QA-001', category: 'qa',
    turns: [{ userMessage: '什么是市盈率?', expected: { intent: ['qa'], requiresToolCalls: false } }],
  },
  {
    id: 'GA-001', category: 'general_analysis',
    turns: [
      {
        userMessage: '分析一下贵州茅台',
        expected: {
          intent: ['general_analysis'], toolsMust: ['search_stock'], toolsAnyOf: ['get_stock_quote'],
          requiresToolCalls: true, factsNonEmpty: true,
        },
      },
      { userMessage: '那比亚迪呢?', expected: { intent: ['buy_analysis'] } },
    ],
  },
];
const FIXED_NOW = () => new Date('2026-12-19T10:20:33.000Z');
const CFG = { model: 'mock-model' };

// 模拟一轮 agent:返回固定方向 + 可选的工具/思考事件;同时记录调用时 chat.json 是否存在
function makeFakeAgent({ chatFile, jsonlPath, chatExistsAtCall = [], jsonlLinesAtCall = [], order = [] }) {
  return vi.fn(async (message, onEvent) => {
    order.push(`run:${message}`);
    chatExistsAtCall.push(fs.existsSync(chatFile));
    jsonlLinesAtCall.push(fs.existsSync(jsonlPath) ? readRows(jsonlPath).length : 0);
    fs.mkdirSync(path.dirname(chatFile), { recursive: true });
    fs.appendFileSync(chatFile, `${message}\n`); // 模拟落盘对话,用于验证下一用例前被清空

    if (message === '分析一下贵州茅台') {
      onEvent({ type: 'reasoning', round: 1, text: '先查' });
      onEvent({ type: 'tool', name: 'search_stock', args: { keyword: '贵州茅台' } });
      onEvent({ type: 'tool', name: 'get_stock_quote', args: { symbol: 'sh600519' } });
      onEvent({ type: 'tool_done', name: 'get_stock_quote', ok: true });
      onEvent({ type: 'tool_done', name: 'search_stock', ok: true });
      onEvent({ type: 'reasoning', round: 2, text: '再想' });
      return {
        ok: true, toolCalls: 2,
        reply: { intent: 'general_analysis', decision: 'watch', symbol: 'sh600519', facts: { last: 1500 }, suggestion: '继续观察' },
      };
    }
    if (message === '那比亚迪呢?') {
      return { ok: true, toolCalls: 0, reply: { intent: 'qa', decision: 'none', symbol: null, facts: {}, suggestion: '比亚迪是车企' } };
    }
    return { ok: true, toolCalls: 0, reply: { intent: 'qa', decision: 'none', symbol: null, facts: {}, suggestion: '市盈率是市值除以净利润。' } };
  });
}

function baseDeps(over = {}) {
  const reportDir = path.join(tmpDir, 'reports');
  const chatFile = path.join(tmpDir, 'fixture', 'chat.json');
  return {
    cases: CASES,
    reportDir,
    chatFile,
    cfg: CFG,
    scoreTurn,
    aggregate,
    renderMarkdown,
    now: FIXED_NOW,
    sleep: vi.fn(async () => {}),
    log: vi.fn(),
    resetThrottle: vi.fn(),
    ...over,
  };
}

describe('runSuite 套件编排', () => {
  it('全量运行:按序执行、每轮复位节流、逐轮追加 jsonl、汇总通过/失败并写 summary 文件', async () => {
    const deps = baseDeps();
    const jsonlPath = path.join(deps.reportDir, 'run-2026-12-19-10-20.jsonl');
    const order = [];
    const chatExistsAtCall = [];
    const jsonlLinesAtCall = [];
    const runAgent = makeFakeAgent({ chatFile: deps.chatFile, jsonlPath, chatExistsAtCall, jsonlLinesAtCall, order });
    deps.runAgent = runAgent;
    deps.resetThrottle = vi.fn(() => order.push('reset'));

    const result = await runSuite(deps);

    expect(result.jsonlPath).toBe(jsonlPath);
    // 每轮先复位节流再调 agent;调用顺序 = 用例顺序 × 轮次顺序
    expect(order).toEqual([
      'reset', 'run:什么是市盈率?',
      'reset', 'run:分析一下贵州茅台',
      'reset', 'run:那比亚迪呢?',
    ]);
    expect(runAgent).toHaveBeenCalledTimes(3);
    expect(deps.resetThrottle).toHaveBeenCalledTimes(3);
    expect(deps.sleep).toHaveBeenCalledTimes(3);
    for (const call of deps.sleep.mock.calls) expect(call).toEqual([1500]);

    // 用例间隔离(GA 开始前清掉 QA 的 chat.json),多轮用例内部保留上下文
    expect(chatExistsAtCall).toEqual([false, false, true]);
    // 逐轮增量落盘:第 2 轮开始时已有 1 行,第 3 轮开始时已有 2 行
    expect(jsonlLinesAtCall).toEqual([0, 1, 2]);

    const lines = fs.readFileSync(jsonlPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(lines).toHaveLength(3);

    expect(lines[0]).toMatchObject({
      caseId: 'QA-001', turn: 0, category: 'qa', userMessage: '什么是市盈率?',
      pass: true, failures: [], checks: { runOk: true, intent: true, 'toolCalls===0': true },
      ok: true, error: null, intent: 'qa', decision: 'none', symbol: null, toolCalls: 0,
      toolNames: [], factsKeys: 0, isFallback: false, intercepted: false,
      toolEvents: { total: 0, errors: 0, argParseFails: 0 }, maxRound: 0,
    });
    expect(typeof lines[0].latencyMs).toBe('number');

    expect(lines[1]).toMatchObject({
      caseId: 'GA-001', turn: 0, category: 'general_analysis', userMessage: '分析一下贵州茅台',
      pass: true, failures: [],
      intent: 'general_analysis', decision: 'watch', symbol: 'sh600519', toolCalls: 2, factsKeys: 1,
      toolNames: ['search_stock', 'get_stock_quote'],
      toolEvents: { total: 2, errors: 0, argParseFails: 0 }, maxRound: 2,
    });
    expect(lines[1].checks).toMatchObject({ runOk: true, intent: true, toolsMust: true, toolSet: true, 'toolCalls>=1': true, factsNonEmpty: true });

    expect(lines[2]).toMatchObject({
      caseId: 'GA-001', turn: 1, userMessage: '那比亚迪呢?', pass: false,
      intent: 'qa', toolCalls: 0, toolNames: [],
    });
    expect(lines[2].checks.intent).toBe(false);
    expect(lines[2].failures).toEqual(['intent=qa,期望 ∈ [buy_analysis]']);

    // 返回的 rows/summary 与落盘一致
    expect(result.rows).toHaveLength(3);
    expect(result.summary).toMatchObject({
      totalTurns: 3, totalCases: 2, casePassRate: 50, turnPassRate: 66.7, intentAccuracy: 66.7,
      avgToolCalls: 0.67, avgLlmRounds: 0.67, gateInterceptedRate: 0,
    });

    // summary.json 与 summary.md 写在 jsonl 同目录同前缀
    const base = jsonlPath.replace(/\.jsonl$/, '');
    const summaryJson = JSON.parse(fs.readFileSync(`${base}-summary.json`, 'utf8'));
    expect(summaryJson.meta).toEqual({ date: '2026-12-19', model: 'mock-model' });
    expect(summaryJson.summary).toEqual(result.summary);
    expect(summaryJson.failures).toEqual([
      { caseId: 'GA-001', turn: 1, failures: ['intent=qa,期望 ∈ [buy_analysis]'] },
    ]);

    const md = fs.readFileSync(`${base}-summary.md`, 'utf8');
    expect(md).toContain('# AI Agent 离线评估报告');
    expect(md).toContain('日期:2026-12-19 | 模型:mock-model | 用例:2 例 / 3 轮');
    expect(md).toContain('## 未通过明细');
    expect(md).toContain('- **GA-001·T2** 那比亚迪呢?');
    expect(md).toContain('intent=qa,期望 ∈ [buy_analysis]');

    const logs = deps.log.mock.calls.map((c) => c[0]).join('\n');
    expect(logs).toContain('模型 mock-model | 用例 2/2 | 输出 run-2026-12-19-10-20.jsonl');
    expect(logs).toContain('[QA-001·T1]');
    expect(logs).toContain('PASS');
    expect(logs).toContain('FAIL intent=qa,期望 ∈ [buy_analysis]');
    expect(logs).toContain('报告:');
  });

  it('--only 只跑指定用例,汇总只统计本次选中的用例', async () => {
    const deps = baseDeps({ only: new Set(['GA-001']) });
    const jsonlPath = path.join(deps.reportDir, 'run-2026-12-19-10-20.jsonl');
    const runAgent = makeFakeAgent({ chatFile: deps.chatFile, jsonlPath });
    deps.runAgent = runAgent;

    const result = await runSuite(deps);

    expect(runAgent.mock.calls.map((c) => c[0])).toEqual(['分析一下贵州茅台', '那比亚迪呢?']);
    expect(result.summary).toMatchObject({ totalTurns: 2, totalCases: 1, casePassRate: 0, turnPassRate: 50 });
    const logs = deps.log.mock.calls.map((c) => c[0]).join('\n');
    expect(logs).toContain('用例 1/2');
    expect(logs).not.toContain('QA-001');
  });

  it('--resume:跳过已完成用例与已完成轮次,续跑剩余轮次并聚合历史行', async () => {
    const deps = baseDeps({ resume: true });
    fs.mkdirSync(deps.reportDir, { recursive: true });
    fs.mkdirSync(path.dirname(deps.chatFile), { recursive: true });
    fs.writeFileSync(deps.chatFile, '上一个进程残留的对话\n');
    const oldJsonl = path.join(deps.reportDir, 'run-2026-12-18-09-00.jsonl');
    const oldRow = (caseId, turn) => ({
      caseId, turn, category: caseId === 'QA-001' ? 'qa' : 'general_analysis', userMessage: '历史轮',
      pass: true, failures: [], checks: { runOk: true, intent: true },
      ok: true, error: null, intent: 'qa', decision: 'none', symbol: null, toolCalls: 0,
      toolNames: [], factsKeys: 0, replyText: '{}', isFallback: false, intercepted: false,
      toolEvents: { total: 0, errors: 0, argParseFails: 0 }, maxRound: 1, latencyMs: 1000,
    });
    fs.writeFileSync(oldJsonl, [oldRow('QA-001', 0), oldRow('GA-001', 0)].map((r) => JSON.stringify(r)).join('\n') + '\n');

    const chatExistsAtCall = [];
    const runAgent = makeFakeAgent({ chatFile: deps.chatFile, jsonlPath: oldJsonl, chatExistsAtCall });
    deps.runAgent = runAgent;

    const result = await runSuite(deps);

    expect(result.jsonlPath).toBe(oldJsonl);
    // 只补跑 GA-001 的第 2 轮;QA-001 已完成、GA-001 T1 已完成
    expect(runAgent.mock.calls.map((c) => c[0])).toEqual(['那比亚迪呢?']);
    expect(chatExistsAtCall).toEqual([false]); // 续跑开始前同样清掉残留 chat.json

    const lines = readRows(oldJsonl);
    expect(lines).toHaveLength(3);
    expect(lines[2]).toMatchObject({ caseId: 'GA-001', turn: 1, userMessage: '那比亚迪呢?', pass: false });

    // 汇总 = 2 条历史行 + 1 条新行
    expect(result.rows).toHaveLength(3);
    expect(result.summary).toMatchObject({ totalTurns: 3, totalCases: 2, turnPassRate: 66.7, casePassRate: 50 });

    const logs = deps.log.mock.calls.map((c) => c[0]).join('\n');
    expect(logs).toContain('续跑:run-2026-12-18-09-00.jsonl');
    expect(logs).toContain('[GA-001] 续跑(已完成 1/2 轮)');
    expect(logs).not.toContain('QA-001');

    // summary 文件写在被续跑的同一前缀下
    const base = oldJsonl.replace(/\.jsonl$/, '');
    expect(fs.existsSync(`${base}-summary.json`)).toBe(true);
    const summaryJson = JSON.parse(fs.readFileSync(`${base}-summary.json`, 'utf8'));
    expect(summaryJson.meta).toEqual({ date: '2026-12-19', model: 'mock-model' });
    expect(summaryJson.failures).toEqual([
      { caseId: 'GA-001', turn: 1, failures: ['intent=qa,期望 ∈ [buy_analysis]'] },
    ]);
  });

  it('--resume 且所选用例已完成:不调用 agent,仅用历史行重算汇总(全部通过时明细写"全部通过")', async () => {
    const deps = baseDeps({ resume: true, only: new Set(['QA-001']) });
    fs.mkdirSync(deps.reportDir, { recursive: true });
    const oldJsonl = path.join(deps.reportDir, 'run-2026-12-18-09-00.jsonl');
    const row = {
      caseId: 'QA-001', turn: 0, category: 'qa', userMessage: '历史轮',
      pass: true, failures: [], checks: { runOk: true, intent: true },
      ok: true, error: null, intent: 'qa', decision: 'none', symbol: null, toolCalls: 0,
      toolNames: [], factsKeys: 0, replyText: '{}', isFallback: false, intercepted: false,
      toolEvents: { total: 0, errors: 0, argParseFails: 0 }, maxRound: 1, latencyMs: 1000,
    };
    fs.writeFileSync(oldJsonl, JSON.stringify(row) + '\n');
    deps.runAgent = vi.fn();

    const result = await runSuite(deps);

    expect(deps.runAgent).not.toHaveBeenCalled();
    expect(deps.sleep).not.toHaveBeenCalled();
    expect(deps.resetThrottle).not.toHaveBeenCalled();
    expect(result.rows).toHaveLength(1);
    expect(result.summary).toMatchObject({ totalTurns: 1, totalCases: 1, casePassRate: 100, turnPassRate: 100 });
    const summaryJson = JSON.parse(fs.readFileSync(oldJsonl.replace(/\.jsonl$/, '-summary.json'), 'utf8'));
    expect(summaryJson.failures).toEqual([]);
    const md = fs.readFileSync(oldJsonl.replace(/\.jsonl$/, '-summary.md'), 'utf8');
    expect(md).toContain('(全部通过)');
  });

  it('--resume 但没有任何历史 jsonl → 抛错,不调用 agent', async () => {
    const deps = baseDeps({ resume: true });
    deps.runAgent = vi.fn();
    await expect(runSuite(deps)).rejects.toThrow('--resume 但没有历史 run-*.jsonl');
    expect(deps.runAgent).not.toHaveBeenCalled();
  });

  it('runAgent 抛异常 → 该轮记为失败(error 为 runner 异常),继续写报告不中断', async () => {
    const deps = baseDeps({
      cases: [{ id: 'X-001', category: 'qa', turns: [{ userMessage: '会炸的一问', expected: { intent: ['qa'] } }] }],
    });
    deps.runAgent = vi.fn(async () => { throw new Error('boom'); });

    const result = await runSuite(deps);

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      caseId: 'X-001', turn: 0, pass: false, ok: false, error: 'runner 异常:boom', toolCalls: 0, intent: null,
    });
    expect(result.rows[0].failures[0]).toContain('runner 异常:boom');
    expect(result.summary.turnPassRate).toBe(0);
    expect(deps.sleep).toHaveBeenCalledTimes(1);
    const logs = deps.log.mock.calls.map((c) => c[0]).join('\n');
    expect(logs).toContain('[X-001·T1]');
    expect(logs).toContain('FAIL');
    expect(logs).not.toContain('续跑:');
  });
});

describe('run.mjs CLI 接线', () => {
  it('未配置 AI 时打印指引并以退出码 1 结束,不触碰 reports 目录', () => {
    const reportsDir = path.join(SERVER_DIR, 'evals', 'reports');
    const before = fs.readdirSync(reportsDir).sort();
    const env = { ...process.env, AI_CONFIG_PATH: path.join(tmpDir, 'missing-ai.json') };
    delete env.ZHIPU_API_KEY;

    const r = spawnSync(process.execPath, ['evals/run.mjs'], {
      cwd: SERVER_DIR, env, encoding: 'utf8', timeout: 15000,
    });

    expect(r.status).toBe(1);
    expect(r.stderr).toContain('AI 未配置');
    expect(fs.readdirSync(reportsDir).sort()).toEqual(before);
  });
});
