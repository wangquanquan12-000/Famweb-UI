import type { Page } from '@playwright/test'
import { expect } from '../../../support/fixtures'
import {
  HALL_DM_ID,
  mockHallApi,
  openConversationHall,
  parseRequestBody,
} from '../support'

/** 送礼弹窗的最小礼物 fixture（对应 chatApi.getGiftSets 的 gift_sets 结构） */
export const HALL_GIFT_FIXTURES = [
  { id: 'gift-rose', name: 'Rose', image: '/e2e-fixtures/rose.png', coins: 10, price: 10 },
  { id: 'gift-crown', name: 'Crown', image: '/e2e-fixtures/crown.png', coins: 100, price: 100 },
]

export interface MockHallGiftApiOptions {
  /** gift_sets 的首个礼物组；不传则用两件普通礼物 */
  gifts?: typeof HALL_GIFT_FIXTURES
  /** 送礼接口返回的余额；余额不足场景用 sendError */
  balance?: number
  /** 配置后送礼接口返回业务错误（如余额不足 6301） */
  sendError?: { code: number; message: string }
}

export interface HallGiftApiHandle {
  /** 已到达的 send_gift 请求体（按到达顺序） */
  sendGiftRequests: Array<Record<string, unknown>>
}

function ok(data: unknown) {
  return { result: 'ok', data }
}

/**
 * 大厅送礼依赖的外部接口 mock：
 * - 礼物列表来自启动时预加载的 gift store（GET gift_sets）
 * - 弹窗打开时拉余额与等级；发送走 send_gift
 * 需在 openGiftDialog 之前注册（先注册 catch-all，再注册具体端点）。
 */
export async function mockHallGiftApi(
  page: Page,
  options: MockHallGiftApiOptions = {},
): Promise<HallGiftApiHandle> {
  const { gifts = HALL_GIFT_FIXTURES, balance = 5_000, sendError } = options
  const handle: HallGiftApiHandle = { sendGiftRequests: [] }

  // 大厅基础 mock（含 catch-all）必须先注册
  await mockHallApi(page)

  await page.route('**/api/fapi/v1/dm/conversation/gift_sets/**', (route) =>
    route.fulfill({ json: ok({ gift_sets: [gifts], version: 1 }) }),
  )
  await page.route('**/api/fapi/v1/pay/account/accounts/**', (route) =>
    route.fulfill({ json: ok({ 5: { balance } }) }),
  )
  await page.route('**/api/fapi/v1/core/appuser/my_level/**', (route) =>
    route.fulfill({
      json: ok({ level: 1, valid_amount: 0, level_amount: 0, next_level_amount: 100 }),
    }),
  )
  await page.route('**/api/fapi/v1/dm/conversation/send_gift/**', (route) => {
    handle.sendGiftRequests.push(parseRequestBody(route))
    if (sendError) return route.fulfill({ json: { error: sendError } })
    return route.fulfill({
      json: ok({ message_id: 'e2e-gift-message', balance: balance - 10, level: 2, gift_info: {} }),
    })
  })

  return handle
}

/** 进入单聊大厅并点开送礼弹窗 */
export async function openGiftDialog(page: Page) {
  await openConversationHall(page, HALL_DM_ID)
  await page.locator('[title="Send gift"]').click()
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeVisible()
}
