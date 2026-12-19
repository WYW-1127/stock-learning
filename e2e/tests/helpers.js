// E2E 共用辅助:预置引导标记、重置账户、打开首页等待数据就绪
import { expect } from '@playwright/test';

// 预置"新手引导已完成"标记,避免首次访问 600ms 后弹出遮罩遮挡点击(真实用户可点顶栏"新手引导"重看)
export async function seedTourDone(page) {
  await page.addInitScript(() => {
    try { localStorage.setItem('guide-tour-done', '1'); } catch {}
  });
}

// 通过真实后端接口把账户重置为初始 10 万(自选保留),保证各用例起点一致
export async function resetAccount(request) {
  const res = await request.post('/api/account/reset', { data: {} });
  expect(res.ok()).toBe(true);
  expect(await res.json()).toEqual({ ok: true });
}

// 打开行情首页并等待指数卡与自选列表(数据来自真实后端 + 模拟行情上游)
export async function openHome(page) {
  await seedTourDone(page);
  await page.goto('/');
  await expect(page.locator('.index-strip .index-card')).toHaveCount(3);
  await expect(page.locator('.index-strip .index-card.primary .idx-name')).toHaveText('上证指数');
  await expect(page.locator('.watchlist-card tbody tr')).toHaveCount(2);
}
