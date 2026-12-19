// E2E ② 搜索联想与跳转:真实后端 /api/market/search → 模拟 smartbox;Vue Router 跳个股页;深链刷新走 SPA 回退
import { test, expect } from '@playwright/test';
import { openHome, resetAccount } from './helpers.js';

test.describe('搜索联想与跳转', () => {
  test.beforeEach(async ({ request }) => {
    await resetAccount(request);
  });

  test('输入"茅台"出现联想 → 回车进贵州茅台个股页 → 刷新深链仍可打开', async ({ page }) => {
    await openHome(page);
    const input = page.locator('.searchbox .search-input');
    const drop = page.locator('.searchbox .search-drop');

    await input.fill('茅台');
    await expect(drop.locator('.search-item')).toHaveCount(1);
    const item = drop.locator('.search-item').first();
    await expect(item.locator('.search-code')).toHaveText('600519');
    await expect(item.locator('.search-name')).toHaveText('贵州茅台');
    await expect(item.locator('.chip')).toHaveText('主板');

    await input.press('Enter');
    await expect(page).toHaveURL(/\/stock\/sh600519$/);
    await expect(page.locator('.sd-head h1')).toHaveText('贵州茅台');
    await expect(page.locator('.sd-head .code')).toHaveText('sh600519');
    await expect(page.locator('.q-last')).toHaveText('1,500.00');
    await expect(page.locator('.q-chg')).toHaveText('+10.00 (+0.67%)');
    await expect(page.locator('.kline-mask')).toHaveCount(0);

    // 深链刷新:后端 SPA 回退返回 index.html;个股页重新拉取行情后正常渲染
    await page.reload();
    await expect(page.locator('.sd-head h1')).toHaveText('贵州茅台');
    await expect(page.locator('.q-last')).toHaveText('1,500.00');
    await expect(page.locator('.kline-mask')).toHaveCount(0);
  });

  test('无结果空态 + 点击结果进平安银行个股页(五档盘口/K线就绪)', async ({ page }) => {
    await openHome(page);
    const input = page.locator('.searchbox .search-input');
    const drop = page.locator('.searchbox .search-drop');

    // 搜不到:中文空态提示,不出现可点条目
    await input.fill('不存在的股票xyz');
    await expect(drop.locator('.search-empty')).toHaveText('没有找到相关 A 股,换个关键词试试');
    await expect(drop.locator('.search-item')).toHaveCount(0);

    // 改输入"平安":联想旧结果被替换,点击结果跳转
    await input.fill('平安');
    await expect(drop.locator('.search-item')).toHaveCount(1);
    const item = drop.locator('.search-item').first();
    await expect(item.locator('.search-code')).toHaveText('000001');
    await expect(item.locator('.search-name')).toHaveText('平安银行');
    await item.click();

    await expect(page).toHaveURL(/\/stock\/sz000001$/);
    await expect(page.locator('.sd-head h1')).toHaveText('平安银行');
    await expect(page.locator('.q-last')).toHaveText('10.50');
    await expect(page.locator('.kline-mask')).toHaveCount(0);
    // 五档盘口:卖五~卖一 + 买一~买五 共 10 行,买一 10.50 / 卖一 10.51
    await expect(page.locator('.book-row')).toHaveCount(10);
    await expect(page.locator('.book-row').nth(4)).toContainText('卖1');
    await expect(page.locator('.book-row').nth(4)).toContainText('10.51');
    await expect(page.locator('.book-row').nth(5)).toContainText('买1');
    await expect(page.locator('.book-row').nth(5)).toContainText('10.50');

    // 个股页切换周期(日K→分时)走 /api/market/kline klt=minute → 模拟 minute/query,加载成功后遮罩消失
    await page.locator('.seg button', { hasText: '分时' }).click();
    await expect(page.locator('.seg button.on')).toHaveText('分时');
    await expect(page.locator('.kline-mask')).toHaveCount(0);
  });
});
