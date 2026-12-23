import type { Page } from '@playwright/test'
import { test, expect } from '../support/fixtures'
import {
  TEST_CARD_LABEL,
  UNBOUND_MEMBER_AUTH_FILE,
  completeWaffoCashierPopup,
  deleteBoundTestCards,
  fillWaffoTestCard,
  hasUnboundMemberAuth,
  openRechargePage,
  parseCoinsBalance,
  readCoinBalance,
  readTotalCoins,
} from './recharge'

/**
 * 未绑卡账号：走充值流程会先进入绑卡，绑卡成功后立刻用这张卡扣款。
 * 如果这个号已经绑过卡，点 Recharge 会直接打开收银台。
 * 使用已保存的成员登录态。跑测试环境时用 E2E_MEMBER_AUTH_FILE 指向对应域名的登录态。
 * 测试卡：Waffo 5555 5555 5555 4444，有效期 12/30，CVC 100。
 * 固定卡只能绑一个账号；用例开始前清理当前账号，结束后兜底清理。
 *
 * 不 mock 接口。这一条会在测试环境真实绑卡并真实扣款。
 * 绑卡或已有卡之后如果弹出 Waffo 收银台，要在收银台点 Pay，扣款才会完成。
 */

test.use({
  storageState: hasUnboundMemberAuth() ? UNBOUND_MEMBER_AUTH_FILE : { cookies: [], origins: [] },
})

function findCashierPopup(page: Page): Page | undefined {
  return page.context().pages().find(
    (candidate) => candidate !== page && candidate.url().includes('cashier-sandbox.waffo.com'),
  )
}

test.describe('未绑卡账号的绑卡与扣款', () => {
  test.beforeEach(() => {
    test.skip(!hasUnboundMemberAuth(), '没有成员登录态 e2e/.auth/member-18284853162.json，跳过')
  })

  test('充值时先绑 Waffo 测试卡，再完成扣款', async ({ page }) => {
    test.setTimeout(240_000)

    try {
    await deleteBoundTestCards(page)
    let balanceBefore = 0
    let expectedIncrease = 0

    await test.step('打开充值页', async () => {
      await openRechargePage(page)
      await expect(page.locator('input[name="phone"]')).toHaveCount(0)
      balanceBefore = parseCoinsBalance(await readCoinBalance(page))

      const totalText = await readTotalCoins(page)
      const totalMatch = totalText.match(/([\d,]+)\s*Coins/)
      expectedIncrease = totalMatch ? Number(totalMatch[1].replace(/,/g, '')) : 0
    })

    await test.step('点 Recharge；没绑卡就先填 Waffo 测试卡，有收银台就点 Pay', async () => {
      const popupPromise = page.context().waitForEvent('page', { timeout: 90_000 }).catch(() => null)
      await page.getByRole('button', { name: 'Recharge', exact: true }).click()

      const bindHeading = page.getByRole('heading', { name: 'Pay with Card', exact: true })
      const deadline = Date.now() + 30_000
      let bindVisible = false
      while (Date.now() < deadline) {
        if (await bindHeading.isVisible().catch(() => false)) {
          bindVisible = true
          break
        }
        if (findCashierPopup(page)) break
        await page.waitForTimeout(500)
      }

      if (bindVisible) {
        await fillWaffoTestCard(page)
        const submit = page.getByRole('button', { name: 'Pay with Card', exact: true })
        await expect(submit).toBeEnabled({ timeout: 15_000 })
        await submit.click()
      }

      let popup = findCashierPopup(page)
      if (!popup) {
        popup = (await popupPromise) ?? undefined
      }
      if (popup && !popup.url().includes('cashier-sandbox.waffo.com')) {
        await popup.waitForURL(/cashier-sandbox\.waffo\.com/, { timeout: 30_000 }).catch(() => undefined)
      }
      if (popup && popup.url().includes('cashier-sandbox.waffo.com')) {
        await completeWaffoCashierPopup(popup)
      }
    })

    await test.step('扣款后金币余额增加', async () => {
      await expect
        .poll(
          async () => {
            const rejected = page.getByText(/This card cannot be used\.|Recharge Failed|Payment failed/)
            if (await rejected.first().isVisible().catch(() => false)) {
              return `failed:${(await rejected.first().innerText()).trim()}`
            }
            let now = parseCoinsBalance(await readCoinBalance(page))
            if (now > balanceBefore) return 'paid'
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
      expect(balanceAfter, `扣款前 ${balanceBefore}，扣款后 ${balanceAfter}`).toBeGreaterThan(balanceBefore)
    })

    await test.step('我的卡片页能看到测试卡', async () => {
      await page.goto('/me/cards', { waitUntil: 'domcontentloaded' })
      await expect(page.getByText('My Cards', { exact: true }).first()).toBeVisible({ timeout: 30_000 })
      await expect(page.getByText(TEST_CARD_LABEL)).toBeVisible({ timeout: 30_000 })
    })
    } finally {
      await deleteBoundTestCards(page)
    }
  })
})
