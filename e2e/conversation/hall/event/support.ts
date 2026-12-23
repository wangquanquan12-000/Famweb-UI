import type { Page } from '@playwright/test'
import { expect } from '../../../support/fixtures'
import { mockOwnerHallApi, openMoreMenu, openOwnerHallPage } from '../support'

export interface EventFixture {
  event_id: string
  name: string
  des?: string
  event_ts: number
  is_interest?: number
  owner_is_interest?: number
}

export interface MockHallEventApiOptions {
  /** 会话详情里已有的事件（用于上限 / banner 用例） */
  events?: EventFixture[]
  /** 单次最多事件数，默认 3 */
  eventMaxNum?: number
  /** 配置后创建接口返回业务错误 */
  createError?: { code: number; message: string }
}

export interface HallEventApiHandle {
  /** 已到达的 event/create 请求体 */
  createRequests: Array<Record<string, unknown>>
  /** 已到达的 event/interest 请求体 */
  interestRequests: Array<Record<string, unknown>>
}

function ok(data: unknown) {
  return { result: 'ok', data }
}

function parseBody(route: { request(): { postData(): string | null } }) {
  const raw = route.request().postData() ?? ''
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>
  } catch {
    // 签名接口发 form-urlencoded
  }
  const out: Record<string, unknown> = {}
  new URLSearchParams(raw).forEach((value, key) => {
    out[key] = value
  })
  return out
}

/** 注册群主大厅 + 事件接口 mock；需要在 openEventDialog 前调用 */
export async function mockHallEventApi(
  page: Page,
  options: MockHallEventApiOptions = {},
): Promise<HallEventApiHandle> {
  const { events = [], eventMaxNum = 3, createError } = options
  const handle: HallEventApiHandle = { createRequests: [], interestRequests: [] }

  await mockOwnerHallApi(page, {
    detailExtra: {
      event_data_list: events,
      event_data_list_max_num: eventMaxNum,
    },
  })

  await page.route('**/api/fapi/v1/dm/conversation/event/create/**', (route) => {
    handle.createRequests.push(parseBody(route))
    if (createError) return route.fulfill({ json: { error: createError } })
    return route.fulfill({ json: ok({ event_id: 'e2e-new-event' }) })
  })
  await page.route('**/api/fapi/v1/dm/conversation/event/interest/**', (route) => {
    handle.interestRequests.push(parseBody(route))
    return route.fulfill({ json: ok({}) })
  })
  await page.route('**/api/fapi/v1/dm/conversation/event/update/**', (route) => {
    handle.createRequests.push(parseBody(route))
    return route.fulfill({ json: ok({}) })
  })

  return handle
}

/** 从群主大厅的 More 菜单打开创建事件弹窗 */
export async function openEventDialog(page: Page) {
  await openOwnerHallPage(page)
  const menu = await openMoreMenu(page)
  await menu.getByRole('menuitem', { name: 'Event' }).click()
  await expect(page.getByRole('heading', { name: 'Create Event' })).toBeVisible()
}
