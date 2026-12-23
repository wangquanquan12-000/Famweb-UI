import { test, expect } from '../support/fixtures'
import { AUTH_FILE, hasSavedAuthState } from '../support/env'
import {
  closeCardForm,
  deleteBoundTestCards,
  openRechargePage,
  packageButtons,
  paymentMethodRow,
  readCoinBalance,
  readTotalCoins,
} from './recharge'

/**
 * 充值 / 绑卡 / 支付入口的真实端到端（测试环境，不 mock 接口）。
 * 合成一条用例，沿用已保存的登录态，避免每一步都重新登录。
 *
 * 1. 已登录打开 /recharge，看到套餐、金币余额、Total Coins 和 Recharge 按钮。
 * 2. 换一个套餐，Total Coins 跟着变。
 * 3. 打开 /me/assets，点 My Cards，进入我的卡片页。
 * 4. 打开绑卡表单，看到卡号相关字段后关闭，不提交，避免给测试账号绑上一张卡。
 * 5. 回到充值页：如果已经显示 Payment Method（已有卡），不点 Recharge，避免真实扣款。
 *    如果没有卡，点 Recharge 应打开绑卡 / 收银台，然后关闭，不完成支付。
 */

test.use({ storageState: hasSavedAuthState() ? AUTH_FILE : { cookies: [], origins: [] } })

async function gotoStable(page: import('@playwright/test').Page, path: string) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await page.goto(path, { waitUntil: 'domcontentloaded' })
      return
    } catch (error) {
      const interrupted = /interrupted by another navigation/i.test(String(error))
      if (!interrupted || attempt === 2) throw error
      await page.waitForTimeout(1000)
    }
  }
}

test.describe('充值、绑卡、支付', () => {
  test.beforeEach(() => {
    test.skip(!hasSavedAuthState(), '没有已保存的登录态（登录 setup 未成功），跳过')
  })

  test('一条流程覆盖充值页、绑卡表单和支付入口', async ({ page }) => {
    await deleteBoundTestCards(page)

    await test.step('已登录打开充值页，套餐和余额可见', async () => {
      await openRechargePage(page)
      await expect(page).toHaveURL(/\/recharge/)
      await expect(page.locator('input[name="phone"]')).toHaveCount(0)

      const count = await packageButtons(page).count()
      expect(count, '充值页应至少有一个套餐').toBeGreaterThan(0)

      const balance = await readCoinBalance(page)
      expect(balance).toMatch(/^Coins:\s*[\d,]+$/)

      const total = await readTotalCoins(page)
      expect(total).toMatch(/Total Coins/)
      expect(total).toMatch(/Coins/)

      const rechargeButton = page.getByRole('button', { name: 'Recharge', exact: true })
      await expect(rechargeButton).toBeEnabled()
    })

    await test.step('换一个套餐，Total Coins 跟着变', async () => {
      const buttons = packageButtons(page)
      const count = await buttons.count()
      test.skip(count < 2, '只有一个套餐，无法检查切换套餐')

      const before = await readTotalCoins(page)
      await buttons.nth(1).click()
      await expect.poll(() => readTotalCoins(page), { timeout: 10_000 }).not.toBe(before)
    })

    await test.step('从钱包进入我的卡片', async () => {
      await gotoStable(page, '/me/assets')
      await expect(page.getByText('My Assets', { exact: true }).first()).toBeVisible({ timeout: 30_000 })
      await page.getByText('My Cards', { exact: true }).first().click()
      await expect.poll(() => new URL(page.url()).pathname, { timeout: 20_000 }).toMatch(/^\/me\/cards/)
      await expect(page.getByText('My Cards', { exact: true }).first()).toBeVisible()
    })

    await test.step('打开绑卡表单后关闭，不提交', async () => {
      await page.getByRole('button', { name: 'Link a Card', exact: true }).first().click()
      const heading = page.getByRole('heading', { name: 'Link a Card', exact: true })
      await expect(heading).toBeVisible({ timeout: 20_000 })

      const waffoCardNumber = page.getByPlaceholder('Card number')
      const nmiFirstName = page.getByText('First name', { exact: true })
      await expect(waffoCardNumber.or(nmiFirstName).first()).toBeVisible({ timeout: 30_000 })

      await closeCardForm(page, 'Link a Card')
    })

    await test.step('支付入口：有卡不扣款，没卡只打开绑卡或收银台', async () => {
      await openRechargePage(page)
      const rechargeButton = page.getByRole('button', { name: 'Recharge', exact: true })
      await expect(rechargeButton).toBeEnabled()

      if (await paymentMethodRow(page).isVisible()) {
        // 已绑卡时点 Recharge 会直接向这张卡扣款，这里只确认付款卡展示出来
        await expect(page.getByText(/\*\*\*\*\s*\d{4}/)).toBeVisible()
        return
      }

      await rechargeButton.click()

      const cardForm = page.locator('[data-e2e="card-form"]').filter({ visible: true }).first()
      const checkout = page.locator('iframe[title="Checkout"]').filter({ visible: true }).first()

      await expect(cardForm.or(checkout).first()).toBeVisible({ timeout: 30_000 })
      if (await cardForm.count()) {
        await closeCardForm(page)
      } else {
        await page.getByRole('button', { name: 'Close', exact: true }).click()
        await expect(checkout).toBeHidden({ timeout: 10_000 })
      }
    })
  })
})
