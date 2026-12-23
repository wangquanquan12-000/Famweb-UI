import { test, expect } from '../../support/fixtures'
import type { Page } from '@playwright/test'
import {
  HALL_DM_ID,
  hallTimetoken,
  messageRow,
  mockHallApi,
  openConversationHall,
  scrollMessageListToTop,
  type HallApiHandle,
  type HallMessageFixture,
} from './support'

/**
 * 会话大厅 · 历史分页
 * - 首屏只拉最新一页（pull_type=2, last_timetoken=0）
 * - 滚到顶触发更早一页：游标 = 当前窗口最旧消息的 timetoken
 * - 连续上滚逐页回退直到 has_next=false，之后到顶不再请求，无重复消息
 */

const PAGE_SIZE = 50
const TOTAL = 120

const uuid = (n: number) => `pg-${String(n).padStart(3, '0')}`

const PG_HISTORY: HallMessageFixture[] = Array.from({ length: TOTAL }, (_, i) => {
  const n = i + 1
  return {
    uuid: uuid(n),
    senderId: 'e2e-alice',
    senderName: 'Alice',
    content: `Page message ${n}`,
    atMs: n * 1000,
  }
})

const pagedRequests = (handle: HallApiHandle) =>
  handle.historyRequests.filter((r) => r.pullType === '2')

const rowInList = (page: Page, messageUuid: string) =>
  page.locator(`[data-testid="chat-message-list"] [data-message-uuid="${messageUuid}"]`)

test.describe('会话大厅 - 历史分页', () => {
  test('首屏展示最新一页，滚到顶按游标加载更早一页', async ({ page }) => {
    const handle = await mockHallApi(page, { histories: { [HALL_DM_ID]: PG_HISTORY } })
    await openConversationHall(page, HALL_DM_ID)

    // 最新一页 = 最后 PAGE_SIZE 条，最早的几条不在窗口里
    await expect(messageRow(page, uuid(TOTAL))).toBeVisible()
    await expect.poll(() => pagedRequests(handle).length).toBe(1)
    expect(pagedRequests(handle)[0]).toMatchObject({
      conversationId: HALL_DM_ID,
      lastTimetoken: '0',
    })
    await expect(rowInList(page, uuid(1))).toHaveCount(0)

    await scrollMessageListToTop(page)
    await expect.poll(() => pagedRequests(handle).length).toBe(2)
    // 游标 = 上一页最旧消息（第 TOTAL-PAGE_SIZE+1 条）的 timetoken
    expect(pagedRequests(handle)[1]).toMatchObject({
      conversationId: HALL_DM_ID,
      lastTimetoken: hallTimetoken((TOTAL - PAGE_SIZE + 1) * 1000),
    })
    // 锚点保持原窗口顶部消息，更早消息已并入（不校验具体位置，只证明页已落地）
    await expect(messageRow(page, uuid(TOTAL - PAGE_SIZE + 1))).toBeVisible()
  })

  test('连续上滚逐页加载全部历史：游标回退、无重复、到顶后不再请求', async ({ page }) => {
    const handle = await mockHallApi(page, { histories: { [HALL_DM_ID]: PG_HISTORY } })
    await openConversationHall(page, HALL_DM_ID)
    await expect(messageRow(page, uuid(TOTAL))).toBeVisible()
    await expect.poll(() => pagedRequests(handle).length).toBe(1)

    // 第二页：pg-021..pg-070
    // （prepend 后的锚点恢复可能把视口顶回去，滚一次不够就再滚，直到请求发出）
    await expect
      .poll(
        async () => {
          await scrollMessageListToTop(page)
          return pagedRequests(handle).length
        },
        { timeout: 15_000, intervals: [400] },
      )
      .toBe(2)
    expect(pagedRequests(handle)[1].lastTimetoken).toBe(
      hallTimetoken((TOTAL - PAGE_SIZE + 1) * 1000),
    )
    // 虚拟列表只渲染当前视口窗口：触发分页时反复滚到顶会把窗口推到更早的消息，
    // 因此不对「某条中间消息可见」做硬断言；页已落地由游标与下方 pg-001 断言保证。

    // 第三页：pg-001..pg-020，has_next=false
    await expect
      .poll(
        async () => {
          await scrollMessageListToTop(page)
          return pagedRequests(handle).length
        },
        { timeout: 15_000, intervals: [400] },
      )
      .toBe(3)
    expect(pagedRequests(handle)[2].lastTimetoken).toBe(
      hallTimetoken((TOTAL - PAGE_SIZE * 2 + 1) * 1000),
    )

    // 没有更早的页了：再滚到顶不再发请求，最早一条可见
    // （列表高度在懒加载头像测量后会重算，滚一次可能被锚点顶回去，重试到可见）
    await expect
      .poll(
        async () => {
          await scrollMessageListToTop(page)
          return messageRow(page, uuid(1)).count()
        },
        { timeout: 10_000, intervals: [400] },
      )
      .toBeGreaterThan(0)
    await expect(messageRow(page, uuid(1))).toBeVisible()
    expect(pagedRequests(handle).length).toBe(3)

    // 当前 DOM 里消息 uuid 无重复
    const uuids = await page
      .locator('[data-testid="chat-message-list"] [data-message-uuid]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('data-message-uuid')))
    expect(uuids.length).toBeGreaterThan(0)
    expect(new Set(uuids).size).toBe(uuids.length)
  })
})
