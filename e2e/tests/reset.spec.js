// E2E ③ 重置账户双确认:第一步点按钮展开确认区,第二步必须输入"重置"才生效
// 留空/输错由前端 alert 拦下且后端数据不变;输对后清空持仓与流水、现金回 10 万、自选保留
import { test, expect } from '@playwright/test';
import { resetAccount, seedTourDone } from './helpers.js';

test.describe('重置账户双确认', () => {
  test.beforeEach(async ({ request }) => {
    await resetAccount(request);
    // 先用真实接口买 1 手平安银行:100,000 - 1050 - 5.01 = 98,944.99,留下一笔持仓与流水
    const res = await request.post('/api/orders', {
      data: { symbol: 'sz000001', side: 'buy', price: 10.5, qty: 100 },
    });
    expect(res.ok()).toBe(true);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.trade).toMatchObject({ symbol: 'sz000001', side: 'buy', qty: 100, amount: 1050 });
  });

  test('留空/输错被 alert 拦截且数据不变;输入"重置"后清仓回 10 万、自选保留', async ({ page, request }) => {
    await seedTourDone(page);
    await page.goto('/portfolio');

    const posBlock = page.locator('section.block', { has: page.locator('h3', { hasText: '当前持仓' }) });
    const tradeBlock = page.locator('section.block', { has: page.locator('h3', { hasText: '历史成交' }) });
    const cashCard = page.locator('.sum', { hasText: '可用现金' }).locator('.sum-val');

    // 前置:持有 1 只,现金 98,944.99,1 笔流水
    await expect(posBlock.locator('tbody tr')).toHaveCount(1);
    await expect(posBlock.locator('tbody tr').first()).toContainText('平安银行');
    await expect(tradeBlock.locator('tbody tr')).toHaveCount(1);
    await expect(cashCard).toHaveText('¥98,944.99');

    // 第一次确认:点"重置为初始 10 万"只展开确认区,不直接重置
    const entryBtn = page.getByRole('button', { name: '重置为初始 10 万' });
    await entryBtn.click();
    await expect(entryBtn).toHaveCount(0);
    const row = page.locator('.confirm-row');
    await expect(row).toBeVisible();
    await expect(row).toContainText('危险操作:清空全部持仓与流水,恢复初始资金 ¥100,000(自选保留)');
    await expect(row.locator('input')).toHaveAttribute('placeholder', '重置');
    await expect(posBlock.locator('tbody tr')).toHaveCount(1); // 展开确认区阶段数据未动

    // 第二次确认:留空 / 输错 → alert 拦截,确认区保留,后端数据不变
    for (const wrong of ['', '清空']) {
      await row.locator('input').fill(wrong);
      // 必须先挂 dialog 监听并在回调里 accept:alert 未关闭前 click 不会返回
      const seen = [];
      page.once('dialog', (dialog) => {
        seen.push({ type: dialog.type(), message: dialog.message() });
        dialog.accept();
      });
      await row.getByRole('button', { name: '确认重置' }).click();
      await expect.poll(() => seen.length).toBe(1);
      expect(seen[0]).toEqual({ type: 'alert', message: '请输入"重置"二字确认' });
      await expect(row).toBeVisible();
    }
    const stateAfterBad = await (await request.get('/api/account')).json();
    expect(stateAfterBad.account.cash).toBe(98944.99);
    expect(stateAfterBad.positions).toHaveLength(1);
    expect((await (await request.get('/api/trades?limit=100')).json()).trades).toHaveLength(1);
    await expect(cashCard).toHaveText('¥98,944.99');

    // 也可以取消:收起确认区并清空输入,数据仍不变
    await row.locator('input').fill('重置');
    await row.getByRole('button', { name: '取消' }).click();
    await expect(row).toHaveCount(0);
    await expect(entryBtn).toBeVisible();
    await expect(posBlock.locator('tbody tr')).toHaveCount(1);

    // 再次展开并输入正确口令"重置" → 真正重置
    await entryBtn.click();
    await expect(row).toBeVisible();
    await expect(row.locator('input')).toHaveValue(''); // 上次取消时已清空
    await row.locator('input').fill('重置');
    await row.getByRole('button', { name: '确认重置' }).click();

    // 页面:确认区收起、持仓/流水清空、现金与顶栏回到 10 万
    await expect(row).toHaveCount(0);
    await expect(posBlock.locator('.empty')).toContainText('还没有持仓');
    await expect(tradeBlock.locator('.empty')).toContainText('暂无成交记录');
    await expect(cashCard).toHaveText('¥100,000.00');
    await expect(page.locator('.sum', { hasText: '总资产' }).locator('.sum-val')).toHaveText('¥100,000.00');
    await expect(page.locator('.topnav .cash')).toHaveText('可用资金 ¥100000.00'); // 顶栏 fmtMoney 无千分位

    // 后端:账户回初始 10 万,无持仓/流水,自选原样保留
    const after = await (await request.get('/api/account')).json();
    expect(after.account).toMatchObject({ initialCash: 100000, cash: 100000 });
    expect(after.positions).toEqual([]);
    expect(after.totalAssets).toBe(100000);
    expect((await (await request.get('/api/trades?limit=100')).json()).trades).toEqual([]);
    const wl = await (await request.get('/api/watchlist')).json();
    expect(wl.watchlist).toEqual(['sh600519', 'sz000001']);
  });
});
