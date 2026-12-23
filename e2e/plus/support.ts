import type { Page, Route } from '@playwright/test'
import { expect } from '../support/fixtures'
import { E2E_USER_ID, mockConversationApi } from '../conversation/support'

/** Plus 订阅弹窗接口 mock：VIP 状态、套餐、银行卡、订阅下单 */

export interface MockPlusApiOptions {
  vipMe?: Record<string, unknown>
  plans?: Array<Record<string, unknown>>
  plansMeta?: Record<string, unknown>
  /** 已绑定银行卡；空数组会走绑卡弹窗 */
  cards?: Array<Record<string, unknown>>
  /** 下单接口返回；默认立即成功 */
  subscribeResult?: Record<string, unknown>
}

export interface PlusApiHandle {
  vipMeRequests: number
  planRequests: number
  cardListRequests: number
  subscribeRequests: Array<Record<string, unknown>>
}

export const DEFAULT_PLANS = [
  {
    plan_id: 'plan-month',
    name: 'Plus Monthly',
    amount: '9.99',
    currency: 'USD',
    billing_cycle: 1,
  },
  {
    plan_id: 'plan-year',
    name: 'Plus Annual',
    amount: '99.99',
    currency: 'USD',
    billing_cycle: 2,
  },
]

function ok(data: unknown) {
  return { result: 'ok', data }
}

export function parsePlusBody(route: Route): Record<string, unknown> {
  const raw = route.request().postData() ?? ''
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object') return parsed
  } catch {
    // 签名接口走表单
  }
  const out: Record<string, unknown> = {}
  new URLSearchParams(raw).forEach((value, key) => {
    out[key] = value
  })
  return out
}

export async function mockPlusApi(
  page: Page,
  options: MockPlusApiOptions = {},
): Promise<PlusApiHandle> {
  const {
    vipMe = { is_vip: 0 },
    plans = DEFAULT_PLANS,
    plansMeta = {
      can_subscribe: 1,
      authorization_version: 'auth-e2e-v1',
      card_channel: 'waffo',
    },
    cards = [{ payment_key_id: 'pk-e2e-1', is_default: 1, brand: 'visa', last4: '4242' }],
    subscribeResult = { payment_request_id: 'pr-e2e-1', state: 2, amount: '9.99' },
  } = options
  const handle: PlusApiHandle = {
    vipMeRequests: 0,
    planRequests: 0,
    cardListRequests: 0,
    subscribeRequests: [],
  }

  await mockConversationApi(page)

  // 自己资料弹窗的 Plus 入口：isOwnProfile 由 user_detail 的 id 决定
  await page.route('**/api/fapi/v1/core/appuser/user_detail/**', (route) =>
    route.fulfill({
      json: ok({
        id: E2E_USER_ID,
        user_id: E2E_USER_ID,
        nickname: 'E2E User',
        user_name: 'e2e_user',
        portrait: '',
        is_vip: Number(vipMe.is_vip ?? 0),
      }),
    }),
  )

  await page.route('**/api/fapi/v1/pay/vip/me/**', (route) => {
    handle.vipMeRequests += 1
    return route.fulfill({ json: ok(vipMe) })
  })
  await page.route('**/api/fapi/v1/pay/vip/plans/**', (route) => {
    handle.planRequests += 1
    return route.fulfill({ json: ok({ data: plans, data_ext: plansMeta }) })
  })
  await page.route('**/api/fapi/v1/pay/charge/waffo/card/list/**', (route) => {
    handle.cardListRequests += 1
    return route.fulfill({ json: ok(cards) })
  })

  // 先注册宽匹配（下单），再注册子路径（轮询/订单）覆盖它
  await page.route('**/api/fapi/v1/pay/vip/subscribe/**', (route) => {
    handle.subscribeRequests.push(parsePlusBody(route))
    return route.fulfill({ json: ok(subscribeResult) })
  })
  await page.route('**/api/fapi/v1/pay/vip/subscribe/result/**', (route) =>
    route.fulfill({ json: ok({ state: 1 }) }),
  )
  await page.route('**/api/fapi/v1/pay/vip/subscription/orders/**', (route) =>
    route.fulfill({ json: ok({ list: [], subscription: null }) }),
  )

  return handle
}

/** 会话列表：点头像打开自己资料 → 点 Plus 图标打开订阅弹窗 */
export async function openPlusFromSelfProfile(page: Page) {
  await page.getByRole('button', { name: 'E2E User', exact: true }).click()
  const plusButton = page.getByRole('button', { name: 'Plus', exact: true })
  await expect(plusButton).toBeVisible()
  await plusButton.click()
  await expect(page.getByRole('img', { name: 'Fambase Plus' })).toBeVisible()
}

/** Plus 弹窗第一步点 Next 进入套餐页 */
export async function goToPlusPlans(page: Page) {
  await page.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(page.getByText('Monthly', { exact: true })).toBeVisible()
  await expect(page.getByText('Annual', { exact: true })).toBeVisible()
}
