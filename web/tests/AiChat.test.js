// AiChat.vue 组件单测(mock api 与 vue-router,不发真实网络)
// 覆盖:未配置指引→设置表单(提供商联动/保存/验证连接/清除配置/env 保护)、
//      流式对话(reasoning/answer_delta 草稿/tool/tool_done/answer/error/中断兜底/异常兜底)、
//      思考计时、回执卡片与去下单跳转、清空会话、#ai 深链与 ai-ask 事件
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils';

const mocks = vi.hoisted(() => ({
  router: { push: vi.fn() },
  api: {
    aiStatus: vi.fn(),
    aiChatStream: vi.fn(),
    aiSaveConfig: vi.fn(),
    aiVerifyConfig: vi.fn(),
    aiClearConfig: vi.fn(),
    aiClear: vi.fn(),
  },
}));

vi.mock('vue-router', () => ({ useRouter: () => mocks.router }));
vi.mock('../src/api.js', () => ({ api: mocks.api }));

import AiChat from '../src/components/AiChat.vue';

// 每个用例后自动卸载组件,避免 window('ai-ask') 等全局监听残留干扰后续用例
enableAutoUnmount(afterEach);

const PROVIDERS = [
  { id: 'zhipu', label: '智谱 GLM', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', modelHint: 'glm-5.3-flash', keyOptional: false },
  { id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', modelHint: 'deepseek-chat', keyOptional: false },
  { id: 'ollama', label: 'Ollama', baseUrl: 'http://localhost:11434/v1', modelHint: 'qwen3', keyOptional: true },
  { id: 'custom', label: '自定义端点', baseUrl: '', modelHint: 'gpt-4o-mini', keyOptional: true },
];

const NOT_CONFIGURED = {
  ok: true, configured: false, configPath: '/data/ai.json', model: null, source: null,
  keyTail: null, provider: null, providerLabel: null, baseUrl: null, providers: PROVIDERS,
};
const CONFIGURED = {
  ok: true, configured: true, configPath: '/data/ai.json', model: 'deepseek-chat', source: 'file',
  keyTail: '****5678', provider: 'deepseek', providerLabel: 'DeepSeek',
  baseUrl: 'https://api.deepseek.com/v1', providers: PROVIDERS,
};

let confirmMock;
// 用可变状态模拟服务端当前配置:挂载/打开抽屉/保存后都会重新拉取 aiStatus
let currentStatus;
beforeEach(() => {
  vi.clearAllMocks();
  history.replaceState(null, '', '/');
  confirmMock = vi.fn(() => true);
  vi.stubGlobal('confirm', confirmMock);
  currentStatus = NOT_CONFIGURED;
  mocks.api.aiStatus.mockImplementation(async () => currentStatus);
  mocks.api.aiChatStream.mockResolvedValue(undefined);
  mocks.api.aiClear.mockResolvedValue({ ok: true });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function mountChat() {
  const w = mount(AiChat);
  await flushPromises();
  return w;
}

const btn = (w, text) => w.findAll('button').find((b) => b.text().includes(text));
const msgTexts = (w) => w.findAll('.msg').map((m) => m.text());
const setMsg = (w) => (w.find('.set-msg').exists() ? w.find('.set-msg') : null);

async function openSettingsView(w) {
  await w.find('.fab').trigger('click');
  await flushPromises();
  const gear = w.findAll('.chat-ops button').find((b) => b.text() === '⚙');
  await gear.trigger('click');
  await flushPromises();
}
const modelInput = (w) => w.find('.set-form input[list="model-hint"]');
const keyInput = (w) => w.find('.set-form input[type="password"]');

describe('AiChat 未配置状态与设置表单', () => {
  it('挂载即查询状态;未配置时抽屉显示指引与配置路径,不显示输入框', async () => {
    const w = await mountChat();
    expect(mocks.api.aiStatus).toHaveBeenCalledTimes(1);
    expect(w.find('.fab').exists()).toBe(true);
    expect(w.find('.chat-drawer').exists()).toBe(false);

    await w.find('.fab').trigger('click');
    await flushPromises();
    expect(w.find('.chat-sub').text()).toBe('未配置');
    expect(w.find('.setup').text()).toContain('AI Investment Agent 还没配置');
    expect(w.find('.setup code').text()).toBe('/data/ai.json');
    expect(w.find('.chat-foot').exists()).toBe(false);
    expect(btn(w, '立即配置')).toBeTruthy();
  });

  it('立即配置进入设置视图:下拉用服务端预设,模型/Key 未填时保存按钮禁用', async () => {
    const w = await mountChat();
    await w.find('.fab').trigger('click');
    await flushPromises();
    await w.find('.setup-btn').trigger('click');

    const opts = w.findAll('.set-form select option').map((o) => o.text());
    expect(opts).toEqual(['智谱 GLM', 'DeepSeek', 'Ollama', '自定义端点']);
    expect(w.find('.set-form select').element.value).toBe('zhipu');
    expect(w.find('.set-form input.ro').element.value).toBe('https://open.bigmodel.cn/api/paas/v4');
    expect(btn(w, '保存').attributes('disabled')).toBeDefined();

    await keyInput(w).setValue('sk-test-12345678');
    expect(btn(w, '保存').attributes('disabled')).toBeDefined(); // 缺模型名
    await modelInput(w).setValue('glm-5.3-flash');
    expect(btn(w, '保存').attributes('disabled')).toBeUndefined();

    // 切换视图按钮回聊天
    const back = w.findAll('.chat-ops button').find((b) => b.text() === '💬');
    await back.trigger('click');
    expect(w.find('.setup').exists()).toBe(true);
  });

  it('DeepSeek 保存成功:请求体正确、Key 清空、重新拉状态并展示信息卡', async () => {
    mocks.api.aiSaveConfig.mockResolvedValue({ ok: true, provider: 'deepseek', model: 'deepseek-chat' });
    const w = await mountChat();
    await w.find('.fab').trigger('click');
    await flushPromises();
    await w.find('.setup-btn').trigger('click');

    await w.find('.set-form select').setValue('deepseek');
    expect(w.find('.set-form input.ro').element.value).toBe('https://api.deepseek.com/v1');
    await keyInput(w).setValue('  sk-test-12345678  ');
    await modelInput(w).setValue('  deepseek-chat  ');

    const statusCalls = mocks.api.aiStatus.mock.calls.length;
    currentStatus = CONFIGURED; // 保存成功后服务端状态变为已配置
    await btn(w, '保存').trigger('click');
    await flushPromises();

    expect(mocks.api.aiSaveConfig).toHaveBeenCalledWith({
      provider: 'deepseek', apiKey: 'sk-test-12345678', model: 'deepseek-chat', baseUrl: undefined,
    });
    expect(mocks.api.aiStatus).toHaveBeenCalledTimes(statusCalls + 1);
    expect(setMsg(w).classes()).toContain('ok');
    expect(setMsg(w).text()).toBe('✓ 已保存并立即生效,开始提问吧');
    expect(w.find('.set-form').exists()).toBe(false); // 保存后收起表单
    const info = w.find('.set-info').text();
    expect(info).toContain('DeepSeek');
    expect(info).toContain('deepseek-chat');
    expect(info).toContain('****5678');
    expect(info).toContain('https://api.deepseek.com/v1');
    expect(w.find('.chat-sub').text()).toBe('DeepSeek · 模型 deepseek-chat · 自主查询你的行情与持仓');
  });

  it('保存被业务拒绝/网络异常:显示错误原因,表单保留且 Key 不清空', async () => {
    mocks.api.aiSaveConfig.mockResolvedValueOnce({ ok: false, reason: 'DeepSeek 需要填写 API Key' });
    const w = await mountChat();
    await openSettingsView(w);
    await w.find('.set-form select').setValue('deepseek');
    await keyInput(w).setValue('sk-bad');
    await modelInput(w).setValue('deepseek-chat');
    const statusCalls = mocks.api.aiStatus.mock.calls.length;
    await btn(w, '保存').trigger('click');
    await flushPromises();

    expect(setMsg(w).classes()).toContain('err');
    expect(setMsg(w).text()).toBe('DeepSeek 需要填写 API Key');
    expect(w.find('.set-form').exists()).toBe(true);
    expect(keyInput(w).element.value).toBe('sk-bad');
    expect(mocks.api.aiStatus).toHaveBeenCalledTimes(statusCalls); // 保存失败不重新拉状态

    mocks.api.aiSaveConfig.mockRejectedValueOnce(new Error('down'));
    await btn(w, '保存').trigger('click');
    await flushPromises();
    expect(setMsg(w).text()).toBe('网络异常,请稍后再试');
    expect(btn(w, '保存').attributes('disabled')).toBeUndefined(); // 提交中状态已复位
  });

  it('Ollama 无需 Key:隐藏 Key 输入框,只填模型名即可保存', async () => {
    mocks.api.aiSaveConfig.mockResolvedValue({ ok: true });
    const w = await mountChat();
    await openSettingsView(w);
    await w.find('.set-form select').setValue('ollama');

    expect(keyInput(w).exists()).toBe(false);
    expect(w.find('.set-form').text()).toContain('该提供商无需 API Key,直接填本地模型名即可。');
    expect(w.find('.set-form input.ro').element.value).toBe('http://localhost:11434/v1');
    expect(btn(w, '保存').attributes('disabled')).toBeDefined();

    await modelInput(w).setValue('qwen3');
    expect(btn(w, '保存').attributes('disabled')).toBeUndefined();
    await btn(w, '保存').trigger('click');
    await flushPromises();
    expect(mocks.api.aiSaveConfig).toHaveBeenCalledWith({
      provider: 'ollama', apiKey: undefined, model: 'qwen3', baseUrl: undefined,
    });
  });

  it('自定义端点:Base URL 可编辑并随保存提交,Key 标注可选', async () => {
    mocks.api.aiSaveConfig.mockResolvedValue({ ok: true });
    const w = await mountChat();
    await openSettingsView(w);
    await w.find('.set-form select').setValue('custom');

    expect(w.find('.set-form').text()).toContain('Base URL(必填,以 http(s):// 开头)');
    expect(w.find('.set-form').text()).toContain('API Key(可选)');
    const baseUrlInput = w.find('.set-form input[placeholder="如 https://api.example.com/v1"]');
    expect(baseUrlInput.exists()).toBe(true);

    await baseUrlInput.setValue('https://api.example.com/v1');
    await modelInput(w).setValue('gpt-4o-mini');
    await btn(w, '保存').trigger('click');
    await flushPromises();
    expect(mocks.api.aiSaveConfig).toHaveBeenCalledWith({
      provider: 'custom', apiKey: undefined, model: 'gpt-4o-mini', baseUrl: 'https://api.example.com/v1',
    });
  });

  it('已配置(file):信息卡+更换表单,验证连接只提交已填字段', async () => {
    currentStatus = CONFIGURED;
    mocks.api.aiVerifyConfig.mockResolvedValueOnce({ ok: true, model: 'deepseek-chat' });
    const w = await mountChat();
    await openSettingsView(w);

    expect(w.find('.set-env').exists()).toBe(false);
    expect(w.find('.set-info').text()).toContain('****5678');
    expect(w.find('.set-form').exists()).toBe(false);

    await btn(w, '更换 Key / 换提供商').trigger('click');
    expect(w.find('.set-form').exists()).toBe(true);
    expect(w.find('.set-form select').element.value).toBe('deepseek');
    expect(modelInput(w).element.value).toBe('deepseek-chat');
    expect(keyInput(w).element.value).toBe('');

    // 未填 Key、模型已有值 → 只发 model
    await btn(w, '验证连接').trigger('click');
    await flushPromises();
    expect(mocks.api.aiVerifyConfig).toHaveBeenCalledWith({ model: 'deepseek-chat' });
    expect(setMsg(w).classes()).toContain('ok');
    expect(setMsg(w).text()).toBe('✓ 连接成功,deepseek-chat 可用');

    // 清空模型名 → 发空对象,由服务端回落已保存配置
    await modelInput(w).setValue('');
    mocks.api.aiVerifyConfig.mockResolvedValueOnce({ ok: false, reason: '请填写模型名称后再验证' });
    await btn(w, '验证连接').trigger('click');
    await flushPromises();
    expect(mocks.api.aiVerifyConfig).toHaveBeenLastCalledWith({});
    expect(setMsg(w).classes()).toContain('err');
    expect(setMsg(w).text()).toBe('请填写模型名称后再验证');
  });

  it('验证连接:自定义端点带上 baseUrl,请求期间按钮显示验证中并禁用,网络异常有兜底文案', async () => {
    currentStatus = {
      ...CONFIGURED, provider: 'custom', providerLabel: '自定义端点', baseUrl: 'https://old.example.com/v1', model: 'm-old',
    };
    let resolveVerify;
    mocks.api.aiVerifyConfig.mockImplementation(() => new Promise((r) => { resolveVerify = r; }));
    const w = await mountChat();
    await openSettingsView(w);
    await btn(w, '更换 Key / 换提供商').trigger('click');
    await w.find('.set-form select').setValue('custom');
    await w.find('.set-form input[placeholder="如 https://api.example.com/v1"]').setValue('https://new.example.com/v1');
    await keyInput(w).setValue('sk-new-12345678');
    await modelInput(w).setValue('m-new');

    const verifyBtn = btn(w, '验证连接');
    await verifyBtn.trigger('click');
    expect(verifyBtn.text()).toBe('验证中…');
    expect(verifyBtn.attributes('disabled')).toBeDefined();
    resolveVerify({ ok: true, model: 'm-new' });
    await flushPromises();
    expect(mocks.api.aiVerifyConfig).toHaveBeenCalledWith({
      apiKey: 'sk-new-12345678', model: 'm-new', baseUrl: 'https://new.example.com/v1',
    });
    expect(btn(w, '验证连接').text()).toBe('验证连接');

    mocks.api.aiVerifyConfig.mockRejectedValueOnce(new Error('down'));
    await btn(w, '验证连接').trigger('click');
    await flushPromises();
    expect(setMsg(w).text()).toBe('网络异常,请稍后再试');
  });

  it('环境变量配置时设置页只显示保护提示,不呈现表单', async () => {
    currentStatus = {
      ...CONFIGURED, source: 'env', provider: 'zhipu', providerLabel: '智谱 GLM',
      model: 'glm-5.3-flash', keyTail: '****efgh',
    };
    const w = await mountChat();
    await openSettingsView(w);
    const env = w.find('.set-env').text();
    expect(env).toContain('ZHIPU_API_KEY');
    expect(env).toContain('****efgh');
    expect(env).toContain('glm-5.3-flash');
    expect(w.find('.set-form').exists()).toBe(false);
    expect(w.find('.set-info').exists()).toBe(false);
  });

  it('清除配置:需 confirm 确认;取消不请求,确认后重新拉状态并回到表单', async () => {
    currentStatus = CONFIGURED;
    mocks.api.aiClearConfig.mockResolvedValue({ ok: true });
    const w = await mountChat();
    await openSettingsView(w);

    confirmMock.mockReturnValueOnce(false);
    await btn(w, '清除配置').trigger('click');
    await flushPromises();
    expect(confirmMock).toHaveBeenCalledWith('确定清除 AI 配置?清除后 AI 功能将不可用。');
    expect(mocks.api.aiClearConfig).not.toHaveBeenCalled();
    expect(w.find('.set-info').exists()).toBe(true);

    confirmMock.mockReturnValueOnce(true);
    currentStatus = NOT_CONFIGURED; // 清除成功后服务端回到未配置
    await btn(w, '清除配置').trigger('click');
    await flushPromises();
    expect(mocks.api.aiClearConfig).toHaveBeenCalledTimes(1);
    expect(w.find('.set-info').exists()).toBe(false);
    expect(w.find('.set-form').exists()).toBe(true);
    expect(setMsg(w).text()).toBe('已清除配置');

    // 服务端拒绝或网络异常
    currentStatus = CONFIGURED;
    const w2 = await mountChat();
    await openSettingsView(w2);
    mocks.api.aiClearConfig.mockResolvedValueOnce({ ok: false, reason: '清除失败的原因' });
    await btn(w2, '清除配置').trigger('click');
    await flushPromises();
    expect(setMsg(w2).text()).toBe('清除失败的原因');

    mocks.api.aiClearConfig.mockRejectedValueOnce(new Error('down'));
    await btn(w2, '清除配置').trigger('click');
    await flushPromises();
    expect(setMsg(w2).text()).toBe('清除失败');
  });
});

describe('AiChat 流式对话', () => {
  async function openConfiguredChat() {
    currentStatus = CONFIGURED;
    const w = await mountChat();
    await w.find('.fab').trigger('click');
    await flushPromises();
    return w;
  }

  function controlStream() {
    let emit;
    let resolveStream;
    let rejectStream;
    mocks.api.aiChatStream.mockImplementation((_msg, onEvent) => new Promise((resolve, reject) => {
      emit = onEvent;
      resolveStream = resolve;
      rejectStream = reject;
    }));
    return {
      emit: (ev) => emit(ev),
      resolve: () => resolveStream(),
      reject: (err) => rejectStream(err),
    };
  }

  it('已配置抽屉:欢迎语与快捷问题、输入空时发送按钮禁用、输入后可发送', async () => {
    const w = await openConfiguredChat();
    expect(w.find('.chat-sub').text()).toBe('DeepSeek · 模型 deepseek-chat · 自主查询你的行情与持仓');
    expect(w.findAll('.chip-q').map((c) => c.text())).toEqual([
      '分析一下平安银行', '我买的股票现在能卖吗?', '持仓哪些风险大?', '现在适合买入比亚迪吗?',
    ]);
    expect(w.find('.chat-foot').exists()).toBe(true);
    expect(w.find('.btn-send').attributes('disabled')).toBeDefined();

    await w.find('.chat-foot input').setValue('   ');
    expect(w.find('.btn-send').attributes('disabled')).toBeDefined();
    await w.find('.chat-foot input').trigger('keydown.enter');
    expect(mocks.api.aiChatStream).not.toHaveBeenCalled();

    await w.find('.chat-foot input').setValue('平安银行能卖吗');
    expect(w.find('.btn-send').attributes('disabled')).toBeUndefined();
  });

  it('完整流式过程:reasoning→草稿→工具清除草稿→tool_done→answer 卡片替换草稿', async () => {
    const w = await openConfiguredChat();
    const stream = controlStream();

    await w.find('.chat-foot input').setValue('平安银行能卖吗');
    await w.find('.btn-send').trigger('click');
    await flushPromises();

    expect(mocks.api.aiChatStream).toHaveBeenCalledWith('平安银行能卖吗', expect.any(Function));
    expect(msgTexts(w)).toEqual(['平安银行能卖吗', '']); // 用户消息 + 助手流式占位(尚无内容)
    expect(w.find('.chat-foot input').attributes('disabled')).toBeDefined(); // 发送中禁用输入
    expect(w.find('.ai-think').exists()).toBe(false);

    // 思考增量
    stream.emit({ type: 'reasoning', text: '先查' });
    stream.emit({ type: 'reasoning', text: '账户' });
    await flushPromises();
    expect(w.find('.think-toggle').text()).toContain('思考中 · 0s');
    expect(w.find('.think-text').text()).toContain('先查账户');
    expect(w.find('.think-body').attributes('style') || '').not.toContain('display: none');

    // 正文草稿(answer_delta 实时拼接)
    stream.emit({ type: 'answer_delta', text: '你好' });
    await flushPromises();
    expect(w.find('.ai-draft').text()).toBe('你好▍');
    stream.emit({ type: 'answer_delta', text: '世界' });
    await flushPromises();
    expect(w.find('.ai-draft').text()).toBe('你好世界▍');

    // 工具事件清掉中间轮导语草稿,出现工具进度(… → ✓)
    stream.emit({ type: 'tool', name: 'get_account', args: {} });
    await flushPromises();
    expect(w.find('.ai-draft').exists()).toBe(false);
    expect(w.find('.tool-line').text()).toContain('🔍 查账户总览');
    expect(w.find('.tool-st').text()).toBe('…');

    stream.emit({ type: 'tool_done', name: 'get_account', ok: true });
    await flushPromises();
    expect(w.find('.tool-st').text()).toBe('✓');
    expect(w.find('.tool-st').classes()).not.toContain('fail');

    // 第二个工具带 detail(symbol) 且失败标红叉
    stream.emit({ type: 'tool', name: 'get_stock_quote', args: { symbol: 'sz000001' } });
    await flushPromises();
    const lines = w.findAll('.tool-line');
    expect(lines[1].text()).toContain('🔍 查实时行情(sz000001)');
    stream.emit({ type: 'tool_done', name: 'get_stock_quote', ok: false });
    await flushPromises();
    expect(w.findAll('.tool-st')[1].text()).toBe('✗');
    expect(w.findAll('.tool-st')[1].classes()).toContain('fail');

    // 未知工具名原样显示
    stream.emit({ type: 'tool', name: 'some_new_tool', args: {} });
    await flushPromises();
    expect(w.findAll('.tool-line')[2].text()).toContain('some_new_tool');

    // 又一段草稿,answer 到达后被结构化卡片替换
    stream.emit({ type: 'answer_delta', text: '最终导语' });
    await flushPromises();
    expect(w.find('.ai-draft').exists()).toBe(true);

    const reply = {
      intent: 'sell_analysis', decision: 'hold', confidence: 'medium',
      symbol: 'sz000001', stanceText: '偏向持有,关注基本面',
      facts: { 现价: '10.00', 成本: '10.05' },
      reasons: ['理由一', '理由二'], risks: ['风险一'], coachQuestions: ['问题一'],
      suggestion: '继续观察,不急于操作',
    };
    stream.emit({ type: 'answer', reply });
    await flushPromises();

    expect(w.find('.ai-draft').exists()).toBe(false);
    expect(w.find('.ai-head').text()).toContain('偏向持有');
    expect(w.find('.ai-head').text()).toContain('置信度 中');
    expect(w.find('.ai-stance').text()).toBe('偏向持有,关注基本面');
    expect(w.findAll('.ai-facts .fact').map((f) => f.text())).toEqual(['现价10.00', '成本10.05']);
    expect(w.findAll('.ai-list.reasons li').map((l) => l.text())).toEqual(['理由一', '理由二']);
    expect(w.findAll('.ai-list.risks li').map((l) => l.text())).toEqual(['风险一']);
    expect(w.findAll('.ai-list.coach li').map((l) => l.text())).toEqual(['💡 问题一']);
    expect(w.find('.ai-suggestion').text()).toBe('继续观察,不急于操作');
    expect(w.find('.ai-disclaimer').text()).toBe('AI 仅供学习参考,不构成投资建议');
    // hold 不显示去下单按钮;出答案后思考区自动收起
    expect(w.find('.btn-go').exists()).toBe(false);
    expect(w.find('.think-toggle').text()).toContain('思考过程');
    expect(w.find('.think-body').attributes('style')).toContain('display: none');

    stream.resolve();
    await flushPromises();
    expect(w.find('.chat-foot input').attributes('disabled')).toBeUndefined();
    expect(w.find('.btn-send').attributes('disabled')).toBeDefined(); // 输入框已清空
    expect(msgTexts(w)).toEqual(['平安银行能卖吗', expect.stringContaining('偏向持有,关注基本面')]);
  });

  it('思考计时:流式期间每秒递增,结束后冻结在最终耗时', async () => {
    const w = await openConfiguredChat();
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const stream = controlStream();

    await w.find('.chat-foot input').setValue('分析平安银行');
    await w.find('.btn-send').trigger('click');
    stream.emit({ type: 'reasoning', text: '思考中' });
    await flushPromises();
    expect(w.find('.think-toggle').text()).toContain('思考中 · 0s');

    vi.advanceTimersByTime(3000);
    await flushPromises();
    expect(w.find('.think-toggle').text()).toContain('思考中 · 3s');

    stream.emit({ type: 'answer_delta', text: '回答' });
    stream.emit({ type: 'answer', reply: { decision: 'none', confidence: 'high', stanceText: '纯问答' } });
    stream.resolve();
    await flushPromises();
    expect(w.find('.think-toggle').text()).toContain('思考过程 · 3s');
    expect(w.find('.think-toggle').text()).not.toContain('思考中');

    vi.advanceTimersByTime(5000);
    await flushPromises();
    expect(w.find('.think-toggle').text()).toContain('思考过程 · 3s'); // 定时器已清,不再增长
  });

  it('卖出建议卡片显示去模拟卖出按钮,点击跳转并关闭抽屉', async () => {
    const w = await openConfiguredChat();
    mocks.api.aiChatStream.mockImplementation(async (_msg, onEvent) => {
      onEvent({
        type: 'answer',
        reply: {
          decision: 'split_sell', confidence: 'high', symbol: 'sz000001',
          stanceText: '可考虑分批卖出', facts: {}, reasons: [], risks: [], coachQuestions: [], suggestion: '分批减仓',
        },
      });
    });
    await w.find('.chat-foot input').setValue('平安银行能卖吗');
    await w.find('.chat-foot input').trigger('keydown.enter');
    await flushPromises();

    expect(w.find('.ai-head').text()).toContain('可考虑分批卖出');
    expect(w.find('.ai-head').text()).toContain('置信度 高');
    const go = w.find('.btn-go');
    expect(go.text()).toBe('去模拟卖出 →');
    await go.trigger('click');
    expect(mocks.router.push).toHaveBeenCalledWith({ path: '/stock/sz000001', query: { side: 'sell', ai: '1' } });
    expect(w.find('.chat-drawer').exists()).toBe(false);
    expect(w.find('.fab').exists()).toBe(true);
  });

  it('买入建议卡片显示去模拟买入按钮(side=buy)', async () => {
    const w = await openConfiguredChat();
    mocks.api.aiChatStream.mockImplementation(async (_msg, onEvent) => {
      onEvent({
        type: 'answer',
        reply: {
          decision: 'buy', confidence: 'low', symbol: 'sz000001',
          stanceText: '可考虑买入', facts: {}, reasons: [], risks: [], coachQuestions: [], suggestion: '小仓位试',
        },
      });
    });
    await w.findAll('.chip-q')[0].trigger('click'); // 点快捷问题直接发送
    await flushPromises();
    expect(mocks.api.aiChatStream).toHaveBeenCalledWith('分析一下平安银行', expect.any(Function));
    const go = w.find('.btn-go');
    expect(go.text()).toBe('去模拟买入 →');
    await go.trigger('click');
    expect(mocks.router.push).toHaveBeenCalledWith({ path: '/stock/sz000001', query: { side: 'buy', ai: '1' } });
  });

  it('error 事件:显示原因文案并结束流式;无思考内容时不出折叠区', async () => {
    const w = await openConfiguredChat();
    mocks.api.aiChatStream.mockImplementation(async (_msg, onEvent) => {
      onEvent({ type: 'error', reason: '问得太快啦,喝口水 10 秒后再问~' });
    });
    await w.find('.chat-foot input').setValue('再问一次');
    await w.find('.btn-send').trigger('click');
    await flushPromises();

    expect(w.find('.msg.ai .ai-err').text()).toBe('问得太快啦,喝口水 10 秒后再问~');
    expect(w.find('.ai-think').exists()).toBe(false);
    expect(w.find('.ai-disclaimer').exists()).toBe(true);
    expect(w.find('.chat-foot input').attributes('disabled')).toBeUndefined();
  });

  it('流结束未收到 answer/error:有草稿保留为部分结果(不算报错)', async () => {
    const w = await openConfiguredChat();
    mocks.api.aiChatStream.mockImplementation(async (_msg, onEvent) => {
      onEvent({ type: 'answer_delta', text: '已经生成的一半内容' });
    });
    await w.find('.chat-foot input').setValue('问题');
    await w.find('.btn-send').trigger('click');
    await flushPromises();

    expect(w.find('.ai-draft').exists()).toBe(false);
    expect(w.find('.msg.ai').text()).toContain('已经生成的一半内容');
    expect(w.find('.msg.ai .ai-err').exists()).toBe(false);
    expect(w.find('.ai-disclaimer').exists()).toBe(true);
  });

  it('流结束且无任何输出:提示连接中断并标为错误', async () => {
    const w = await openConfiguredChat();
    await w.find('.chat-foot input').setValue('问题');
    await w.find('.btn-send').trigger('click');
    await flushPromises();

    expect(w.find('.msg.ai .ai-err').text()).toBe('连接中断,请重试。');
    expect(w.find('.ai-draft').exists()).toBe(false);
    expect(w.find('.chat-foot input').attributes('disabled')).toBeUndefined();
  });

  it('网络异常:无草稿报网络异常;已有草稿则保留部分结果', async () => {
    const w = await openConfiguredChat();
    mocks.api.aiChatStream.mockRejectedValueOnce(new Error('Failed to fetch'));
    await w.find('.chat-foot input').setValue('问题一');
    await w.find('.btn-send').trigger('click');
    await flushPromises();
    expect(w.find('.msg.ai .ai-err').text()).toBe('网络异常,请稍后再试。');
    expect(w.find('.chat-foot input').attributes('disabled')).toBeUndefined();

    mocks.api.aiChatStream.mockImplementationOnce(async (_msg, onEvent) => {
      onEvent({ type: 'answer_delta', text: '已生成的部分' });
      throw new Error('network reset');
    });
    await w.find('.chat-foot input').setValue('问题二');
    await w.find('.btn-send').trigger('click');
    await flushPromises();
    const aiMsgs = w.findAll('.msg.ai');
    expect(aiMsgs).toHaveLength(2);
    expect(aiMsgs[1].text()).toContain('已生成的部分');
    expect(aiMsgs[1].find('.ai-err').exists()).toBe(false);
    expect(w.find('.chat-foot input').attributes('disabled')).toBeUndefined();
  });

  it('清空对话:需 confirm 确认,取消保留消息,确认后调用接口回到欢迎页', async () => {
    const w = await openConfiguredChat();
    await w.find('.chat-foot input').setValue('第一问');
    await w.find('.btn-send').trigger('click');
    await flushPromises();
    expect(w.findAll('.msg').length).toBe(2);

    const clearBtn = w.findAll('.chat-ops button').find((b) => b.text() === '清空');
    expect(clearBtn).toBeTruthy();

    confirmMock.mockReturnValueOnce(false);
    await clearBtn.trigger('click');
    await flushPromises();
    expect(confirmMock).toHaveBeenCalledWith('清空全部对话记录?');
    expect(mocks.api.aiClear).not.toHaveBeenCalled();
    expect(w.findAll('.msg').length).toBe(2);

    confirmMock.mockReturnValueOnce(true);
    await clearBtn.trigger('click');
    await flushPromises();
    expect(mocks.api.aiClear).toHaveBeenCalledTimes(1);
    expect(w.findAll('.msg').length).toBe(0);
    expect(w.find('.welcome').exists()).toBe(true);

    // 接口异常也照常清空本地消息
    await w.find('.chat-foot input').setValue('第二问');
    await w.find('.btn-send').trigger('click');
    await flushPromises();
    mocks.api.aiClear.mockRejectedValueOnce(new Error('down'));
    await w.findAll('.chat-ops button').find((b) => b.text() === '清空').trigger('click');
    await flushPromises();
    expect(w.findAll('.msg').length).toBe(0);
  });
});

describe('AiChat 入口与生命周期', () => {
  it('#ai 深链接打开抽屉', async () => {
    history.replaceState(null, '', '/#ai');
    currentStatus = CONFIGURED;
    const w = await mountChat();
    expect(w.find('.chat-drawer').exists()).toBe(true);
    expect(w.find('.fab').exists()).toBe(false);
  });

  it('window ai-ask 事件打开抽屉并自动发送消息;卸载后不再响应', async () => {
    currentStatus = CONFIGURED;
    const w = await mountChat();
    window.dispatchEvent(new CustomEvent('ai-ask', { detail: { message: '分析一下平安银行' } }));
    await flushPromises();

    expect(w.find('.chat-drawer').exists()).toBe(true);
    expect(mocks.api.aiChatStream).toHaveBeenCalledWith('分析一下平安银行', expect.any(Function));
    expect(w.findAll('.msg.user').at(-1).text()).toBe('分析一下平安银行');

    mocks.api.aiChatStream.mockClear();
    w.unmount();
    window.dispatchEvent(new CustomEvent('ai-ask', { detail: { message: '卸载后的事件' } }));
    await flushPromises();
    expect(mocks.api.aiChatStream).not.toHaveBeenCalled();
  });

  it('点遮罩空白处关闭抽屉', async () => {
    currentStatus = CONFIGURED;
    const w = await mountChat();
    await w.find('.fab').trigger('click');
    await flushPromises();
    await w.find('.scrim').trigger('click');
    expect(w.find('.chat-drawer').exists()).toBe(false);
    expect(w.find('.fab').exists()).toBe(true);
  });
});
