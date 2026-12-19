// E2E ① 买入主链路:首页自选 → 个股页 → 下单抽屉费用预览 → 成交回执 → 持仓/流水/账户勾稽
// 全链路走真实后端(路由→service→交易引擎→store 落临时 DATA_DIR);行情上游由 upstream-mock 提供
import { test, expect } from '@playwright/test';
import { openHome, resetAccount } from './helpers.js';

test.describe('买入主链路', () => {
  test.beforeEach(async ({ request }) => {
    await resetAccount(request);
  });

  test('自选进个股 → 买入 1 手平安银行 → 回执 → 持仓/流水/现金逐项核对', async ({ page, request }) => {
    await openHome(page);

    // 首页:三大指数与自选报价来自真实后端(上游为模拟行情)
    await expect(page.locator('.index-card.primary .idx-price')).toHaveText('3,200.00');
    const wlRows = page.locator('.watchlist-card tbody tr');
    await expect(wlRows.nth(0)).toContainText('贵州茅台');
    await expect(wlRows.nth(0)).toContainText('sh600519');
    await expect(wlRows.nth(0)).toContainText('1,500.00');
    await expect(wlRows.nth(1)).toContainText('平安银行');
    await expect(wlRows.nth(1)).toContainText('sz000001');
    await expect(wlRows.nth(1)).toContainText('10.50');

    // 点自选行进入个股页
    await wlRows.nth(1).click();
    await expect(page).toHaveURL(/\/stock\/sz000001$/);
    await expect(page.locator('.sd-head h1')).toHaveText('平安银行');
    await expect(page.locator('.sd-head .code')).toHaveText('sz000001');
    await expect(page.locator('.sd-head .chip')).toHaveText('主板');
    await expect(page.locator('.q-last')).toHaveText('10.50');
    await expect(page.locator('.q-chg')).toHaveText('+0.10 (+0.96%)');
    // K线经 /api/market/kline 取模拟日K并渲染完成(加载/失败遮罩消失)
    await expect(page.locator('.kline-mask')).toHaveCount(0);

    // 打开买入抽屉:默认价=最新价,快捷"1手"=100 股
    await page.locator('.order-entry .btn-buy').click();
    const drawer = page.locator('aside.drawer');
    await expect(drawer).toBeVisible();
    await expect(drawer.locator('h2')).toHaveText('买入 平安银行');
    const priceInput = drawer.locator('.field .inp').nth(0);
    const qtyInput = drawer.locator('.field .inp').nth(1);
    await expect(priceInput).toHaveValue('10.5');
    await drawer.getByRole('button', { name: '1手', exact: true }).click();
    await expect(qtyInput).toHaveValue('100');

    // 费用预览(与后端引擎同规则):成交金额 1050.00、佣金最低 5.00、过户费 0.01、合计扣款 1055.01
    // 注:抽屉内金额用 fmtMoney(无千分位),持仓页表格用 fmtMoneyK(有千分位)
    const fees = drawer.locator('.fees');
    await expect(fees.locator('.row').nth(0)).toContainText('成交金额');
    await expect(fees.locator('.row').nth(0).locator('b')).toHaveText('¥1050.00');
    await expect(fees.locator('.row').nth(1).locator('b')).toHaveText('¥5.00');
    await expect(fees.locator('.row').nth(2).locator('b')).toHaveText('¥0.01');
    await expect(fees.locator('.row.total')).toContainText('合计扣款');
    await expect(fees.locator('.row.total b')).toHaveText('¥1055.01');
    await expect(drawer.locator('.warn')).toHaveCount(0); // 本地校验无拒绝提示

    // 提交买入 → 成交回执
    await drawer.locator('button.confirm').click();
    const receipt = drawer.locator('.receipt');
    await expect(receipt).toBeVisible();
    await expect(receipt.locator('.r-title')).toContainText('买入成交');
    await expect(receipt.locator('.r-stock')).toContainText('平安银行');
    await expect(receipt.locator('.r-stock')).toContainText('sz000001');
    const grid = receipt.locator('.r-grid');
    await expect(grid).toContainText('成交价');
    await expect(grid).toContainText('10.5');
    await expect(grid).toContainText('100 股');
    await expect(grid).toContainText('¥1050.00');
    await expect(grid).toContainText('¥5.00');
    await expect(grid).toContainText('¥0.01');
    await expect(receipt).not.toContainText('印花税'); // 买入不收印花税

    // 继续交易 → 关抽屉 → 顶部导航去持仓页
    await receipt.getByRole('button', { name: '继续交易' }).click();
    await expect(receipt).toHaveCount(0);
    await drawer.locator('.drawer-head .close').click();
    await expect(drawer).toHaveCount(0);
    await page.locator('.topnav a[href="/portfolio"]').click();
    await expect(page).toHaveURL(/\/portfolio$/);

    // 持仓页:现金 98,944.99、一只持仓 100 股(T+1 全锁)、成交金额/费用/备注
    await expect(page.locator('.sum', { hasText: '可用现金' }).locator('.sum-val')).toHaveText('¥98,944.99');
    await expect(page.locator('.sum', { hasText: '总资产' }).locator('.sum-val')).toHaveText('¥99,994.99');
    await expect(page.locator('.topnav .cash')).toHaveText('可用资金 ¥98944.99'); // 顶栏 fmtMoney 无千分位

    const posBlock = page.locator('section.block', { has: page.locator('h3', { hasText: '当前持仓' }) });
    await expect(posBlock.locator('tbody tr')).toHaveCount(1);
    const posRow = posBlock.locator('tbody tr').first();
    await expect(posRow).toContainText('平安银行');
    await expect(posRow).toContainText('sz000001');
    await expect(posRow).toContainText('100 / 0');
    await expect(posRow.locator('.t1-badge')).toHaveText('T+1 锁 100');
    await expect(posRow).toContainText('10.55'); // 含费成本价 (1050+5+0.01)/100 四舍五入到分
    await expect(posRow).toContainText('¥1,050.00'); // 市值 = 100 × 10.50
    await expect(posRow).toContainText('-5.01'); // 浮动盈亏
    await expect(posRow).toContainText('-0.47%');

    const tradeBlock = page.locator('section.block', { has: page.locator('h3', { hasText: '历史成交' }) });
    await expect(tradeBlock.locator('tbody tr')).toHaveCount(1);
    const tradeRow = tradeBlock.locator('tbody tr').first();
    await expect(tradeRow.locator('.side')).toHaveText('买入');
    await expect(tradeRow).toContainText('平安银行');
    await expect(tradeRow).toContainText('¥1,050.00');
    await expect(tradeRow).toContainText('5.01'); // 费用合计:佣金 5 + 过户费 0.01
    await expect(tradeRow.locator('.note')).toHaveText('—');

    // 后端真实落盘核对(账户/持仓/流水)
    const accountRes = await request.get('/api/account');
    expect(accountRes.ok()).toBe(true);
    const account = await accountRes.json();
    expect(account).toMatchObject({ ok: true, marketOk: true, totalAssets: 99994.99 });
    expect(account.account).toMatchObject({ initialCash: 100000, cash: 98944.99 });
    expect(account.positions).toHaveLength(1);
    expect(account.positions[0]).toMatchObject({
      symbol: 'sz000001', name: '平安银行', board: 'main',
      totalQty: 100, availableQty: 0, lockedQty: 100,
      costPrice: 10.55, last: 10.5, marketValue: 1050, pnl: -5.01, pnlPct: -0.47,
    });

    const tradesRes = await request.get('/api/trades?limit=100');
    const { trades } = await tradesRes.json();
    expect(trades).toHaveLength(1);
    expect(trades[0]).toMatchObject({
      id: 't0001', symbol: 'sz000001', name: '平安银行', side: 'buy',
      price: 10.5, qty: 100, amount: 1050,
      fees: { commission: 5, stampTax: 0, transferFee: 0.01 },
      realizedPnl: null, note: null,
    });
  });
});
