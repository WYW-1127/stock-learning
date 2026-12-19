// LLM 层 — 智谱 GLM(OpenAI 兼容)客户端 + 仓库外配置读取
// 配置优先级:环境变量 ZHIPU_API_KEY / AI_MODEL > ~/.stock-learning/ai.json > 默认
// 红线:apiKey 不入库、不进日志、不回传前端(status 只返回 configured 布尔)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// 配置路径:默认仓库外 ~/.stock-learning/ai.json(密钥不进仓库);AI_CONFIG_PATH 可重定向
// (用例:多实例/测试隔离不碰真实配置;Docker 中指到 /data 卷,页面配置随数据卷持久化)
let CONFIG_PATH = process.env.AI_CONFIG_PATH || path.join(os.homedir(), '.stock-learning', 'ai.json');
// GLM-5 系最新(2026-09):glm-5.3-flash 能力对标 Claude Opus 4.8、价格为旗舰 glm-5.3 的 1/10、支持 FC;
// 思考内容在独立字段,不影响 content 的 JSON 解析。备选:免费 glm-4.7-flash(高峰单轮可达 25s,实测 2026-09-02)/ 最强 glm-5.3(改配置即可)
const DEFAULT_MODEL = 'glm-5.3-flash';
// GLM-5.3 系不支持关闭思考(thinking.type=disabled 官方明说不允许),思考深度默认开满(分析质量优先,
// 思考过程已通过流式实时展示给用户,等待可感知)。追求更快可在 ai.json 配 "reasoningEffort": "low"
// (实测省 ~1s/轮,但会诱发跳过工具直接编数,agent 有防编造闸门兜底,仍不建议)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 读取配置;返回 null 表示未配置(前端展示配置指引);source/provider 供页面展示
// baseUrl 解析:env AI_BASE_URL > 文件 baseUrl(旧格式自填代理/自定义端点)> 提供商预设
export function loadAiConfig() {
  const envKey = process.env.ZHIPU_API_KEY;
  const file = readConfigFile();
  if (envKey) {
    const zhipu = presetOf('zhipu');
    return {
      apiKey: envKey,
      provider: 'zhipu',
      providerLabel: zhipu.label,
      source: 'env',
      baseUrl: process.env.AI_BASE_URL || file.baseUrl || zhipu.baseUrl,
      model: process.env.AI_MODEL || file.model || DEFAULT_MODEL,
      reasoningEffort: process.env.AI_REASONING_EFFORT || file.reasoningEffort || null,
    };
  }
  const preset = presetOf(file.provider);
  const apiKey = typeof file.apiKey === 'string' ? file.apiKey.trim() : '';
  if (!apiKey && !preset.keyOptional) return null;
  if (!file.model) return null; // 缺模型名的文件视为未配置完整(手配文件必有 model)
  return {
    apiKey,
    provider: preset.id,
    providerLabel: preset.label,
    source: 'file',
    baseUrl: process.env.AI_BASE_URL || file.baseUrl || preset.baseUrl,
    model: file.model,
    reasoningEffort: file.reasoningEffort || null,
  };
}

// 读取配置文件(容错:不存在/损坏返回空对象;字段级缓存避免重复读盘)
let _fileCache;
function readConfigFile() {
  if (_fileCache !== undefined) return _fileCache;
  try {
    _fileCache = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch {
    _fileCache = {};
  }
  return _fileCache;
}

// 供配置指引展示的路径(不含内容)
export const configFilePath = () => CONFIG_PATH;

// 仅供单测重定向配置路径(绝不碰真实的 ~/.stock-learning);同时复位文件缓存
export function __setConfigPathForTest(p) {
  CONFIG_PATH = p;
  _fileCache = undefined;
}

// 提供商预设(OpenAI 兼容端点,参考 pi-ai 的 provider 思路,只取 openai-completions 一条协议线)。
// id/label/baseUrl/modelHint/keyOptional 经 /api/ai/status 下发给前端渲染,前端不再硬编码。
// 新增提供商 = 这里加一行;modelHint 仅作输入提示,模型名由用户自由填写,verify 连接实际探测。
export const PROVIDER_PRESETS = [
  { id: 'zhipu', label: '智谱 GLM', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', modelHint: 'glm-5.3-flash', keyOptional: false },
  { id: 'moonshot', label: 'Moonshot Kimi', baseUrl: 'https://api.moonshot.cn/v1', modelHint: 'kimi-k2-turbo-preview', keyOptional: false },
  { id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', modelHint: 'deepseek-chat', keyOptional: false },
  { id: 'qwen', label: '阿里 Qwen(百炼)', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', modelHint: 'qwen-plus', keyOptional: false },
  { id: 'openrouter', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', modelHint: 'openai/gpt-4o-mini', keyOptional: false },
  { id: 'ollama', label: '本地 Ollama', baseUrl: 'http://localhost:11434/v1', modelHint: 'qwen2.5:7b', keyOptional: true },
  { id: 'custom', label: '自定义 OpenAI 兼容', baseUrl: '', modelHint: '', keyOptional: true },
];

const presetOf = (id) => PROVIDER_PRESETS.find((p) => p.id === id) || PROVIDER_PRESETS[0];

// 当前配置来源:'env'(环境变量,页面配置不生效)| 'file'(配置文件)| null(未配置)
export function configSource() {
  if (process.env.ZHIPU_API_KEY) return 'env';
  const f = readConfigFile();
  return (typeof f.apiKey === 'string' && f.apiKey.trim()) || (presetOf(f.provider).keyOptional && f.model) ? 'file' : null;
}

// Key 掩码:仅末 4 位可见,供页面确认当前生效的是哪把 Key;任何接口都不返回完整 Key
// 短于 8 位的 Key 全掩码(否则掩码本身会泄漏全文)
export function keyTail() {
  const key = process.env.ZHIPU_API_KEY || readConfigFile().apiKey;
  if (!key || typeof key !== 'string') return null;
  return key.length < 8 ? '****' : `****${key.slice(-4)}`;
}

// ---- 页面配置:写仓库外 ai.json(tmp+rename 原子写;保存/清除立即生效,无需重启) ----

// 保存 { provider, apiKey, model, baseUrl? };保留文件里已有的 reasoningEffort
// baseUrl:预设提供商不落盘(读时按预设解析);zhipu 保留旧文件自填代理(旧格式兼容);custom 存用户填的
export function saveAiConfig({ provider, apiKey, model, baseUrl } = {}) {
  if (configSource() === 'env') {
    return { ok: false, reason: 'AI 已通过环境变量 ZHIPU_API_KEY 配置且优先级更高,页面配置不会生效;如需页面配置请先移除该环境变量并重启服务' };
  }
  if (provider && !PROVIDER_PRESETS.some((p) => p.id === provider)) {
    return { ok: false, reason: `不支持的提供商:${provider}` };
  }
  const preset = presetOf(provider || 'zhipu');
  const key = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (!key && !preset.keyOptional) return { ok: false, reason: `${preset.label} 需要填写 API Key` };
  if (key.length > 200) return { ok: false, reason: 'API Key 过长,请检查是否粘贴了多余内容' };
  const m = typeof model === 'string' ? model.trim() : '';
  if (!m) return { ok: false, reason: '请填写模型名称' };
  if (m.length > 100) return { ok: false, reason: '模型名称过长(≤100 字符)' };

  const old = readConfigFile();
  let data;
  if (preset.id === 'custom') {
    const b = typeof baseUrl === 'string' ? baseUrl.trim().replace(/\/+$/, '') : '';
    if (!b) return { ok: false, reason: '自定义端点需要填写 Base URL' };
    if (!/^https?:\/\//i.test(b)) return { ok: false, reason: 'Base URL 必须以 http:// 或 https:// 开头' };
    if (b.length > 200) return { ok: false, reason: 'Base URL 过长(≤200 字符)' };
    data = { provider: preset.id, apiKey: key, model: m, baseUrl: b };
  } else {
    data = { provider: preset.id, apiKey: key, model: m };
    // 旧手配文件的 zhipu 自定义代理继续生效;换到其他提供商则丢弃旧的 zhipu 代理
    if (preset.id === 'zhipu' && typeof old.baseUrl === 'string' && old.baseUrl.trim()) {
      data.baseUrl = old.baseUrl.trim().replace(/\/+$/, '');
    }
  }
  if (old.reasoningEffort) data.reasoningEffort = old.reasoningEffort;

  fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
  const tmp = `${CONFIG_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, CONFIG_PATH);
  _fileCache = undefined; // 缓存失效 → loadAiConfig 立即读到新值
  return { ok: true, provider: preset.id, model: m };
}

// 清除配置:删除配置文件;环境变量来源由调用方(路由层)拦截
export function clearAiConfig() {
  try {
    fs.rmSync(CONFIG_PATH, { force: true });
  } catch {}
  _fileCache = undefined;
}

// ---- 验证连接:一次最小真实调用确认 Key 可用(封顶 256 token,几厘成本) ----
// 不走 chatCompletion 的 429 退避重试(验证要快速失败快速反馈);10s 节流防公网滥用烧钱
let lastVerifyAt = 0;

// 仅供单测复位节流
export function __resetVerifyThrottleForTest() {
  lastVerifyAt = 0;
}

/**
 * 验证连接:任意 OpenAI 兼容端点
 * @param param0 { apiKey?, model?, baseUrl? } 省略的字段回落到当前生效配置
 * @returns { ok:true, model } | { ok:false, reason }(人话;不回传上游错误原文,防泄密)
 */
export async function verifyKey({ apiKey, model, baseUrl } = {}) {
  const now = Date.now();
  if (now - lastVerifyAt < 10000) {
    return { ok: false, reason: '验证太频繁,请 10 秒后再试' };
  }
  lastVerifyAt = now;

  const cfg = loadAiConfig();
  const key = (typeof apiKey === 'string' ? apiKey.trim() : '') || (cfg?.apiKey ?? '');
  const m = (typeof model === 'string' ? model.trim() : '') || (cfg?.model ?? '');
  const base = (typeof baseUrl === 'string' ? baseUrl.trim().replace(/\/+$/, '') : '') || (cfg?.baseUrl ?? '');
  if (!m) return { ok: false, reason: '请填写模型名称后再验证' };
  if (!base) return { ok: false, reason: '请填写 Base URL 后再验证' };

  try {
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(key ? { Authorization: `Bearer ${key}` } : {}), // ollama 等本地端点无需 Key
      },
      body: JSON.stringify({
        model: m,
        messages: [{ role: 'user', content: '请回复:好' }],
        max_tokens: 256, // 思考型模型无法关闭思考,封顶限制成本;HTTP 200 即视为端点可用
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok) return { ok: true, model: m };
    if (res.status === 401) return { ok: false, reason: 'Key 无效或已被禁用,请检查后重新粘贴' };
    if (res.status === 404) return { ok: false, reason: '端点地址或模型名不正确,请检查 Base URL 与模型名' };
    if (res.status === 429) return { ok: false, reason: '触发限流,Key 本身有效,请稍后再试' };
    const body = await res.text().catch(() => '');
    if (body.includes('1113')) return { ok: false, reason: '账户余额不足,请到对应平台充值后重试' };
    if (res.status === 400) return { ok: false, reason: '请求被拒绝:请检查模型名称是否正确、该 Key 是否有权限' };
    return { ok: false, reason: `验证失败(HTTP ${res.status}),请稍后再试` };
  } catch (err) {
    return {
      ok: false,
      reason: err?.name === 'TimeoutError' ? '验证超时,请检查端点地址或稍后再试' : '网络异常,无法连接该端点',
    };
  }
}

/**
 * 调用 chat/completions(OpenAI 兼容)
 * @param cfg loadAiConfig() 的返回
 * @param messages [{role, content}] 含 tool 结果消息
 * @param tools OpenAI 格式工具 schema(可省略)
 * @returns choices[0].message
 * 重试策略:429(免费模型高峰限流常见)与网络错误退避重试两次(5s/15s);
 * 4xx 凭据/参数类错误(401/400/1113 余额等)重试无意义,直接抛由 agent 层降级
 */
export async function chatCompletion(cfg, messages, tools) {
  const delays = [0, 5000, 15000];
  let lastErr;
  for (let attempt = 0; attempt < delays.length; attempt++) {
    if (delays[attempt]) await sleep(delays[attempt]);
    try {
      const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
        body: JSON.stringify({
          model: cfg.model,
          messages,
          ...(tools && tools.length ? { tools, tool_choice: 'auto' } : {}),
          temperature: 0.3,
          // reasoning_effort 是 GLM 系参数:仅智谱透传,其他兼容端点不发(避免严格端点拒绝未知参数)
          ...(cfg.reasoningEffort && (!cfg.provider || cfg.provider === 'zhipu')
            ? { reasoning_effort: cfg.reasoningEffort }
            : {}),
        }),
        signal: AbortSignal.timeout(60000),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        const err = new Error(`LLM HTTP ${res.status} ${body.slice(0, 200)}`);
        err.status = res.status;
        // 仅 429 值得退避重试;其余 4xx(鉴权/余额/参数)立即失败
        if (res.status !== 429) throw err;
        lastErr = err;
        continue;
      }
      const json = await res.json();
      return json.choices?.[0]?.message;
    } catch (err) {
      if (err.status && err.status !== 429) throw err; // 非重试类直接抛
      lastErr = err; // 网络错误/超时 → 重试
    }
  }
  throw lastErr;
}

/**
 * 流式调用 chat/completions(SSE)。GLM 思考增量(delta.reasoning_content)与正式内容增量
 * (delta.content)经 onDelta 实时回调,用于前端展示思考过程;返回拼装完成的完整 message,
 * 语义与 chatCompletion 一致(content + 可选 tool_calls)。
 * 429 退避仅在收到响应头之前有效(尚未向回调吐过字,可安全重试);流中途网络错误直接抛由 agent 降级。
 * @param onDelta ({reasoning?, content?}) => void  可省略
 */
export async function chatCompletionStream(cfg, messages, tools, onDelta) {
  const delays = [0, 5000, 15000];
  let lastErr;
  for (let attempt = 0; attempt < delays.length; attempt++) {
    if (delays[attempt]) await sleep(delays[attempt]);
    let res;
    try {
      res = await fetch(`${cfg.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
        body: JSON.stringify({
          model: cfg.model,
          messages,
          stream: true,
          ...(tools && tools.length ? { tools, tool_choice: 'auto' } : {}),
          temperature: 0.3,
          // reasoning_effort 是 GLM 系参数:仅智谱透传,其他兼容端点不发(避免严格端点拒绝未知参数)
          ...(cfg.reasoningEffort && (!cfg.provider || cfg.provider === 'zhipu')
            ? { reasoning_effort: cfg.reasoningEffort }
            : {}),
        }),
        signal: AbortSignal.timeout(180000), // 思考开满 + 多轮生成,总时长放宽
      });
    } catch (err) {
      lastErr = err; // 网络错误 → 重试
      continue;
    }
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      const err = new Error(`LLM HTTP ${res.status} ${body.slice(0, 200)}`);
      err.status = res.status;
      if (res.status !== 429) throw err; // 鉴权/余额/参数类立即失败
      lastErr = err;
      continue;
    }
    return await consumeSseStream(res.body, onDelta);
  }
  throw lastErr;
}

/**
 * 解析 SSE 字节流 → 完整 message(导出以便单测:tool_calls 分片拼装/思考与内容分流)
 * @param body ReadableStream(fetch res.body)
 */
export async function consumeSseStream(body, onDelta) {
  const decoder = new TextDecoder();
  let buf = '';
  let content = '';
  const toolCalls = [];
  for await (const chunk of body) {
    buf += decoder.decode(chunk, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (!data || data === '[DONE]') continue;
      let j;
      try {
        j = JSON.parse(data);
      } catch {
        continue; // 非完整 JSON 行跳过(SSE 按行已切分,一般不会发生)
      }
      const choice = j.choices?.[0];
      const d = choice?.delta;
      if (d?.reasoning_content) onDelta?.({ reasoning: d.reasoning_content });
      if (d?.content) {
        content += d.content;
        onDelta?.({ content: d.content });
      }
      if (Array.isArray(d?.tool_calls)) {
        for (const tc of d.tool_calls) {
          const i = tc.index ?? 0;
          // 流式分片不带 type,必须补上,否则 assistant 消息回传时报 1214"工具类型不能为空"
          toolCalls[i] ??= { id: '', type: 'function', function: { name: '', arguments: '' } };
          if (tc.id) toolCalls[i].id = tc.id;
          if (tc.function?.name) toolCalls[i].function.name += tc.function.name;
          if (tc.function?.arguments) toolCalls[i].function.arguments += tc.function.arguments;
        }
      }
    }
  }
  const message = { content };
  const assembled = toolCalls.filter(Boolean);
  if (assembled.length) message.tool_calls = assembled;
  return message;
}
