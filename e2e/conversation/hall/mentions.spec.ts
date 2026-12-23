import type { Page } from '@playwright/test'
import { test, expect } from '../../support/fixtures'
import {
  HALL_GROUP_ID,
  mockHallApi,
  openConversationHall,
  type HallMemberFixture,
} from './support'

/**
 * 会话大厅 · @提及选择器
 * - 输入 @ 弹出群成员列表，可按关键字过滤；输入空格打断后收起
 * - 点击或键盘（方向键 + 回车）选择成员：插入 @username，回车不发送
 * - 选择提及后发送：payload 带 mentioned_user_ids 与 rich_text 标记
 */

const GROUP_MEMBERS: HallMemberFixture[] = [
  { id: 'e2e-alice', nickname: 'Alice', username: 'alice01', role: 9 },
  { id: 'e2e-bob', nickname: 'Bob', username: 'bob01', role: 2 },
]

function mentionPicker(page: Page) {
  return page.getByTestId('mention-picker')
}

/** 成员列表异步加载：反复输入 @，直到选择器出现 */
async function openMentionPicker(page: Page, value = '@') {
  const input = page.getByTestId('chat-input')
  const picker = mentionPicker(page)
  await expect
    .poll(
      async () => {
        await input.fill(value)
        return picker.count()
      },
      { timeout: 10_000, intervals: [300] },
    )
    .toBeGreaterThan(0)
}

test.describe('会话大厅 - @提及选择器', () => {
  test('输入 @ 弹出成员列表，可筛选并点击选择', async ({ page }) => {
    await mockHallApi(page, { members: { [HALL_GROUP_ID]: GROUP_MEMBERS } })
    await openConversationHall(page, HALL_GROUP_ID)

    const input = page.getByTestId('chat-input')
    await openMentionPicker(page)
    const picker = mentionPicker(page)
    await expect(picker).toContainText('Alice')
    await expect(picker).toContainText('@alice01')
    await expect(picker).toContainText('@bob01')

    // 关键字过滤：只剩 Alice
    await input.fill('@ali')
    const bobOption = picker.locator('button', { hasText: '@bob01' })
    await expect(bobOption).toHaveCount(0)
    await expect(picker.locator('button', { hasText: '@alice01' })).toBeVisible()

    // 输入空格打断 @ 输入 → 选择器收起
    await input.fill('@ali ')
    await expect(picker).toHaveCount(0)

    // 重新输入并点击选择
    await openMentionPicker(page, '@ali')
    await picker.locator('button', { hasText: '@alice01' }).click()
    await expect(input).toHaveValue('@alice01 ')
    await expect(picker).toHaveCount(0)
  })

  test('键盘选择提及：回车插入成员而不是发送', async ({ page }) => {
    const api = await mockHallApi(page, { members: { [HALL_GROUP_ID]: GROUP_MEMBERS } })
    await openConversationHall(page, HALL_GROUP_ID)

    const input = page.getByTestId('chat-input')
    await openMentionPicker(page, '@bo')
    const picker = mentionPicker(page)
    await expect(picker.locator('button', { hasText: '@bob01' })).toBeVisible()

    await input.press('ArrowDown')
    await input.press('Enter')

    await expect(input).toHaveValue('@bob01 ')
    await expect(picker).toHaveCount(0)
    expect(api.sentRequests).toHaveLength(0)
  })

  test('选择提及后发送：payload 携带 mentioned_user_ids 与 rich_text', async ({ page }) => {
    await mockHallApi(page, { members: { [HALL_GROUP_ID]: GROUP_MEMBERS } })
    await openConversationHall(page, HALL_GROUP_ID)

    const input = page.getByTestId('chat-input')
    await openMentionPicker(page, '@alice')
    await mentionPicker(page).locator('button', { hasText: '@alice01' }).click()
    await expect(input).toHaveValue('@alice01 ')

    // 一次性写入草稿：受控 textarea 在逐字输入时会因重渲染把光标挪到词首，
    // 偶发把 "hello" 打成 "elloh"；fill 单次 input 事件可稳定得到完整草稿，
    // @alice01 仍在文本中，提及标记不会被过滤掉
    await input.fill('@alice01 hello')
    await expect(input).toHaveValue('@alice01 hello')

    const sendRequest = page.waitForRequest(
      (req) => req.method() === 'POST' && req.url().includes('/v1/dm/chat/send/'),
    )
    await input.press('Enter')
    const body = (await sendRequest).postDataJSON()
    const payload = JSON.parse(body.payload)

    expect(payload.content).toBe('@alice01 hello')
    expect(payload.mentioned_user_ids).toEqual(['e2e-alice'])
    expect(payload.rich_text).toBe('<!&#@alice01#&!> hello')
  })
})
