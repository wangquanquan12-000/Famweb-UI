import type { Page } from '@playwright/test'
import { test, expect } from '../../support/fixtures'
import { E2E_USER_ID } from '../support'
import {
  HALL_DM_ID,
  HALL_GROUP_ID,
  messageMenuButton,
  messageRow,
  mockHallApi,
  openConversationHall,
  openMessageMenu,
  parseRequestBody,
} from './support'

/**
 * 会话大厅 · 消息操作（长按/右键菜单）
 * - 菜单项随消息归属变化：自己的消息可删不可举报；别人的消息可举报不可删
 * - 复制消息文本、emoji 反应、回复上下文、提及自动插入
 * - 删除自己的消息走撤回接口并出现系统提示；rule 5 可删他人消息（delete 接口）
 * - 反应取消（remove）与切换（换一个 emoji 只加新的，旧选中本地退掉）
 * - 有公告权限时可置顶消息；举报弹窗可打开并提交
 */

const ALICE_MSG = 'hall-a-1'
const OWN_MSG = 'hall-me-1'
const REACTED_MSG = 'hall-a-react'

const DM_HISTORIES = {
  [HALL_DM_ID]: [
    { uuid: ALICE_MSG, senderId: 'e2e-alice', senderName: 'Alice', content: 'Message from Alice', atMs: 0 },
    { uuid: OWN_MSG, senderId: E2E_USER_ID, senderName: 'E2E User', content: 'Message from me', atMs: 60_000 },
    {
      uuid: REACTED_MSG,
      senderId: 'e2e-alice',
      senderName: 'Alice',
      content: 'Reacted message',
      atMs: 120_000,
      // 自己已选 ❤️，服务端计数 3
      reactions: [{ emoji_id: 1, count: 3, me: 1 }],
    },
  ],
}

async function closeMessageMenu(page: Page) {
  // 菜单打开后 350ms 内会吞掉外部点击（避免长按抬手误关），且父组件重渲染会重置该窗口；
  // 所以轮询点空白，直到菜单真正关闭
  await expect
    .poll(
      async () => {
        await page.mouse.click(4, 4)
        return messageMenuButton(page, 'Reply').count()
      },
      { timeout: 10_000, intervals: [400] },
    )
    .toBe(0)
}

test.describe('会话大厅 - 消息操作', () => {
  test('菜单项随消息归属变化', async ({ page }) => {
    await mockHallApi(page, { histories: DM_HISTORIES })
    await openConversationHall(page, HALL_DM_ID)

    await openMessageMenu(page, OWN_MSG)
    await expect(messageMenuButton(page, 'Reply')).toBeVisible()
    await expect(messageMenuButton(page, 'Copy')).toBeVisible()
    await expect(messageMenuButton(page, 'Mention')).toBeVisible()
    await expect(messageMenuButton(page, 'Delete')).toBeVisible()
    await expect(messageMenuButton(page, 'Report')).toHaveCount(0)
    await expect(messageMenuButton(page, 'Set announcement')).toHaveCount(0)
    await closeMessageMenu(page)

    await openMessageMenu(page, ALICE_MSG)
    await expect(messageMenuButton(page, 'Report')).toBeVisible()
    await expect(messageMenuButton(page, 'Delete')).toHaveCount(0)
  })

  test('复制消息文本到剪贴板', async ({ page }) => {
    // 测试浏览器内替换剪贴板实现，避免 headless 权限差异
    await page.addInitScript(() => {
      ;(window as any).__e2eCopiedText = null
      const stub = {
        writeText: async (text: string) => {
          ;(window as any).__e2eCopiedText = text
        },
      }
      try {
        Object.defineProperty(navigator, 'clipboard', { value: stub, configurable: true })
      } catch {
        // 不支持覆盖的浏览器忽略
      }
    })
    await mockHallApi(page, { histories: DM_HISTORIES })
    await openConversationHall(page, HALL_DM_ID)

    await openMessageMenu(page, ALICE_MSG)
    await messageMenuButton(page, 'Copy').click()

    await expect(page.getByText('Copied', { exact: true })).toBeVisible()
    await expect
      .poll(() => page.evaluate(() => (window as any).__e2eCopiedText))
      .toBe('Message from Alice')
  })

  test('选择 emoji 反应后消息下出现反应', async ({ page }) => {
    const api = await mockHallApi(page, { histories: DM_HISTORIES })
    await openConversationHall(page, HALL_DM_ID)

    await openMessageMenu(page, ALICE_MSG)
    await messageMenuButton(page, '❤️').click()

    await expect.poll(() => api.reactionRequests.length).toBe(1)
    expect(api.reactionRequests[0]).toMatchObject({
      action: 'add',
      body: { conversation_id: HALL_DM_ID, uuid: ALICE_MSG, emoji_id: '1' },
    })
    await expect(messageRow(page, ALICE_MSG).getByRole('button', { name: /❤️/ })).toBeVisible()
  })

  test('回复菜单打开回复上下文', async ({ page }) => {
    await mockHallApi(page, { histories: DM_HISTORIES })
    await openConversationHall(page, HALL_DM_ID)

    await openMessageMenu(page, ALICE_MSG)
    await messageMenuButton(page, 'Reply').click()

    await expect(page.getByText('Replying to @Alice')).toBeVisible()
    await expect(messageMenuButton(page, 'Reply')).toHaveCount(0)
  })

  test('提及菜单把 @username 插入输入框', async ({ page }) => {
    await mockHallApi(page, { histories: DM_HISTORIES })
    await openConversationHall(page, HALL_DM_ID)

    await openMessageMenu(page, ALICE_MSG)
    await messageMenuButton(page, 'Mention').click()

    await expect(page.getByTestId('chat-input')).toHaveValue('@alice ')
  })

  test('删除自己的消息：确认后撤回并出现系统提示', async ({ page }) => {
    const api = await mockHallApi(page, { histories: DM_HISTORIES })
    await openConversationHall(page, HALL_DM_ID)

    await openMessageMenu(page, OWN_MSG)
    await messageMenuButton(page, 'Delete').click()

    await expect(page.getByText('Delete message for everyone')).toBeVisible()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()

    await expect.poll(() => api.recallRequests.length).toBe(1)
    const recall = api.recallRequests[0]
    expect(recall).toMatchObject({ conversation_id: HALL_DM_ID, uuid: OWN_MSG })

    await expect(messageRow(page, OWN_MSG)).toHaveCount(0)
    await expect(messageRow(page, String(recall.msg_uuid))).toContainText('You deleted a message')
  })

  test('有删他人消息权限（rule 5）时删除她的消息：走 delete 接口并出现系统提示', async ({ page }) => {
    const api = await mockHallApi(page, {
      histories: DM_HISTORIES,
      detailExtra: { rule_list: [5] },
    })
    await openConversationHall(page, HALL_DM_ID)

    await openMessageMenu(page, ALICE_MSG)
    await messageMenuButton(page, 'Delete').click()

    await expect(page.getByText('Delete message for everyone')).toBeVisible()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()

    await expect.poll(() => api.deleteRequests.length).toBe(1)
    const del = api.deleteRequests[0]
    expect(del).toMatchObject({ conversation_id: HALL_DM_ID, uuid: ALICE_MSG })
    // 删他人消息不能走撤回接口
    expect(api.recallRequests.length).toBe(0)

    await expect(messageRow(page, ALICE_MSG)).toHaveCount(0)
    await expect(messageRow(page, String(del.msg_uuid))).toContainText('Alice deleted a message')
  })

  test('点击自己已选的反应取消：走 remove 接口且计数减一', async ({ page }) => {
    const api = await mockHallApi(page, { histories: DM_HISTORIES })
    await openConversationHall(page, HALL_DM_ID)

    const chip = messageRow(page, REACTED_MSG).getByRole('button', { name: /❤️/ })
    await expect(chip).toContainText('3')

    await openMessageMenu(page, REACTED_MSG)
    await messageMenuButton(page, '❤️').click()

    await expect.poll(() => api.reactionRequests.length).toBe(1)
    expect(api.reactionRequests[0]).toMatchObject({
      action: 'remove',
      body: { conversation_id: HALL_DM_ID, uuid: REACTED_MSG, emoji_id: '1' },
    })
    // 还有别人的 2 个反应，chip 保留但计数减一
    await expect(chip).toContainText('2')
  })

  test('切换到另一个 emoji：只加新反应，旧选中本地退掉', async ({ page }) => {
    const api = await mockHallApi(page, { histories: DM_HISTORIES })
    await openConversationHall(page, HALL_DM_ID)

    await openMessageMenu(page, REACTED_MSG)
    await messageMenuButton(page, '🔥').click()

    await expect.poll(() => api.reactionRequests.length).toBe(1)
    expect(api.reactionRequests[0]).toMatchObject({
      action: 'add',
      body: { conversation_id: HALL_DM_ID, uuid: REACTED_MSG, emoji_id: '3' },
    })
    await expect(messageRow(page, REACTED_MSG).getByRole('button', { name: /❤️/ })).toContainText('2')
    await expect(messageRow(page, REACTED_MSG).getByRole('button', { name: /🔥/ })).toContainText('1')
  })

  test('举报消息：选择原因填写描述后提交', async ({ page }) => {
    await mockHallApi(page, { histories: DM_HISTORIES })
    const reportRequests: Array<Record<string, unknown>> = []
    await page.route('**/api/fapi/v1/core/sociallink/report/reasons/**', (route) =>
      route.fulfill({ json: { result: 'ok', data: [{ id: 7, title: 'Spam' }] } }),
    )
    await page.route('**/api/fapi/v1/core/sociallink/report/message/**', (route) => {
      reportRequests.push(parseRequestBody(route))
      return route.fulfill({ json: { result: 'ok', data: {} } })
    })
    await openConversationHall(page, HALL_DM_ID)

    await openMessageMenu(page, ALICE_MSG)
    await messageMenuButton(page, 'Report').click()

    await page.getByText('Spam', { exact: true }).click()
    await page.getByPlaceholder('Please provide as much detail as possible, at least 10 characters.').fill(
      'This message is spam and offensive',
    )
    await page.getByRole('button', { name: 'Submit' }).click()

    await expect.poll(() => reportRequests.length).toBe(1)
    expect(reportRequests[0]).toMatchObject({
      biz_id: ALICE_MSG,
      // 签名单请求体是 form-encoded，数值字段会变成字符串
      reason_id: '7',
      content: 'This message is spam and offensive',
      images: '[]',
    })
    await expect(page.getByText('Thank you for bringing to our attention!')).toBeVisible()
  })

  test('群里有公告权限时可置顶消息', async ({ page }) => {
    const api = await mockHallApi(page, {
      histories: {
        [HALL_GROUP_ID]: [
          { uuid: 'hall-g-pin', senderId: 'e2e-alice', senderName: 'Alice', content: 'Pin me', atMs: 0 },
        ],
      },
      detailExtra: { rule_list: [4] },
    })
    await openConversationHall(page, HALL_GROUP_ID)

    await openMessageMenu(page, 'hall-g-pin')
    await messageMenuButton(page, 'Set announcement').click()

    await expect.poll(() => api.pinRequests.length).toBe(1)
    expect(api.pinRequests[0]).toMatchObject({
      id: HALL_GROUP_ID,
      uuid: 'hall-g-pin',
      source: '1',
      msg_type: '1',
    })
    await expect(page.getByText('Message pinned as announcement')).toBeVisible()
  })

  test('举报消息打开举报弹窗', async ({ page }) => {
    await mockHallApi(page, { histories: DM_HISTORIES })
    await page.route('**/api/fapi/v1/core/sociallink/report/reasons/**', (route) =>
      route.fulfill({ json: { result: 'ok', data: [{ id: 1, title: 'Spam' }] } }),
    )
    await openConversationHall(page, HALL_DM_ID)

    await openMessageMenu(page, ALICE_MSG)
    await messageMenuButton(page, 'Report').click()

    await expect(page.getByText('Select a Reason')).toBeVisible()
    await expect(page.getByText('Spam')).toBeVisible()
  })
})
