import { test, expect } from '../support/fixtures'
import { openConversationList } from '../conversation/support'
import {
  goToPlusPlans,
  mockPlusApi,
  openPlusFromSelfProfile,
} from './support'

/**
 * Plus 订阅弹窗
 *
 * 入口：会话列表左下自己头像 → 资料弹窗 Plus 图标。
 * 覆盖：弹窗首屏、套餐加载与切换、已订阅 / 不可订阅状态、
 * 使用已绑定银行卡下单（createSubscribe 请求体 + 成功提示）。
 */

test.describe('Plus 订阅弹窗', () => {
  test('从自己资料弹窗打开 Plus，Next 进入套餐页并加载套餐', async ({ page }) => {
    const api = await mockPlusApi(page)
    await openConversationList(page)
    await openPlusFromSelfProfile(page)

    await expect.poll(() => api.vipMeRequests).toBeGreaterThan(0)
    await goToPlusPlans(page)

    await expect.poll(() => api.planRequests).toBeGreaterThan(0)
    await expect(page.getByText('$9.99 / month', { exact: true })).toBeVisible()
    await expect(page.getByText('$99.99 / year', { exact: true })).toBeVisible()
  })

  test('切换年付套餐后 Subscribe 按钮文案随套餐更新', async ({ page }) => {
    await mockPlusApi(page)
    await openConversationList(page)
    await openPlusFromSelfProfile(page)
    await goToPlusPlans(page)

    const subscribe = page.getByRole('button', { name: 'Subscribe for $9.99 / month' })
    await expect(subscribe).toBeVisible()
    await page.getByRole('button', { name: /Annual/ }).click()

    await expect(
      page.getByRole('button', { name: 'Subscribe for $99.99 / year' }),
    ).toBeVisible()
  })

  test('已订阅用户展示到期信息与 Manage your Subscription，不再有 Next', async ({ page }) => {
    await mockPlusApi(page, {
      vipMe: { is_vip: 1, start_ts: 1_700_000_000, end_ts: 1_800_000_000, auto_renew: false },
    })
    await openConversationList(page)
    await openPlusFromSelfProfile(page)

    await expect(page.getByText(/Plus since/)).toBeVisible()
    await expect(page.getByText('Manage your Subscription')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Next', exact: true })).toHaveCount(0)
  })

  test('can_subscribe=0 时提示当前不可订阅且按钮禁用', async ({ page }) => {
    const api = await mockPlusApi(page, {
      plansMeta: {
        can_subscribe: 0,
        authorization_version: 'auth-e2e-v1',
        card_channel: 'waffo',
      },
    })
    await openConversationList(page)
    await openPlusFromSelfProfile(page)
    await goToPlusPlans(page)

    await expect(page.getByText('Subscription is not available right now.')).toBeVisible()
    const cta = page.getByRole('button', { name: /Subscribe for/ })
    await expect(cta).toBeDisabled()
    expect(api.subscribeRequests).toHaveLength(0)
  })

  test('用已绑定银行卡订阅成功，提交 plan/payment_key/authorization_version', async ({ page }) => {
    const api = await mockPlusApi(page)
    await openConversationList(page)
    await openPlusFromSelfProfile(page)
    await goToPlusPlans(page)

    await page.getByRole('button', { name: 'Subscribe for $9.99 / month' }).click()

    await expect.poll(() => api.cardListRequests).toBeGreaterThan(0)
    await expect.poll(() => api.subscribeRequests.length).toBe(1)
    expect(api.subscribeRequests[0]).toMatchObject({
      plan_id: 'plan-month',
      payment_key_id: 'pk-e2e-1',
      authorization_version: 'auth-e2e-v1',
      expected_amount: '9.99',
      client_request_id: expect.any(String),
    })
    await expect(page.getByText('Subscribe Success')).toBeVisible()
  })
})
