// Basic Auth 路由集成测试(AUTH_USER/AUTH_PASS 在 import 应用前设置)
// 覆盖:未带凭据 401、错误凭据 401、正确凭据放行、/api/meta/status 白名单免凭据
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const mocks = vi.hoisted(() => ({
  market: {
    getTradingDates: vi.fn(),
    getQuotes: vi.fn(),
    getIndices: vi.fn(),
    getKline: vi.fn(),
    getMinuteTimeline: vi.fn(),
    search: vi.fn(),
  },
}));

vi.mock('../src/market.js', () => ({ market: mocks.market }));

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stock-auth-api-'));
process.env.DATA_DIR = path.join(root, 'data');
process.env.AI_CONFIG_PATH = path.join(root, 'ai.json');
process.env.AUTH_USER = 'tester';
process.env.AUTH_PASS = 'secret-pass';
delete process.env.ZHIPU_API_KEY;

const { app } = await import('../src/index.js');

const AUTH_OK = `Basic ${Buffer.from('tester:secret-pass').toString('base64')}`;
let server;
let baseUrl;

beforeAll(async () => {
  mocks.market.getTradingDates.mockResolvedValue(['2026-06-15']);
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(root, { recursive: true, force: true });
});

async function req(urlPath, headers = {}) {
  const res = await fetch(baseUrl + urlPath, { headers });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, headers: res.headers };
}

describe('Basic Auth 保护(已配置 AUTH_USER/AUTH_PASS)', () => {
  it('受保护接口未带凭据 → 401 + WWW-Authenticate 挑战', async () => {
    const r = await req('/api/watchlist');
    expect(r.status).toBe(401);
    expect(r.json).toEqual({ ok: false, error: 'unauthorized' });
    expect(r.headers.get('www-authenticate')).toContain('Basic realm="stock-learning"');
  });

  it('错误密码 / 错误用户名 / 非 Basic 方案 → 401', async () => {
    const badPass = `Basic ${Buffer.from('tester:wrong').toString('base64')}`;
    const badUser = `Basic ${Buffer.from('other:secret-pass').toString('base64')}`;
    expect((await req('/api/watchlist', { Authorization: badPass })).status).toBe(401);
    expect((await req('/api/watchlist', { Authorization: badUser })).status).toBe(401);
    expect((await req('/api/watchlist', { Authorization: 'Bearer xyz' })).status).toBe(401);
  });

  it('正确凭据 → 放行并返回业务数据', async () => {
    const r = await req('/api/watchlist', { Authorization: AUTH_OK });
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ ok: true, watchlist: ['sh600519', 'sz000001'] });
  });

  it('POST 受保护接口同样需要凭据', async () => {
    let r = await req('/api/account/reset'); // GET 不在路由 → 但先经过 auth,应 401
    expect(r.status).toBe(401);

    const post = (headers) => fetch(`${baseUrl}/api/account/reset`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: '{}',
    });
    expect((await post({})).status).toBe(401);
    const ok = await post({ Authorization: AUTH_OK });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ ok: true });
  });

  it('白名单 /api/meta/status 免凭据可访问', async () => {
    const r = await req('/api/meta/status');
    expect(r.status).toBe(200);
    expect(r.json.ok).toBe(true);
    expect(r.json).toHaveProperty('mode');
    expect(r.json).toHaveProperty('tradeDate');
  });
});
