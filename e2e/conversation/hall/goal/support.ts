import type { Page } from '@playwright/test'
import { expect } from '../../../support/fixtures'
import { mockOwnerHallApi, openMoreMenu, openOwnerHallPage } from '../support'

export interface GoalFixture {
  goal_id: string
  description: string
  current_coin: number
  target_coin: number
}

export interface MockHallGoalApiOptions {
  /** 会话详情里已有的目标（用于上限 / 横幅用例） */
  goal?: GoalFixture | null
  /** 配置后创建接口返回业务错误 */
  createError?: { code: number; message: string }
}

export interface HallGoalApiHandle {
  /** 已到达的 goal/create 请求体 */
  createRequests: Array<Record<string, unknown>>
  /** 已到达的 goal/update 请求体 */
  updateRequests: Array<Record<string, unknown>>
  /** 已到达的 goal/delete 请求体 */
  deleteRequests: Array<Record<string, unknown>>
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

/** 注册群主大厅 + 目标接口 mock；需在打开弹窗前调用 */
export async function mockHallGoalApi(
  page: Page,
  options: MockHallGoalApiOptions = {},
): Promise<HallGoalApiHandle> {
  const { goal = null, createError } = options
  const handle: HallGoalApiHandle = {
    createRequests: [],
    updateRequests: [],
    deleteRequests: [],
  }

  await mockOwnerHallApi(page, { detailExtra: { goal_data: goal } })

  await page.route('**/api/fapi/v1/dm/conversation/goal/create/**', (route) => {
    handle.createRequests.push(parseBody(route))
    if (createError) return route.fulfill({ json: { error: createError } })
    return route.fulfill({ json: ok({ goal_id: 'e2e-new-goal' }) })
  })
  await page.route('**/api/fapi/v1/dm/conversation/goal/update/**', (route) => {
    handle.updateRequests.push(parseBody(route))
    return route.fulfill({ json: ok({}) })
  })
  await page.route('**/api/fapi/v1/dm/conversation/goal/delete/**', (route) => {
    handle.deleteRequests.push(parseBody(route))
    return route.fulfill({ json: ok({}) })
  })

  return handle
}

/** 从群主大厅的 More 菜单打开创建目标弹窗 */
export async function openGoalDialog(page: Page) {
  await openOwnerHallPage(page)
  const menu = await openMoreMenu(page)
  await menu.getByRole('menuitem', { name: 'Goal' }).click()
  await expect(page.getByRole('heading', { name: 'Create Group Goal' })).toBeVisible()
}
