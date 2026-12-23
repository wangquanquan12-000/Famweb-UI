import type { Page, Route } from '@playwright/test'
import { expect } from '../support/fixtures'
import { getE2EDeviceId } from '../support/env'

/**
 * 会话列表用例的公共支撑：
 * - 登录态种子：直接写 zustand persist blob（token + user.id），不依赖登录接口 / Turnstile。
 * - 接口 mock：拦截 /api/fapi/**（在先注册的 catch-all 上覆盖具体端点，Playwright 后注册优先）。
 * - 固定会话数据 + 行定位/顺序断言辅助。
 * 只影响测试浏览器与网络，不改应用行为。
 */

export const E2E_USER_ID = 'e2e-user-1'

/** 秒级时间戳基数（10 位，timetokenToSecondsForStorage 原样保留） */
const BASE_TS = 1_700_000_000

export type SessionFixture = Record<string, unknown> & { id: string }
export type TagFixture = { tag_id: string; name: string; conversation_ids: string[] }
export type FriendFixture = { user_id: string; nickname: string; user_name: string; portrait?: string }

/**
 * 排序预期（sortSessionsByPinAndTime：置顶 official desc/time desc，其后 time desc）：
 * night(置顶) → alice → admin → live → bob → mine → mod → store
 */
export const SESSION_FIXTURES: SessionFixture[] = [
  {
    id: 'e2e-g-night',
    type: 2,
    group_name: 'Night Owls',
    member_count: 12,
    last_message_content: 'Good night all',
    last_message_timestamp: BASE_TS + 3100,
    pin: 1,
    unread_count: 3,
  },
  {
    id: 'e2e-dm-alice',
    type: 1,
    last_message_content: 'See you tomorrow',
    last_message_timestamp: BASE_TS + 7000,
    unread_count: 5,
    recipients: [{ id: 'e2e-alice', nickname: 'Alice', user_name: 'alice01', portrait: '' }],
  },
  {
    id: 'e2e-g-admin',
    type: 2,
    group_name: 'Admin Room',
    member_count: 8,
    last_message_content: 'Weekly report',
    last_message_timestamp: BASE_TS + 6000,
    unread_count: 0,
    being_at: 1,
    user_role: 3,
  },
  {
    id: 'e2e-g-live',
    type: 2,
    group_name: 'Live Stage',
    member_count: 30,
    last_message_content: 'Live started',
    last_message_timestamp: BASE_TS + 5000,
    has_live: 1,
  },
  {
    id: 'e2e-dm-bob',
    type: 1,
    last_message_content: 'Ping',
    last_message_timestamp: BASE_TS + 4000,
    unread_count: 2,
    mute: 1,
    recipients: [{ id: 'e2e-bob', nickname: 'Bob', user_name: 'bob01', portrait: '' }],
  },
  {
    id: 'e2e-g-mine',
    type: 2,
    group_name: 'My Studio',
    member_count: 5,
    last_message_content: 'Welcome',
    last_message_timestamp: BASE_TS + 2500,
    owner_id: E2E_USER_ID,
    web_accessible: 0,
    web_access_enable: 0,
  },
  {
    id: 'e2e-g-mod',
    type: 2,
    group_name: 'Mod Room',
    member_count: 6,
    last_message_content: 'Queue cleared',
    last_message_timestamp: BASE_TS + 2000,
    user_role: 2,
  },
  {
    id: 'e2e-g-store',
    type: 4,
    group_name: 'Store Helper',
    last_message_content: 'Order #42 shipped',
    last_message_timestamp: BASE_TS + 1500,
  },
]

export const ALL_SESSION_IDS = [
  'e2e-g-night',
  'e2e-dm-alice',
  'e2e-g-admin',
  'e2e-g-live',
  'e2e-dm-bob',
  'e2e-g-mine',
  'e2e-g-mod',
  'e2e-g-store',
]

export const TAG_FIXTURES: TagFixture[] = [
  { tag_id: 't-besties', name: 'Besties', conversation_ids: ['e2e-dm-alice'] },
]

export const FRIEND_FIXTURES: FriendFixture[] = [
  { user_id: 'e2e-frank', nickname: 'Frank Friend', user_name: 'frank01', portrait: '' },
]

export interface MockConversationApiOptions {
  sessions?: SessionFixture[]
  tags?: TagFixture[]
  friends?: FriendFixture[]
}

function ok(data: unknown) {
  return { result: 'ok', data }
}

function conversationIdFromPostBody(route: Route) {
  try {
    return String(JSON.parse(route.request().postData() || '{}')?.conversation_id || '')
  } catch {
    return ''
  }
}

export interface MockConversationApiHandle {
  /** 列表接口已响应的次数（含 socket 连接成功触发的同步） */
  listResponseCount: () => number
  /** 等启动阶段列表刷新落定：至少 min 次响应后，再留一拍给应用落库 / setSessions */
  waitForListRefresh: (min?: number) => Promise<void>
}

/**
 * 先注册 catch-all，再注册具体端点：Playwright 后注册的路由优先匹配。
 * mock 是有状态的：置顶/取消置顶、进入会话已读都会更新内存数据，
 * 列表刷新（socket 同步、静默 reload 等）返回更新后的状态，
 * 和真实后端一致，避免固定 fixture 把刚做的操作覆盖回去。
 */
export async function mockConversationApi(
  page: Page,
  options: MockConversationApiOptions = {},
): Promise<MockConversationApiHandle> {
  const {
    sessions = SESSION_FIXTURES,
    tags = TAG_FIXTURES,
    friends = FRIEND_FIXTURES,
  } = options

  const list = sessions.map((s) => ({ ...s }))
  const readConversationIds = new Set<string>()
  let listResponseCount = 0

  await page.route('**/api/fapi/**', (route) => route.fulfill({ json: ok({}) }))
  await page.route('**/api/fapi/v1/dm/conversation/list/**', (route) => {
    listResponseCount += 1
    return route.fulfill({
      json: ok({
        conversation_list: list.map((s) =>
          readConversationIds.has(s.id) ? { ...s, unread_count: 0, being_at: false } : s,
        ),
      }),
    })
  })
  await page.route('**/api/fapi/v1/dm/conversation/tag/list/**', (route) =>
    route.fulfill({ json: ok({ tag_list: tags }) }),
  )
  await page.route('**/api/fapi/v1/core/sociallink/friends/**', (route) =>
    route.fulfill({ json: ok({ user_list: friends }) }),
  )
  await page.route('**/api/fapi/v1/dm/conversation/pin/**', (route) => {
    const target = list.find((s) => s.id === conversationIdFromPostBody(route))
    if (target) {
      target.pin = 1
      target.last_message_timestamp = Math.floor(Date.now() / 1000)
    }
    return route.fulfill({ json: ok({}) })
  })
  await page.route('**/api/fapi/v1/dm/conversation/unpin/**', (route) => {
    const target = list.find((s) => s.id === conversationIdFromPostBody(route))
    if (target) target.pin = 0
    return route.fulfill({ json: ok({}) })
  })
  // 进入会话会拉详情：视为已读，后续列表刷新带回 unread 0
  await page.route('**/api/fapi/v1/dm/conversation/detail/**', (route) => {
    const conversationId = new URL(route.request().url()).searchParams.get('id')
    if (conversationId) readConversationIds.add(conversationId)
    return route.fulfill({ json: ok({}) })
  })

  return {
    listResponseCount: () => listResponseCount,
    waitForListRefresh: async (min = 2) => {
      const deadline = Date.now() + 5_000
      while (listResponseCount < min && Date.now() < deadline) {
        await page.waitForTimeout(100)
      }
      // 响应到达后应用还要做已读同步 / 落库再 setSessions，留一拍
      await page.waitForTimeout(400)
    },
  }
}

/**
 * 写入登录态：首页脚本执行前把 zustand persist blob 放进 localStorage。
 * token + user.id 都有值时 bootAuthSession 不会调 restoreAuth、也不会跳登录页。
 */
export async function seedConversationAuth(
  page: Page,
  options: { avatar?: string } = {},
) {
  await page.addInitScript(
    ({ authStorageKey, userId, deviceId, avatar }) => {
      try {
        localStorage.setItem(
          authStorageKey,
          JSON.stringify({
            state: {
              token: 'e2e-token',
              refreshToken: 'e2e-refresh-token',
              user: {
                id: userId,
                username: 'e2e_user',
                fullname: 'E2E User',
                ...(avatar ? { avatar, portrait: avatar } : {}),
              },
              isAuthenticated: true,
              deviceId,
              accounts: [],
              devices: [],
            },
            version: 0,
          }),
        )
        localStorage.setItem('fambase-login-user-id', userId)
      } catch {
        // 存储不可用时忽略
      }
    },
    {
      authStorageKey: 'fambase-auth-storage',
      userId: E2E_USER_ID,
      deviceId: getE2EDeviceId(),
      avatar: options.avatar ?? '',
    },
  )
}

export async function openConversationList(
  page: Page,
  options: { avatar?: string } = {},
) {
  await seedConversationAuth(page, options)
  await page.goto('/conversation', { waitUntil: 'domcontentloaded' })
  await expect(page.getByTestId('session-filter-single')).toBeVisible({ timeout: 30_000 })
}

export function sessionRow(page: Page, sessionId: string) {
  return page.locator(`[data-testid="session-item"][data-session-id="${sessionId}"]`)
}

export function sessionRows(page: Page) {
  return page.locator('[data-testid="session-item"]')
}

/** 断言列表里会话的顺序（含数量）。 */
export async function expectSessionOrder(page: Page, ids: string[]) {
  await expect(sessionRows(page)).toHaveCount(ids.length)
  await expect
    .poll(
      () =>
        sessionRows(page).evaluateAll((rows) =>
          rows.map((row) => row.getAttribute('data-session-id')),
        ),
      { timeout: 10_000 },
    )
    .toEqual(ids)
}

export async function openFilterMenu(page: Page) {
  await page.getByTestId('session-filter-menu-open').click()
  const menu = page.getByTestId('session-filter-menu')
  await expect(menu).toBeVisible()
  return menu
}

/**
 * 右键打开长按操作菜单；触屏长按路径在用例里用 pointer 事件模拟。
 * 用真实右键：dispatchEvent('contextmenu') 产生的是无坐标的普通 Event，
 * 菜单会落到屏幕左上角（被 dev 工具件挡住且定位错误）。
 */
export async function openSessionActionMenu(page: Page, sessionId: string) {
  const row = sessionRow(page, sessionId)
  await row.click({ button: 'right' })
  const menu = page.getByTestId('session-action-menu')
  await expect(menu).toBeVisible()
  return menu
}
