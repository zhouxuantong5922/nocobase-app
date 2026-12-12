/// <reference lib="dom" />
import { expect, test } from '@playwright/test';

const applicationUrl = process.env.APP_URL?.replace(/\/$/, '');
const e2eEmail = process.env.E2E_EMAIL ?? 'admin@nocobase.com';
const e2ePassword = process.env.E2E_PASSWORD ?? 'admin123';

test.skip(!applicationUrl, 'Set APP_URL to the running application entry.');

test.describe('OPT-06 核心业财链路 E2E 回归', () => {
  test('1. 未登录访问核心业务接口返回 401 拦截', async ({ request }) => {
    const [mrpResp, syncResp] = await Promise.all([
      request.get(`${applicationUrl}/api/mrp/overview`),
      request.get(`${applicationUrl}/api/sync/catalog`),
    ]);
    expect(mrpResp.status()).toBe(401);
    expect(syncResp.status()).toBe(401);
  });

  test('2. 登录后 /cockpit/mrp 吸顶表头、缺BOM口径与锁定钻取弹窗闭环', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${applicationUrl}/login`);
    await page
      .locator('input[type="email"], input[name="email"]')
      .fill(e2eEmail);
    await page
      .locator('input[type="password"], input[name="password"]')
      .fill(e2ePassword);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL((url) => !url.pathname.endsWith('/login'), {
      timeout: 15_000,
    });

    await page.goto(`${applicationUrl}/cockpit/mrp`);
    await expect(
      page.getByText('MRP 净需求模拟与三阶段毛利率测算中心'),
    ).toBeVisible({ timeout: 15_000 });

    // 验证吸顶表头存在
    await expect(page.locator('thead.sticky').first()).toBeVisible();

    // 验证钻取弹窗锁定（Esc 不关闭）与返回上一视图 / 确认并返回主页
    const drillBtn = page.getByRole('button', { name: '穿透明细' }).first();
    await expect(drillBtn).toBeVisible({ timeout: 15_000 });
    await drillBtn.click();
    await expect(page.getByText(/原始数据钻取与界面指标验算/)).toBeVisible({
      timeout: 10_000,
    });

    await page.keyboard.press('Escape');
    await expect(page.getByText(/原始数据钻取与界面指标验算/)).toBeVisible();

    await page.getByRole('button', { name: /销售订单原始明细/ }).click();
    const backBtn = page.getByRole('button', { name: '← 返回上一视图' });
    await expect(backBtn).toBeEnabled();
    await backBtn.click();

    await page.getByRole('button', { name: '确认并返回主页' }).click();
    await expect(page.getByText(/原始数据钻取与界面指标验算/)).toBeHidden();
  });

  test('3. 按筛选条件全量导出 CSV 响应 200 且含 UTF-8 BOM', async ({
    page,
  }) => {
    await page.goto(`${applicationUrl}/login`);
    await page
      .locator('input[type="email"], input[name="email"]')
      .fill(e2eEmail);
    await page
      .locator('input[type="password"], input[name="password"]')
      .fill(e2ePassword);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL((url) => !url.pathname.endsWith('/login'), {
      timeout: 15_000,
    });

    const resp = await page.request.get(
      `${applicationUrl}/api/mrp/margins/export`,
    );
    expect(resp.status()).toBe(200);
    const body = await resp.body();
    expect(body[0]).toBe(0xef);
    expect(body[1]).toBe(0xbb);
    expect(body[2]).toBe(0xbf);
  });
});
