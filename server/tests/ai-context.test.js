// AI 多轮对话历史 context.js 真实实现单测(DATA_DIR 指向临时目录,不碰真实 data/)
// 覆盖:读写/默认返回结构/limit 截断/超 200 条剪到最近 100/损坏 JSON 容错/清空/临时文件不残留
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stock-context-'));
// DATA_DIR 指向尚不存在的嵌套目录:同时验证 appendMessage/clearHistory 会自动建目录
const dataDir = path.join(root, 'nested', 'data');
process.env.DATA_DIR = dataDir;
const CHAT_FILE = path.join(dataDir, 'chat.json');

const { loadHistory, appendMessage, clearHistory } = await import('../src/ai/context.js');

beforeAll(() => {
  expect(dataDir).not.toBe(path.join(process.cwd(), 'data'));
});

beforeEach(() => {
  fs.rmSync(dataDir, { recursive: true, force: true });
});

afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('loadHistory / appendMessage', () => {
  it('无文件时返回空数组', () => {
    expect(loadHistory()).toEqual([]);
    expect(loadHistory(Infinity)).toEqual([]);
  });

  it('追加消息自动建目录并落盘,带角色/内容/ISO 时间戳', () => {
    appendMessage('user', '平安银行现在能卖吗');
    expect(fs.existsSync(CHAT_FILE)).toBe(true);

    const all = loadHistory();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ role: 'user', content: '平安银行现在能卖吗' });
    expect(Number.isNaN(Date.parse(all[0].ts))).toBe(false);
    expect(fs.existsSync(`${CHAT_FILE}.tmp`)).toBe(false); // 原子写后临时文件不残留
  });

  it('多条消息保持先后顺序,limit 取最近 N 条', () => {
    for (let i = 0; i < 5; i++) appendMessage(i % 2 ? 'assistant' : 'user', `m${i}`);
    const all = loadHistory();
    expect(all.map((m) => m.content)).toEqual(['m0', 'm1', 'm2', 'm3', 'm4']);

    expect(loadHistory(2).map((m) => m.content)).toEqual(['m3', 'm4']);
    expect(loadHistory(99).map((m) => m.content)).toHaveLength(5);
  });

  it('默认只取最近 20 条传给 LLM', () => {
    for (let i = 0; i < 25; i++) appendMessage('user', `m${i}`);
    const recent = loadHistory();
    expect(recent).toHaveLength(20);
    expect(recent[0].content).toBe('m5');
    expect(recent[19].content).toBe('m24');
    expect(loadHistory(Infinity)).toHaveLength(25);
  });

  it('落盘超过 200 条时自动截断保留最近 100 条', () => {
    fs.mkdirSync(dataDir, { recursive: true });
    const seeded = Array.from({ length: 200 }, (_, i) => ({
      role: i % 2 ? 'assistant' : 'user', content: `m${i}`, ts: '2026-06-01T00:00:00.000Z',
    }));
    fs.writeFileSync(CHAT_FILE, JSON.stringify(seeded));

    appendMessage('user', 'm200');

    const all = JSON.parse(fs.readFileSync(CHAT_FILE, 'utf8'));
    expect(all).toHaveLength(100);
    expect(all[0].content).toBe('m101');
    expect(all[99].content).toBe('m200');
  });

  it('文件损坏(非法 JSON)时读返回空,追加后重写为合法单条数组', () => {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(CHAT_FILE, '{不是合法JSON');

    expect(loadHistory()).toEqual([]);
    appendMessage('assistant', '恢复后的回复');

    const all = JSON.parse(fs.readFileSync(CHAT_FILE, 'utf8'));
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ role: 'assistant', content: '恢复后的回复' });
  });

  it('文件内容不是数组时读返回空', () => {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(CHAT_FILE, JSON.stringify({ role: 'user', content: 'x' }));
    expect(loadHistory()).toEqual([]);
  });
});

describe('clearHistory', () => {
  it('清空历史文件为 [],目录不存在时也能建好', () => {
    appendMessage('user', '待清空');
    expect(loadHistory()).toHaveLength(1);

    clearHistory();
    expect(loadHistory()).toEqual([]);
    expect(JSON.parse(fs.readFileSync(CHAT_FILE, 'utf8'))).toEqual([]);
    expect(fs.existsSync(`${CHAT_FILE}.tmp`)).toBe(false);

    fs.rmSync(dataDir, { recursive: true, force: true });
    clearHistory();
    expect(fs.existsSync(CHAT_FILE)).toBe(true);
    expect(loadHistory()).toEqual([]);
  });
});
