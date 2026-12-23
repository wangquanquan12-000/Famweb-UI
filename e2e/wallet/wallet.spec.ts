import { expect, test } from '../support/fixtures'
import { AUTH_FILE, hasSavedAuthState } from '../support/env'
import { hideDevOverlays } from '../live/live'
import { parseCoinsBalance, readCoinBalance } from '../recharge/recharge'
import {
  CARD_PAYMENT_KEY_ID,
  RECHARGE_PRODUCT_ID,
  expectWalletRequest,
  mockWalletApis,
  type WalletState,
} from './wallet'

/** 钱包四个功能：全部 mock mutation，不真实转账/充值/提现/兑换。 */

test.describe('钱包：Send / Recharge / Withdraw / Exchange', () => {
  test.use({ storageState: hasSavedAuthState() ? AUTH_FILE : { cookies: [], origins: [] } })

  let state: WalletState

  test.beforeEach(async ({ page }) => {
    test.setTimeout(45_000)
    test.skip(!hasSavedAuthState(), '没有已保存的登录态，跳过')
    state = { coins: 1000, cash: 500, requests: [] }
    await mockWalletApis(page, state)
    await page.goto('/me/assets', { waitUntil: 'domcontentloaded' })
    await hideDevOverlays(page)
    await expect(page.locator('[data-e2e="wallet-coins-balance"]').first()).toBeVisible({ timeout: 20_000 })
  })

  test('Send to Friend：提交金币并进入成功结果页', async ({ page }) => {
    await page.locator('[data-e2e="wallet-send-friend"]').click()

    const selectDialog = page.locator('[data-e2e-dialog="select-friend"]').filter({ visible: true }).first()
    await expect(selectDialog).toBeVisible({ timeout: 15_000 })
    const friend = selectDialog.locator('[data-e2e="select-friend-item"]').filter({ visible: true }).first()
    await expect(friend).toBeVisible({ timeout: 15_000 })
    const friendId = await friend.getAttribute('data-e2e-user-id')
    expect(friendId, '好友项应有 user id').toBeTruthy()
    await friend.click()

    const sendDialog = page.locator('[data-e2e-dialog="send-coins"]').filter({ visible: true }).first()
    await expect(sendDialog).toBeVisible({ timeout: 10_000 })
    await sendDialog.locator('[data-e2e-input="send-coins-amount"]').fill('100')
    await sendDialog.locator('[data-e2e-button="send-coins-submit"]').click()

    const request = expectWalletRequest(state, '/v1/pay/tips/send_coins/')
    expect(request.body.recipient_id).toBe(friendId)
    expect(String(request.body.amount)).toBe('100')
    expect(request.body.seq_num).toBeTruthy()

    await expect(page.getByText('Sent 100 Coins Successfully', { exact: true })).toBeVisible({ timeout: 10_000 })
    await expect(page.locator('[data-e2e="wallet-coins-balance"]').first()).toHaveAttribute(
      'data-e2e-value',
      '900',
    )
  })

  test('Recharge：选择套餐后用卡支付，校验 payload', async ({ page }) => {
    await page.locator('[data-e2e="wallet-recharge"]').click()

    const packageButton = page.locator(`[data-e2e="recharge-package"][data-e2e-product-id="${RECHARGE_PRODUCT_ID}"]`)
    await expect(packageButton).toBeVisible({ timeout: 20_000 })
    await packageButton.click()
    await page.locator('[data-e2e-button="recharge-submit"]').click()

    const request = expectWalletRequest(state, '/v1/pay/charge/waffo/pay_with_card/')
    expect(request.body.product_id).toBe(RECHARGE_PRODUCT_ID)
    expect(request.body.payment_key_id).toBe(CARD_PAYMENT_KEY_ID)
    expect(String(request.body.source)).toBe('8')

    await expect(page.getByText('Recharge Failed', { exact: true })).toHaveCount(0)
    await expect
      .poll(async () => parseCoinsBalance(await readCoinBalance(page)), { timeout: 15_000 })
      .toBe(1100)
  })

  test('Withdraw：PayPal 提交提现并显示成功结果', async ({ page }) => {
    await page.locator('[data-e2e="wallet-withdraw"]').click()

    const channel = page.locator('[data-e2e="withdraw-channel-paypal"]')
    await expect(channel).toBeVisible({ timeout: 20_000 })
    await channel.click()

    const gotIt = page.locator('[data-e2e-button="withdraw-instructions-got-it"]').filter({ visible: true }).first()
    // 说明弹窗是异步挂载的，必须等它出现后再关，否则会遮住 Submit。
    await expect(gotIt).toBeVisible({ timeout: 10_000 }).catch(() => {})
    if (await gotIt.isVisible().catch(() => false)) {
      // WebKit 下按钮可能在 viewport 外，DOM click 更稳定。
      await gotIt.evaluate((el) => (el as HTMLElement).click())
      await expect(gotIt).toBeHidden({ timeout: 5_000 })
    }

    await page.locator('[data-e2e-input="withdraw-balance"]').fill('100')
    await page.locator('[data-e2e-input="withdraw-account"]').fill('e2e@example.com')
    const submit = page.locator('[data-e2e-button="withdraw-submit"]')
    await expect(submit).toBeEnabled({ timeout: 10_000 })
    await submit.click()

    const request = expectWalletRequest(state, '/v1/pay/payment/withdraw/')
    expect(request.body.channel_type).toBe('paypal')
    expect(String(request.body.withdraw_balance)).toBe('100')
    expect(request.body.paypal_account).toBe('e2e@example.com')

    const success = page.locator('[data-e2e="success-result"][data-e2e-title="Submitted Successfully"]')
    await expect(success).toBeVisible({ timeout: 15_000 })
  })

  test('Exchange Coins：选择产品兑换后更新余额', async ({ page }) => {
    await page.locator('[data-e2e="wallet-exchange-coins"]').click()

    const product = page.locator('[data-e2e="charge-product"]').filter({ visible: true }).first()
    await expect(product).toBeVisible({ timeout: 15_000 })
    const productId = await product.getAttribute('data-e2e-product-id')
    expect(productId, '兑换产品应有 product id').toBeTruthy()
    await product.click()
    await page.locator('[data-e2e-button="charge-submit"]').click()

    const request = expectWalletRequest(state, '/v1/pay/charge/balance_recharge/')
    expect(String(request.body.product_id)).toBe(productId)

    await expect(page.getByText('50 Coins have been recharged successfully.', { exact: true })).toBeVisible({
      timeout: 10_000,
    })
    await expect(page.locator('[data-e2e="wallet-coins-balance"]').first()).toHaveAttribute(
      'data-e2e-value',
      '1050',
    )
  })
})
