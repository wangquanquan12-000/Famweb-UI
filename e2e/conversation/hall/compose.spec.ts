import type { Page, Request } from '@playwright/test'
import { test, expect } from '../../support/fixtures'
import {
  HALL_DM_ID,
  HALL_GROUP_ID,
  messageMenuButton,
  messageRow,
  mockHallApi,
  mockOwnerHallApi,
  openConversationHall,
  openMessageMenu,
  openOwnerHallPage,
} from './support'

/**
 * 点击发送直到请求真正发出。
 * WebKit 下回复条出现时输入框会自动聚焦并重新布局，首次点击可能被吞掉
 * （草稿、发送按钮、回复条都还在，也没有报错）。以请求为准做有限重试，
 * 避免偶发丢点击把用例拖到 90s 超时，同时不放松对请求体的断言。
 */
async function clickSendUntilRequest(page: Page) {
  const seen: Request[] = []
  page.on('request', (req) => {
    if (req.method() === 'POST' && req.url().includes('/v1/dm/chat/send/')) seen.push(req)
  })
  for (let attempt = 0; attempt < 3 && seen.length === 0; attempt += 1) {
    await page.getByTestId('chat-send').click()
    await expect
      .poll(() => seen.length, { timeout: 5_000 })
      .toBeGreaterThan(0)
      .catch(() => undefined)
  }
  expect(seen.length).toBeGreaterThan(0)
  return seen[0].postDataJSON()
}

/**
 * 会话大厅 · 输入与发送
 * - 输入文字出现发送按钮；点击/回车发送后请求体正确、消息乐观上屏、发送中 → 成功
 * - 发送失败展示失败状态与服务端错误文案；从失败图标可重发成功
 * - 回复后发送：请求变为回复类型并携带 target_msg
 * - 空输入不显示发送按钮，回车不发请求；超长文本输入时截断并提示
 */
test.describe('会话大厅 - 输入与发送', () => {
  test('输入文字出现发送按钮，点击后消息上屏并发送成功', async ({ page }) => {
    await mockHallApi(page, { sendDelayMs: 1500 })
    await openConversationHall(page, HALL_DM_ID)

    const input = page.getByTestId('chat-input')
    await expect(page.getByTestId('chat-send')).toHaveCount(0)
    await input.fill('Hello hall')
    await expect(page.getByTestId('chat-send')).toBeVisible()

    const sendRequest = page.waitForRequest(
      (req) => req.method() === 'POST' && req.url().includes('/v1/dm/chat/send/'),
    )
    await page.getByTestId('chat-send').click()
    const body = (await sendRequest).postDataJSON()

    expect(body.conversation_id).toBe(HALL_DM_ID)
    expect(String(body.type)).toBe('1')
    expect(JSON.parse(body.payload).content).toBe('Hello hall')

    const row = messageRow(page, String(body.uuid))
    await expect(row).toBeVisible()
    await expect(row).toContainText('Hello hall')
    // 乐观上屏先处于发送中，服务端确认后转成功
    await expect(row).toHaveAttribute('data-send-status', '0')
    await expect(row).toHaveAttribute('data-send-status', '1')
    await expect(input).toHaveValue('')
  })

  test('按回车发送消息', async ({ page }) => {
    await mockHallApi(page)
    await openConversationHall(page, HALL_DM_ID)

    await page.getByTestId('chat-input').fill('Enter sends')
    const sendRequest = page.waitForRequest(
      (req) => req.method() === 'POST' && req.url().includes('/v1/dm/chat/send/'),
    )
    await page.getByTestId('chat-input').press('Enter')
    const body = (await sendRequest).postDataJSON()

    expect(JSON.parse(body.payload).content).toBe('Enter sends')
    await expect(messageRow(page, String(body.uuid))).toContainText('Enter sends')
  })

  test('回复消息后发送：请求为回复类型并携带 target_msg', async ({ page }) => {
    await mockHallApi(page, {
      histories: {
        [HALL_DM_ID]: [
          { uuid: 'compose-reply-1', senderId: 'e2e-alice', senderName: 'Alice', content: 'Original line', atMs: 0 },
        ],
      },
    })
    await openConversationHall(page, HALL_DM_ID)

    await openMessageMenu(page, 'compose-reply-1')
    await messageMenuButton(page, 'Reply').click()
    await expect(page.getByText('Replying to @Alice')).toBeVisible()

    await page.getByTestId('chat-input').fill('Replying now')
    // 等输入状态同步到 React（发送按钮出现）再点，避免读到空草稿
    await expect(page.getByTestId('chat-send')).toBeVisible()
    const body = await clickSendUntilRequest(page)

    expect(String(body.type)).toBe('32')
    const payload = JSON.parse(body.payload)
    expect(payload.content).toBe('Replying now')
    expect(payload.target_msg).toMatchObject({ uuid: 'compose-reply-1', type: 1, sender_name: 'Alice' })

    const row = messageRow(page, String(body.uuid))
    await expect(row).toHaveAttribute('data-message-type', '32')
    await expect(row).toHaveAttribute('data-send-status', '1')
    // 发送后回复上下文收起
    await expect(page.getByText('Replying to @Alice')).toHaveCount(0)
  })

  test('发送失败展示失败状态与错误信息', async ({ page }) => {
    await mockHallApi(page, { sendError: 'E2E send rejected' })
    await openConversationHall(page, HALL_DM_ID)

    await page.getByTestId('chat-input').fill('This one fails')
    await page.getByTestId('chat-send').click()

    const row = page.locator('[data-testid="chat-message-list"] [data-message-uuid]', {
      hasText: 'This one fails',
    })
    await expect(row).toHaveAttribute('data-send-status', '2')
    await expect(page.getByText('E2E send rejected')).toBeVisible()
  })

  test('发送失败后从失败图标重发成功', async ({ page }) => {
    await mockHallApi(page, { sendError: 'E2E resend flow', sendFailures: 1 })
    await openConversationHall(page, HALL_DM_ID)

    await page.getByTestId('chat-input').fill('Retry me')
    await page.getByTestId('chat-send').click()

    const row = page.locator('[data-testid="chat-message-list"] [data-message-uuid]', {
      hasText: 'Retry me',
    })
    await expect(row).toHaveAttribute('data-send-status', '2')
    await expect(page.getByText('E2E resend flow')).toBeVisible()

    await row.getByTestId('message-send-failed').click()
    await expect(page.getByRole('heading', { name: 'Resend this message?' })).toBeVisible()

    const resendRequest = page.waitForRequest(
      (req) => req.method() === 'POST' && req.url().includes('/v1/dm/chat/send/'),
    )
    await page.getByRole('button', { name: 'Resend', exact: true }).click()
    const body = (await resendRequest).postDataJSON()

    expect(String(body.retry)).toBe('1')
    expect(JSON.parse(body.payload).content).toBe('Retry me')
    await expect(row).toHaveAttribute('data-send-status', '1')
    await expect(page.getByText('E2E resend flow')).toHaveCount(0)
  })

  test('空输入不显示发送按钮，回车不发请求', async ({ page }) => {
    const hall = await mockHallApi(page)
    await openConversationHall(page, HALL_DM_ID)

    await expect(page.getByTestId('chat-send')).toHaveCount(0)
    await page.getByTestId('chat-input').press('Enter')
    await page.waitForTimeout(400)
    expect(hall.sentRequests).toHaveLength(0)
  })

  test('超长文本输入时截断并提示上限', async ({ page }) => {
    await mockHallApi(page)
    await openConversationHall(page, HALL_DM_ID)

    const input = page.getByTestId('chat-input')
    await input.fill('a'.repeat(1005))
    await expect(input).toHaveValue('a'.repeat(1000))
    await expect(page.getByText('Up to 1000 characters')).toBeVisible()
  })

  test('取消回复后按普通文本发送', async ({ page }) => {
    await mockHallApi(page, {
      histories: {
        [HALL_DM_ID]: [
          { uuid: 'compose-cancel-reply-1', senderId: 'e2e-alice', senderName: 'Alice', content: 'Original line', atMs: 0 },
        ],
      },
    })
    await openConversationHall(page, HALL_DM_ID)

    await openMessageMenu(page, 'compose-cancel-reply-1')
    await messageMenuButton(page, 'Reply').click()
    const replyBanner = page.getByText('Replying to @Alice')
    await expect(replyBanner).toBeVisible()
    await replyBanner.locator('..').getByRole('button').click()
    await expect(replyBanner).toHaveCount(0)

    await page.getByTestId('chat-input').fill('Normal again')
    const sendRequest = page.waitForRequest(
      (req) => req.method() === 'POST' && req.url().includes('/v1/dm/chat/send/'),
    )
    await page.getByTestId('chat-input').press('Enter')
    const body = (await sendRequest).postDataJSON()
    expect(String(body.type)).toBe('1')
    const payload = JSON.parse(body.payload)
    expect(payload.content).toBe('Normal again')
    expect(payload.target_msg).toBeUndefined()
  })

  test('全员禁言时普通成员输入被禁用，点击遮罩不发请求', async ({ page }) => {
    const hall = await mockHallApi(page, {
      detailExtra: { disable_time: Math.floor(Date.now() / 1000) + 3600 },
    })
    await openConversationHall(page, HALL_GROUP_ID)

    await expect(page.getByTestId('chat-input')).toBeDisabled()
    const cover = page.locator('button.absolute.inset-0.z-50')
    await expect(cover).toBeVisible()
    await cover.click()
    await page.waitForTimeout(300)
    expect(hall.sentRequests).toHaveLength(0)
  })

  test('全员禁言时群主输入不受限制', async ({ page }) => {
    await mockOwnerHallApi(page, {
      detailExtra: { disable_time: Math.floor(Date.now() / 1000) + 3600 },
    })
    await openOwnerHallPage(page)

    await expect(page.getByTestId('chat-input')).not.toBeDisabled()
    // 禁言只限制普通成员：群主不应出现输入遮罩
    await expect(page.locator('button.absolute.inset-0.z-50')).toHaveCount(0)
  })
})
