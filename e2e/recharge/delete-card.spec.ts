import { test, expect } from '../support/fixtures'
import {
  TEST_CARD_LABEL,
  UNBOUND_MEMBER_AUTH_FILE,
  bindTestCard,
  deleteBoundTestCards,
  hasUnboundMemberAuth,
} from './recharge'

/**
 * 成员号在 /me/cards 删除已绑的卡。
 * 跑测试环境时用 E2E_MEMBER_AUTH_FILE 指向对应域名的登录态。
 * 不 mock。删除后这个号再走充值，会重新进入绑卡。
 */

test.use({
  storageState: hasUnboundMemberAuth() ? UNBOUND_MEMBER_AUTH_FILE : { cookies: [], origins: [] },
})

test.describe('我的卡片删除卡', () => {
  test.beforeEach(() => {
    test.skip(!hasUnboundMemberAuth(), '没有成员登录态，跳过')
  })

  test('在 /me/cards 删除已绑的测试卡', async ({ page }) => {
    test.setTimeout(120_000)

    try {
    await deleteBoundTestCards(page)
    await bindTestCard(page)

    const cardNumber = page.getByText(TEST_CARD_LABEL)
    await expect(cardNumber.first()).toBeVisible({ timeout: 30_000 })

    const cardTile = cardNumber.first().locator('xpath=ancestor::div[.//button][1]')
    await cardTile.getByRole('button').click()

    const removeInMenu = page.getByRole('button', { name: 'Remove Card', exact: true })
    await expect(removeInMenu.first()).toBeVisible({ timeout: 10_000 })
    await removeInMenu.first().click()

    await expect(page.getByText('Are you sure?', { exact: true })).toBeVisible({ timeout: 10_000 })
    const confirmRemove = page.getByRole('button', { name: 'Remove Card', exact: true })
    await expect(confirmRemove.last()).toBeVisible({ timeout: 10_000 })
    await confirmRemove.last().click()

    await expect(page.getByText('No card yet.', { exact: true })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText(TEST_CARD_LABEL)).toHaveCount(0)
    } finally {
      await deleteBoundTestCards(page)
    }
  })
})
