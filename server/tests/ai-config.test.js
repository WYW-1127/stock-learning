// AI 页面配置单测(多提供商版)— save/verify 泛化/来源判定/Key 掩码/缓存失效/env 优先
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
  chatCompletion,
  PROVIDER_PRESETS,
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

describe('PROVIDER_PRESETS 提供商预设', () => {
  it('包含七家提供商,智谱在首位', () => {
    expect(PROVIDER_PRESETS.map((p) => p.id)).toEqual([
      'zhipu', 'moonshot', 'deepseek', 'qwen', 'openrouter', 'ollama', 'custom',
    ]);
  });

  it('预设字段齐全;仅 ollama/custom 允许空 Key', () => {
    for (const p of PROVIDER_PRESETS) {
      expect(p.label.length).toBeGreaterThan(0);
      expect(typeof p.modelHint).toBe('string');
      if (p.id !== 'ollama' && p.id !== 'custom') {
        expect(p.keyOptional).toBe(false);
        expect(p.baseUrl.startsWith('https://')).toBe(true);
      }
    }
    expect(PROVIDER_PRESETS.find((p) => p.id === 'ollama').keyOptional).toBe(true);
    expect(PROVIDER_PRESETS.find((p) => p.id === 'custom').keyOptional).toBe(true);
    expect(PROVIDER_PRESETS.find((p) => p.id === 'zhipu').baseUrl).toContain('bigmodel.cn');
  });
});

describe('configSource 来源判定', () => {
  it('什么都没配置 → null', () => {
    expect(configSource()).toBe(null);
    expect(loadAiConfig()).toBe(null);
  });

  it('只有文件配置 → file', () => {
    expect(saveAiConfig({ provider: 'zhipu', apiKey: 'k1234567890', model: 'glm-5.3-flash' }).ok).toBe(true);
    expect(configSource()).toBe('file');
  });

  it('只有环境变量 → env', () => {
    process.env.ZHIPU_API_KEY = 'envkey123456';
    expect(configSource()).toBe('env');
  });

  it('环境变量与文件同时存在 → env 优先', () => {
    expect(saveAiConfig({ provider: 'zhipu', apiKey: 'filekey12345', model: 'glm-5.3-flash' }).ok).toBe(true);
    process.env.ZHIPU_API_KEY = 'envkey123456';
    expect(configSource()).toBe('env');
  });
});

describe('saveAiConfig 多提供商校验', () => {
  it('未知提供商拒绝;缺省视为智谱', () => {
    expect(saveAiConfig({ provider: 'gpt4o', apiKey: 'k1234567890', model: 'x' }).ok).toBe(false);
    const r = saveAiConfig({ apiKey: 'k1234567890', model: 'glm-5.3-flash' });
    expect(r.ok).toBe(true);
    expect(r.provider).toBe('zhipu');
  });

  it('必填 Key 的提供商空 Key 拒绝(以 DeepSeek 为例)', () => {
    expect(saveAiConfig({ provider: 'deepseek', apiKey: '', model: 'deepseek-chat' }).ok).toBe(false);
  });

  it('ollama 空 Key 可保存(keyOptional)', () => {
    const r = saveAiConfig({ provider: 'ollama', apiKey: '', model: 'qwen2.5:7b' });
    expect(r.ok).toBe(true);
    expect(r.provider).toBe('ollama');
  });

  it('custom 必须给合法 Base URL(http/https,≤200,末尾斜杠归一)', () => {
    expect(saveAiConfig({ provider: 'custom', model: 'm' }).ok).toBe(false);
    expect(saveAiConfig({ provider: 'custom', model: 'm', baseUrl: 'ftp://x.com' }).ok).toBe(false);
    expect(saveAiConfig({ provider: 'custom', model: 'm', baseUrl: 'x'.repeat(201) }).ok).toBe(false);
    const r = saveAiConfig({ provider: 'custom', model: 'my-model', baseUrl: 'https://api.example.com/v1/' });
    expect(r.ok).toBe(true);
    expect(loadAiConfig().baseUrl).toBe('https://api.example.com/v1'); // 末尾斜杠已去掉
  });

  it('模型名自由填写:必填、≤100 字符', () => {
    expect(saveAiConfig({ provider: 'zhipu', apiKey: 'k1234567890', model: '  ' }).ok).toBe(false);
    expect(saveAiConfig({ provider: 'zhipu', apiKey: 'k1234567890', model: 'm'.repeat(101) }).ok).toBe(false);
    expect(saveAiConfig({ provider: 'zhipu', apiKey: 'k1234567890', model: 'glm-5.3-air-任意新模型' }).ok).toBe(true);
  });

  it('合法保存:写文件、loadAiConfig 立即可读且 source=file', () => {
    expect(saveAiConfig({ provider: 'deepseek', apiKey: ' sk-d123456 ', model: 'deepseek-chat' }).ok).toBe(true);
    const cfg = loadAiConfig();
    expect(cfg.apiKey).toBe('sk-d123456'); // trim 生效
    expect(cfg.provider).toBe('deepseek');
    expect(cfg.providerLabel).toBe('DeepSeek');
    expect(cfg.source).toBe('file');
    expect(cfg.baseUrl).toBe('https://api.deepseek.com/v1'); // 预设自动带出
  });

  it('预设保存不把 baseUrl 写死进文件(读时按预设解析)', () => {
    expect(saveAiConfig({ provider: 'deepseek', apiKey: 'sk-d1234567', model: 'deepseek-chat' }).ok).toBe(true);
    const raw = JSON.parse(fs.readFileSync(path.join(tmpDir, 'ai.json'), 'utf8'));
    expect(raw.baseUrl).toBeUndefined();
    expect(loadAiConfig().baseUrl).toBe('https://api.deepseek.com/v1');
  });

  it('保留文件里已有的 reasoningEffort 高级字段', () => {
    fs.writeFileSync(
      path.join(tmpDir, 'ai.json'),
      JSON.stringify({ apiKey: 'oldkey12345', model: 'glm-5.3-flash', reasoningEffort: 'low' }),
    );
    __setConfigPathForTest(path.join(tmpDir, 'ai.json')); // 外部预置的文件,复位缓存后读取
    expect(saveAiConfig({ provider: 'zhipu', apiKey: 'newkey12345', model: 'glm-5.3' }).ok).toBe(true);
    expect(loadAiConfig().reasoningEffort).toBe('low');
  });

  it('旧格式兼容:无 provider 字段的文件视为智谱;旧 baseUrl 字段继续生效', () => {
    fs.writeFileSync(
      path.join(tmpDir, 'ai.json'),
      JSON.stringify({ apiKey: 'oldkey12345', model: 'glm-5.3-flash', baseUrl: 'https://my-proxy.example.com/v4' }),
    );
    __setConfigPathForTest(path.join(tmpDir, 'ai.json'));
    const cfg = loadAiConfig();
    expect(cfg.provider).toBe('zhipu');
    expect(cfg.baseUrl).toBe('https://my-proxy.example.com/v4'); // 用户自填的代理优先于预设
  });

  it('环境变量已配置时拒绝页面保存(env 优先)', () => {
    process.env.ZHIPU_API_KEY = 'envkey123456';
    const r = saveAiConfig({ provider: 'deepseek', apiKey: 'k1234567890', model: 'deepseek-chat' });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('环境变量');
  });
});

describe('loadAiConfig 解析', () => {
  it('AI_BASE_URL 环境变量优先于预设 baseUrl', () => {
    expect(saveAiConfig({ provider: 'deepseek', apiKey: 'sk-d1234567', model: 'deepseek-chat' }).ok).toBe(true);
    process.env.AI_BASE_URL = 'https://mirror.example.com/v1';
    expect(loadAiConfig().baseUrl).toBe('https://mirror.example.com/v1');
  });

  it('ollama 无 Key 也是已配置状态(不返回 null)', () => {
    expect(saveAiConfig({ provider: 'ollama', model: 'qwen2.5:7b' }).ok).toBe(true);
    const cfg = loadAiConfig();
    expect(cfg).not.toBe(null);
    expect(cfg.apiKey).toBe('');
    expect(cfg.baseUrl).toBe('http://localhost:11434/v1');
  });
});

describe('缓存失效:保存/清除立即生效,无需重启', () => {
  it('先 load(种下缓存)→ 保存新 Key → 立即读到新 Key', () => {
    expect(loadAiConfig()).toBe(null); // 空状态进缓存
    expect(saveAiConfig({ provider: 'zhipu', apiKey: 'key-A-123456', model: 'glm-5.3' }).ok).toBe(true);
    expect(loadAiConfig().apiKey).toBe('key-A-123456');
    expect(saveAiConfig({ provider: 'zhipu', apiKey: 'key-B-654321', model: 'glm-5.3' }).ok).toBe(true);
    expect(loadAiConfig().apiKey).toBe('key-B-654321'); // 旧缓存不能泄漏旧值
  });

  it('清除后 loadAiConfig 回到 null', () => {
    expect(saveAiConfig({ provider: 'zhipu', apiKey: 'key-A-123456', model: 'glm-5.3' }).ok).toBe(true);
    clearAiConfig();
    expect(loadAiConfig()).toBe(null);
    expect(fs.existsSync(path.join(tmpDir, 'ai.json'))).toBe(false);
  });
});

describe('keyTail 掩码', () => {
  it('正常 Key 仅末 4 位可见', () => {
    expect(saveAiConfig({ provider: 'zhipu', apiKey: 'abcd1234555', model: 'glm-5.3' }).ok).toBe(true);
    expect(keyTail()).toBe('****4555');
  });

  it('过短 Key 全掩码;未配置返回 null', () => {
    expect(saveAiConfig({ provider: 'zhipu', apiKey: 'ab', model: 'glm-5.3' }).ok).toBe(true);
    expect(keyTail()).toBe('****');
    clearAiConfig();
    expect(keyTail()).toBe(null);
  });

  it('ollama 无 Key → null(不掩码)', () => {
    expect(saveAiConfig({ provider: 'ollama', model: 'qwen2.5:7b' }).ok).toBe(true);
    expect(keyTail()).toBe(null);
  });
});

describe('verifyKey 验证连接(任意 OpenAI 兼容端点)', () => {
  const okRes = () => new Response(JSON.stringify({ choices: [{ message: { content: '好' } }] }), { status: 200 });

  it('什么都没有 → 提示先填模型名/端点', async () => {
    const r = await verifyKey({});
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('模型');
  });

  it('节流:10 秒内第二次验证被拒', async () => {
    globalThis.fetch = async () => okRes();
    expect((await verifyKey({ apiKey: 'k1234567890', model: 'glm-5.3', baseUrl: 'https://api.example.com/v1' })).ok).toBe(true);
    const r = await verifyKey({ apiKey: 'k1234567890', model: 'glm-5.3', baseUrl: 'https://api.example.com/v1' });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('10 秒');
  });

  it('HTTP 200 → ok 并回显模型名;请求打到传入端点', async () => {
    let url = '';
    globalThis.fetch = async (u) => {
      url = String(u);
      return okRes();
    };
    const r = await verifyKey({ apiKey: 'k1234567890', model: 'deepseek-chat', baseUrl: 'https://api.example.com/v1' });
    expect(r.ok).toBe(true);
    expect(r.model).toBe('deepseek-chat');
    expect(url).toBe('https://api.example.com/v1/chat/completions');
  });

  it('无 Key(ollama 类)不发 Authorization 头', async () => {
    let headers = null;
    globalThis.fetch = async (_u, options) => {
      headers = options.headers;
      return okRes();
    };
    const r = await verifyKey({ model: 'qwen2.5:7b', baseUrl: 'http://localhost:11434/v1' });
    expect(r.ok).toBe(true);
    expect(headers.Authorization).toBeUndefined();
  });

  it('未传参数时回落到已保存配置(deepseek)', async () => {
    expect(saveAiConfig({ provider: 'deepseek', apiKey: 'sk-d1234567', model: 'deepseek-chat' }).ok).toBe(true);
    let url = '';
    let body = null;
    globalThis.fetch = async (u, options) => {
      url = String(u);
      body = JSON.parse(options.body);
      return okRes();
    };
    const r = await verifyKey({});
    expect(r.ok).toBe(true);
    expect(url).toBe('https://api.deepseek.com/v1/chat/completions');
    expect(body.model).toBe('deepseek-chat');
  });

  it('HTTP 401 → Key 无效;404 → 端点/模型名不正确;429 → 限流', async () => {
    globalThis.fetch = async () => new Response('{"error":"auth"}', { status: 401 });
    let r = await verifyKey({ apiKey: 'badkey123456', model: 'm', baseUrl: 'https://api.example.com/v1' });
    expect(r.reason).toContain('Key 无效');

    __resetVerifyThrottleForTest();
    globalThis.fetch = async () => new Response('{"error":"nf"}', { status: 404 });
    r = await verifyKey({ apiKey: 'k1234567890', model: 'm', baseUrl: 'https://api.example.com/v1' });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('端点');

    __resetVerifyThrottleForTest();
    globalThis.fetch = async () => new Response('{"error":"rate"}', { status: 429 });
    r = await verifyKey({ apiKey: 'k1234567890', model: 'm', baseUrl: 'https://api.example.com/v1' });
    expect(r.reason).toContain('限流');
  });

  it('body 含 1113(余额不足)→ 充值提示;网络异常/超时各自提示', async () => {
    globalThis.fetch = async () =>
      new Response('{"error":{"code":"1113","message":"欠费不支付"}}', { status: 400 });
    let r = await verifyKey({ apiKey: 'k1234567890', model: 'm', baseUrl: 'https://api.example.com/v1' });
    expect(r.reason).toContain('余额不足');

    __resetVerifyThrottleForTest();
    globalThis.fetch = async () => {
      throw new Error('ECONNREFUSED');
    };
    r = await verifyKey({ apiKey: 'k1234567890', model: 'm', baseUrl: 'http://localhost:11434/v1' });
    expect(r.reason).toContain('网络异常');

    __resetVerifyThrottleForTest();
    globalThis.fetch = async () => {
      throw Object.assign(new Error('timeout'), { name: 'TimeoutError' });
    };
    r = await verifyKey({ apiKey: 'k1234567890', model: 'm', baseUrl: 'http://localhost:11434/v1' });
    expect(r.reason).toContain('超时');
  });
});

describe('chatCompletion 的 reasoning_effort 兼容闸', () => {
  const okRes = () => new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), { status: 200 });

  async function captureBody(cfg) {
    let body = null;
    globalThis.fetch = async (_u, options) => {
      body = JSON.parse(options.body);
      return okRes();
    };
    await chatCompletion(cfg, [{ role: 'user', content: 'hi' }]);
    return body;
  }

  it('智谱且配置了 reasoningEffort → 透传 reasoning_effort', async () => {
    const body = await captureBody({
      apiKey: 'k1234567890', model: 'glm-5.3-flash', baseUrl: 'https://x/v1', provider: 'zhipu', reasoningEffort: 'low',
    });
    expect(body.reasoning_effort).toBe('low');
  });

  it('非智谱提供商 → 不发 reasoning_effort(避免严格兼容端点拒绝未知参数)', async () => {
    const body = await captureBody({
      apiKey: 'k1234567890', model: 'deepseek-chat', baseUrl: 'https://x/v1', provider: 'deepseek', reasoningEffort: 'low',
    });
    expect(body.reasoning_effort).toBeUndefined();
  });
});
