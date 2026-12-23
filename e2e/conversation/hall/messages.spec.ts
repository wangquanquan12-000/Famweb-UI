import type { Page } from '@playwright/test'
import { test, expect } from '../../support/fixtures'
import { E2E_USER_ID } from '../support'
import {
  HALL_DM_ID,
  HALL_GROUP_ID,
  messageRow,
  messageRows,
  mockHallApi,
  openConversationHall,
  parseRequestBody,
} from './support'

/**
 * 会话大厅 · 消息展示（第一步范围）
 * - 历史消息按时间升序渲染，文本内容与消息类型标记正确
 * - 群聊按发送者展示名字
 * - 空历史不崩溃，输入区可用
 */
test.describe('会话大厅 - 消息展示', () => {
  test('历史消息按时间顺序渲染', async ({ page }) => {
    await mockHallApi(page, {
      histories: {
        [HALL_DM_ID]: [
          { uuid: 'hall-h-1', senderId: 'e2e-alice', senderName: 'Alice', content: 'First message from Alice', atMs: 0 },
          { uuid: 'hall-h-2', senderId: 'e2e-alice', senderName: 'Alice', content: 'Second message from Alice', atMs: 60_000 },
          { uuid: 'hall-h-3', senderId: 'e2e-alice', senderName: 'Alice', content: 'Third message from Alice', atMs: 120_000 },
        ],
      },
    })
    await openConversationHall(page, HALL_DM_ID)

    await expect(messageRows(page)).toHaveCount(3)
    // 升序渲染：旧消息在前
    await expect
      .poll(() =>
        messageRows(page).evaluateAll((rows) => rows.map((row) => row.getAttribute('data-message-uuid'))),
      )
      .toEqual(['hall-h-1', 'hall-h-2', 'hall-h-3'])
    await expect(messageRow(page, 'hall-h-1')).toContainText('First message from Alice')
    await expect(messageRow(page, 'hall-h-3')).toContainText('Third message from Alice')
    await expect(messageRow(page, 'hall-h-1')).toHaveAttribute('data-message-type', '1')
    await expect(messageRow(page, 'hall-h-1')).toHaveAttribute('data-send-status', '1')
  })

  test('群聊历史按发送者展示名字', async ({ page }) => {
    await mockHallApi(page, {
      histories: {
        [HALL_GROUP_ID]: [
          { uuid: 'hall-g-1', senderId: 'e2e-zoe', senderName: 'Zoe', content: 'Morning all', atMs: 0 },
          { uuid: 'hall-g-2', senderId: 'e2e-mia', senderName: 'Mia', content: 'Morning Zoe', atMs: 60_000 },
        ],
      },
    })
    await openConversationHall(page, HALL_GROUP_ID)

    await expect(messageRows(page)).toHaveCount(2)
    await expect(messageRow(page, 'hall-g-1')).toContainText('Zoe')
    await expect(messageRow(page, 'hall-g-1')).toContainText('Morning all')
    await expect(messageRow(page, 'hall-g-2')).toContainText('Mia')
    await expect(messageRow(page, 'hall-g-2')).toContainText('Morning Zoe')
  })

  test('空历史不崩溃，输入区可用', async ({ page }) => {
    await mockHallApi(page, { histories: { [HALL_DM_ID]: [] } })
    await openConversationHall(page, HALL_DM_ID)

    await expect(page.getByTestId('chat-input')).toBeVisible()
    await expect(messageRows(page)).toHaveCount(0)
  })
})

/** 点头像打开的他人资料卡（user_detail 的 data） */
const HALL_ALICE_PROFILE = {
  id: 'e2e-alice',
  nickname: 'Alice Wonder',
  user_name: 'alice_wonder',
  portrait: '/common/def_avatar_dark.png',
  level: 12,
  bio: 'Night owl and coffee lover',
  relationship: 1,
  user_role: 0,
  target_user_role: 9,
  rule_list: [],
}

interface ProfileApiHandle {
  /** user_detail 的查询参数（含启动阶段查询自己的那几次） */
  detailRequests: Array<{ user_id: string; conversation_id: string }>
  /** set_notes 提交的表单字段 */
  noteRequests: Array<Record<string, unknown>>
}

/**
 * 资料卡相关接口 mock，需在 mockHallApi 之后注册以覆盖 /api/fapi/** 兜底。
 * 只 mock 读资料与备注，不改应用行为。
 */
async function mockProfileApi(
  page: Page,
  options: {
    profile?: Record<string, unknown>
    notes?: string
  } = {},
): Promise<ProfileApiHandle> {
  const { profile = HALL_ALICE_PROFILE, notes = '' } = options
  const handle: ProfileApiHandle = { detailRequests: [], noteRequests: [] }

  await page.route('**/api/fapi/v1/core/appuser/user_detail/**', (route) => {
    const url = new URL(route.request().url())
    handle.detailRequests.push({
      user_id: url.searchParams.get('user_id') || '',
      conversation_id: url.searchParams.get('conversation_id') || '',
    })
    return route.fulfill({ json: { result: 'ok', data: profile } })
  })
  await page.route('**/api/fapi/v1/core/appuser/get_notes/**', (route) =>
    route.fulfill({ json: { result: 'ok', data: { notes } } }),
  )
  await page.route('**/api/fapi/v1/core/appuser/set_notes/**', (route) => {
    handle.noteRequests.push(parseRequestBody(route))
    return route.fulfill({ json: { result: 'ok', data: {} } })
  })

  return handle
}

/** 消息行里的头像（点击后打开 Profile 气泡卡片） */
function messageAvatar(page: Page, uuid: string) {
  return messageRow(page, uuid).locator('div.cursor-pointer').first()
}

/** 资料卡遮罩：点击空白处关闭（移动端为底部弹层） */
function profileBackdrop(page: Page) {
  return page.locator('div.fixed[class*="bg-black/60"]')
}

test.describe('会话大厅 - 点头像打开 Profile', () => {
  test('点击他人头像按会话查询资料，展示昵称、用户名、简介与操作入口', async ({ page }) => {
    await mockHallApi(page, {
      histories: {
        [HALL_DM_ID]: [
          { uuid: 'hall-p-1', senderId: 'e2e-alice', senderName: 'Alice', content: 'Hi there', atMs: 0 },
        ],
      },
    })
    const api = await mockProfileApi(page)
    await openConversationHall(page, HALL_DM_ID)

    await messageAvatar(page, 'hall-p-1').click()

    await expect(page.getByText('Alice Wonder', { exact: true })).toBeVisible()
    await expect(page.getByText('@alice_wonder', { exact: true })).toBeVisible()
    await expect(page.getByText('Night owl and coffee lover')).toBeVisible()
    await expect(page.locator('img[alt="Note"]')).toBeVisible()
    await expect(page.locator('img[alt="More"]')).toBeVisible()

    // 资料接口携带被点击用户与当前会话（启动阶段还会查自己，因此按 user_id 过滤）
    await expect
      .poll(() => api.detailRequests.filter((r) => r.user_id === 'e2e-alice').length)
      .toBeGreaterThan(0)
    expect(api.detailRequests).toContainEqual({
      user_id: 'e2e-alice',
      conversation_id: HALL_DM_ID,
    })

    await profileBackdrop(page).click({ position: { x: 10, y: 10 } })
    await expect(page.getByText('Alice Wonder', { exact: true })).toHaveCount(0)
  })

  test('资料卡内可编辑并保存备注', async ({ page }) => {
    await mockHallApi(page, {
      histories: {
        [HALL_DM_ID]: [
          { uuid: 'hall-p-2', senderId: 'e2e-alice', senderName: 'Alice', content: 'Hi there', atMs: 0 },
        ],
      },
    })
    const api = await mockProfileApi(page)
    await openConversationHall(page, HALL_DM_ID)

    await messageAvatar(page, 'hall-p-2').click()
    await expect(page.locator('img[alt="Note"]')).toBeVisible()
    await page.locator('img[alt="Note"]').click()

    const noteInput = page.getByPlaceholder('Tap to add notes (only visible to you)')
    await expect(page.getByText('Notes', { exact: true })).toBeVisible()
    await expect(noteInput).toBeVisible()
    await noteInput.fill('Met at the night market')
    await page.getByRole('button', { name: 'Save' }).click()

    await expect.poll(() => api.noteRequests.length).toBe(1)
    expect(api.noteRequests[0]).toMatchObject({
      target_user_id: 'e2e-alice',
      notes: 'Met at the night market',
    })
  })

  test('资料卡 More 菜单提供拉黑与举报操作', async ({ page }) => {
    await mockHallApi(page, {
      histories: {
        [HALL_DM_ID]: [
          { uuid: 'hall-p-3', senderId: 'e2e-alice', senderName: 'Alice', content: 'Hi there', atMs: 0 },
        ],
      },
    })
    await mockProfileApi(page)
    await openConversationHall(page, HALL_DM_ID)

    await messageAvatar(page, 'hall-p-3').click()
    await expect(page.locator('img[alt="More"]')).toBeVisible()
    await page.locator('img[alt="More"]').click()

    await expect(page.getByText('Block', { exact: true })).toBeVisible()
    await expect(page.getByText('Report', { exact: true })).toBeVisible()
  })

  test('点击自己头像展示个人资料，不显示他人操作入口', async ({ page }) => {
    await mockHallApi(page, {
      histories: {
        [HALL_DM_ID]: [
          { uuid: 'hall-p-self', senderId: E2E_USER_ID, senderName: 'E2E User', content: 'My own message', atMs: 0 },
        ],
      },
    })
    const api = await mockProfileApi(page, {
      profile: {
        id: E2E_USER_ID,
        nickname: 'E2E User',
        user_name: 'e2e_user',
        bio: 'Own bio',
        relationship: 1,
      },
    })
    await openConversationHall(page, HALL_DM_ID)

    await messageAvatar(page, 'hall-p-self').click()

    await expect(page.getByText('@e2e_user', { exact: true })).toBeVisible()
    await expect(page.getByText('Own bio')).toBeVisible()
    await expect(page.locator('img[alt="Settings"]')).toBeVisible()
    await expect(page.locator('img[alt="Note"]')).toHaveCount(0)
    await expect
      .poll(() => api.detailRequests.filter((r) => r.user_id === E2E_USER_ID).length)
      .toBeGreaterThan(0)
  })
})
