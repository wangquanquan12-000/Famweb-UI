import { test, expect } from '../support/fixtures'
import { AUTH_FILE, hasSavedAuthState } from '../support/env'
import {
  bindTestCard,
  completeWaffoCashierPopup,
  deleteBoundTestCards,
  openRechargePage,
  parseCoinsBalance,
  paymentMethodRow,
  readCoinBalance,
  readTotalCoins,
} from './recharge'

/**
 * 已绑卡的群主号：点 Recharge 会直接扣已保存的卡。
 * 用已保存登录态 e2e/.auth/user.json（+86 18284853161）。
 * 不 mock。测试环境真实扣款。
 */

test.use({ storageState: hasSavedAuthState() ? AUTH_FILE : { cookies: [], origins: [] } })

test.describe('已绑卡账号的真实扣款', () => {
  test.beforeEach(() => {
    test.skip(!hasSavedAuthState(), '没有已保存的登录态，跳过')
  })

  test('已有卡时点 Recharge，金币余额增加', async ({ page }) => {
    test.setTimeout(180_000)

    try {
    await deleteBoundTestCards(page)
    await bindTestCard(page)
    await openRechargePage(page)
    await expect(paymentMethodRow(page)).toBeVisible({ timeout: 20_000 })
    await expect(page.getByText(/\*\*\*\*\s*\d{4}/)).toBeVisible()

    const balanceBefore = parseCoinsBalance(await readCoinBalance(page))
    const totalText = await readTotalCoins(page)
    const totalMatch = totalText.match(/([\d,]+)\s*Coins/)
    const expectedIncrease = totalMatch ? Number(totalMatch[1].replace(/,/g, '')) : 0

    const popupPromise = page.context().waitForEvent('page', { timeout: 30_000 })
    await page.getByRole('button', { name: 'Recharge', exact: true }).click()
    const popup = await popupPromise
    await completeWaffoCashierPopup(popup)

    await expect
      .poll(
        async () => {
          const rejected = page.getByText(/This card cannot be used\.|Recharge Failed|Payment failed/)
          if (await rejected.first().isVisible().catch(() => false)) {
            return `failed:${(await rejected.first().innerText()).trim()}`
          }
          let now = parseCoinsBalance(await readCoinBalance(page))
          if (now > balanceBefore) return 'paid'
          // 收银台成功页的 Done 会跳到已部署的测试站，本地 localhost 收不到回跳通知，页面上的余额不会自己刷新。
          await page.reload({ waitUntil: 'domcontentloaded' })
          await expect(page.getByText(/Coins:\s*[\d,]+/)).toBeVisible({ timeout: 20_000 })
          now = parseCoinsBalance(await readCoinBalance(page))
          if (now > balanceBefore) return 'paid'
          return 'waiting'
        },
        { timeout: 120_000, intervals: [1_000, 2_000, 3_000] },
      )
      .toBe('paid')

    const balanceAfter = parseCoinsBalance(await readCoinBalance(page))
    expect(balanceAfter).toBeGreaterThan(balanceBefore)
    } finally {
      await deleteBoundTestCards(page)
    }
  })
})
