// AI 页面配置单测 — save/clear/来源判定/Key 掩码/缓存失效/验证映射与节流
// 配置路径用 __setConfigPathForTest 指向临时目录,绝不读写真实的 ~/.stock-learning/ai.json
// 红线:任何断言不得包含真实 Key;掩码仅末 4 位
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  loadAiConfig,
  saveAiConfig,
  clearAiConfig,
  configSource,
  keyTail,
  verifyKey,
  MODEL_PRESETS,
  __setConfigPathForTest,
  __resetVerifyThrottleForTest,
} from '../src/ai/llm.js';

const ENV_KEYS = ['ZHIPU_API_KEY', 'AI_MODEL', 'AI_BASE_URL', 'AI_REASONING_EFFORT'];
const realFetch = globalThis.fetch;
let savedEnv;
let tmpDir;

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  for (const k of ENV_KEYS) delete process.env[k];
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-config-test-'));
  __setConfigPathForTest(path.join(tmpDir, 'ai.json'));
  __resetVerifyThrottleForTest();
});

afterEach(() => {
  globalThis.fetch = realFetch;
  fs.rmSync(tmpDir, { recursive: true, force: true });
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

describe('configSource 来源判定', () => {
  it('什么都没配置 → null', () => {
    expect(configSource()).toBe(null);
    expect(loadAiConfig()).toBe(null);
  });

  it('只有文件配置 → file', () => {
    expect(saveAiConfig({ apiKey: 'k1234567890' }).ok).toBe(true);
    expect(configSource()).toBe('file');
  });

  it('只有环境变量 → env', () => {
    process.env.ZHIPU_API_KEY = 'envkey123456';
    expect(configSource()).toBe('env');
  });

  it('环境变量与文件同时存在 → env 优先', () => {
    expect(saveAiConfig({ apiKey: 'filekey12345' }).ok).toBe(true);
    process.env.ZHIPU_API_KEY = 'envkey123456';
    expect(configSource()).toBe('env');
  });
});

describe('saveAiConfig 校验', () => {
  it('空 Key 拒绝', () => {
    expect(saveAiConfig({ apiKey: '' }).ok).toBe(false);
    expect(saveAiConfig({ apiKey: '   ' }).ok).toBe(false);
    expect(saveAiConfig({}).ok).toBe(false);
  });

  it('超长 Key(>200)拒绝', () => {
    expect(saveAiConfig({ apiKey: 'k'.repeat(201) }).ok).toBe(false);
  });

  it('白名单外模型拒绝;缺省默认 glm-5.3-flash', () => {
    expect(saveAiConfig({ apiKey: 'k1234567890', model: 'gpt-4o' }).ok).toBe(false);
    const r = saveAiConfig({ apiKey: 'k1234567890' });
    expect(r.ok).toBe(true);
    expect(r.model).toBe('glm-5.3-flash');
  });

  it('合法保存:写文件、loadAiConfig 立即可读且 source=file', () => {
    expect(saveAiConfig({ apiKey: ' k1234567890 ', model: 'glm-5.3' }).ok).toBe(true);
    const cfg = loadAiConfig();
    expect(cfg.apiKey).toBe('k1234567890'); // trim 生效
    expect(cfg.model).toBe('glm-5.3');
    expect(cfg.source).toBe('file');
  });

  it('保留文件里已有的 baseUrl / reasoningEffort 高级字段', () => {
    fs.writeFileSync(
      path.join(tmpDir, 'ai.json'),
      JSON.stringify({ apiKey: 'oldkey12345', baseUrl: 'https://proxy.example.com', reasoningEffort: 'low' }),
    );
    __setConfigPathForTest(path.join(tmpDir, 'ai.json')); // 外部预置的文件,复位缓存后读取
    expect(saveAiConfig({ apiKey: 'newkey12345', model: 'glm-5.3' }).ok).toBe(true);
    const cfg = loadAiConfig();
    expect(cfg.apiKey).toBe('newkey12345');
    expect(cfg.baseUrl).toBe('https://proxy.example.com');
    expect(cfg.reasoningEffort).toBe('low');
  });

  it('环境变量已配置时拒绝页面保存(env 优先)', () => {
    process.env.ZHIPU_API_KEY = 'envkey123456';
    const r = saveAiConfig({ apiKey: 'k1234567890' });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('环境变量');
  });
});

describe('缓存失效:保存/清除立即生效,无需重启', () => {
  it('先 load(种下缓存)→ 保存新 Key → 立即读到新 Key', () => {
    expect(loadAiConfig()).toBe(null); // 空状态进缓存
    expect(saveAiConfig({ apiKey: 'key-A-123456', model: 'glm-5.3' }).ok).toBe(true);
    expect(loadAiConfig().apiKey).toBe('key-A-123456');
    expect(saveAiConfig({ apiKey: 'key-B-654321' }).ok).toBe(true);
    expect(loadAiConfig().apiKey).toBe('key-B-654321'); // 旧缓存不能泄漏旧值
  });

  it('清除后 loadAiConfig 回到 null', () => {
    expect(saveAiConfig({ apiKey: 'key-A-123456' }).ok).toBe(true);
    clearAiConfig();
    expect(loadAiConfig()).toBe(null);
    expect(fs.existsSync(path.join(tmpDir, 'ai.json'))).toBe(false);
  });
});

describe('keyTail 掩码', () => {
  it('正常 Key 仅末 4 位可见', () => {
    expect(saveAiConfig({ apiKey: 'abcd1234555' }).ok).toBe(true);
    expect(keyTail()).toBe('****4555');
  });

  it('过短 Key 全掩码;未配置返回 null', () => {
    expect(saveAiConfig({ apiKey: 'ab' }).ok).toBe(true);
    expect(keyTail()).toBe('****');
    clearAiConfig();
    expect(keyTail()).toBe(null);
  });
});

describe('verifyKey 验证连接', () => {
  const okRes = () => new Response(JSON.stringify({ choices: [{ message: { content: '好' } }] }), { status: 200 });

  it('任何来源都没有 Key → 提示先输入', async () => {
    const r = await verifyKey({});
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('API Key');
  });

  it('节流:10 秒内第二次验证被拒', async () => {
    globalThis.fetch = async () => okRes();
    expect((await verifyKey({ apiKey: 'k1234567890' })).ok).toBe(true);
    const r = await verifyKey({ apiKey: 'k1234567890' });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('10 秒');
  });

  it('HTTP 200 → ok 并回显模型名', async () => {
    globalThis.fetch = async () => okRes();
    const r = await verifyKey({ apiKey: 'k1234567890', model: 'glm-5.3' });
    expect(r.ok).toBe(true);
    expect(r.model).toBe('glm-5.3');
  });

  it('HTTP 401 → Key 无效', async () => {
    globalThis.fetch = async () => new Response('{"error":"auth"}', { status: 401 });
    const r = await verifyKey({ apiKey: 'badkey123456' });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('Key 无效');
  });

  it('HTTP 429 → 限流提示', async () => {
    globalThis.fetch = async () => new Response('{"error":"rate"}', { status: 429 });
    const r = await verifyKey({ apiKey: 'k1234567890' });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('限流');
  });

  it('body 含 1113(余额不足)→ 充值提示', async () => {
    globalThis.fetch = async () =>
      new Response('{"error":{"code":"1113","message":"欠费不支付"}}', { status: 400 });
    const r = await verifyKey({ apiKey: 'k1234567890' });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('余额不足');
  });

  it('网络异常 → 网络提示;超时 → 超时提示', async () => {
    globalThis.fetch = async () => {
      throw new Error('ECONNREFUSED');
    };
    expect((await verifyKey({ apiKey: 'k1234567890' })).reason).toContain('网络异常');
    __resetVerifyThrottleForTest();
    globalThis.fetch = async () => {
      throw Object.assign(new Error('timeout'), { name: 'TimeoutError' });
    };
    expect((await verifyKey({ apiKey: 'k1234567890' })).reason).toContain('超时');
  });

  it('未传 Key 时回落到已保存配置;模型回落配置文件', async () => {
    expect(saveAiConfig({ apiKey: 'savedkey12345', model: 'glm-5.3' }).ok).toBe(true);
    let captured;
    globalThis.fetch = async (_url, options) => {
      captured = JSON.parse(options.body);
      return okRes();
    };
    const r = await verifyKey({});
    expect(r.ok).toBe(true);
    expect(captured.model).toBe('glm-5.3');
    expect(captured.messages[0].content.length).toBeGreaterThan(0);
  });
});

describe('MODEL_PRESETS', () => {
  it('包含文档承诺的三档模型', () => {
    expect(MODEL_PRESETS).toEqual(['glm-5.3-flash', 'glm-4.7-flash', 'glm-5.3']);
  });
});
