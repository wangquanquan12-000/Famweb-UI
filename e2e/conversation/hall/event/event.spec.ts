import { test, expect } from '../../../support/fixtures'
import { HALL_OWNER_GROUP_ID, openMoreMenu, openOwnerHallPage } from '../support'
import {
  mockHallEventApi,
  openEventDialog,
  type EventFixture,
} from './support'

/**
 * 会话大厅 · Event（群主功能）
 * - More 菜单点击 Event 打开创建弹窗，必填项未填时 Create 禁用
 * - 填写名称/时间/描述后创建：请求体字段正确，成功 toast，弹窗关闭
 * - 事件横幅展示已创建事件，Interest 按钮走 interest 接口
 * - 达到事件数量上限时提示且不打开创建弹窗
 */
const ONE_DAY = 86_400

function eventFixture(overrides: Partial<EventFixture> = {}): EventFixture {
  return {
    event_id: 'evt-1',
    name: 'Movie Night',
    des: 'Watch together',
    event_ts: Math.floor(Date.now() / 1000) + ONE_DAY,
    is_interest: 0,
    owner_is_interest: 0,
    ...overrides,
  }
}

test.describe('会话大厅 - Event', () => {
  test('More 菜单打开创建事件弹窗，表单必填项控制 Create 按钮', async ({ page }) => {
    await mockHallEventApi(page)
    await openEventDialog(page)

    const submit = page.getByRole('button', { name: 'Create', exact: true })
    // 名称为空时禁用；日期/时间有默认值
    await expect(submit).toBeDisabled()
    await page.getByPlaceholder('Event Name').fill('  ')
    await expect(submit).toBeDisabled()
    await page.getByPlaceholder('Event Name').fill('Gallery Opening')
    await expect(submit).toBeEnabled()

    await expect(page.getByText('Select date')).toHaveCount(0)
    await expect(page.getByText('1. You can set up events 30 days in advance.')).toBeVisible()
  })

  test('创建事件：请求体携带会话 ID、名称、描述和时间戳', async ({ page }) => {
    const api = await mockHallEventApi(page)
    await openEventDialog(page)

    await page.getByPlaceholder('Event Name').fill('Gallery Opening')
    await page.getByPlaceholder('Description').fill('Open the new gallery')
    const createRequest = page.waitForRequest(
      (req) => req.method() === 'POST' && req.url().includes('/v1/dm/conversation/event/create/'),
    )
    await page.getByRole('button', { name: 'Create', exact: true }).click()
    await createRequest

    await expect.poll(() => api.createRequests.length).toBe(1)
    const body = api.createRequests[0]
    expect(body.conversation_id).toBe(HALL_OWNER_GROUP_ID)
    expect(body.name).toBe('Gallery Opening')
    expect(body.description).toBe('Open the new gallery')
    expect(Number(body.event_ts)).toBeGreaterThan(Math.floor(Date.now() / 1000))
    await expect(page.getByRole('heading', { name: 'Create Event' })).toHaveCount(0)
    await expect(page.getByText('Created.', { exact: true })).toBeVisible()
  })

  test('事件横幅展示事件名，点击 Interest 提交 interested 请求', async ({ page }) => {
    const api = await mockHallEventApi(page, {
      events: [eventFixture({ name: 'Movie Night', owner_is_interest: 0 })],
    })
    await openOwnerHallPage(page)

    await expect(page.getByText('Movie Night')).toBeVisible()
    await page.getByRole('button', { name: 'Interest', exact: true }).click()

    await expect.poll(() => api.interestRequests.length).toBe(1)
    expect(api.interestRequests[0]).toMatchObject({
      event_id: 'evt-1',
      // 签名单请求体是 form-encoded，数值字段会变成字符串
      is_interest: '1',
    })
    await expect(page.getByRole('button', { name: 'Interested', exact: true })).toBeVisible()
  })

  test('达到事件数量上限时提示并不打开创建弹窗', async ({ page }) => {
    await mockHallEventApi(page, {
      events: [
        eventFixture({ event_id: 'evt-1' }),
        eventFixture({ event_id: 'evt-2' }),
        eventFixture({ event_id: 'evt-3' }),
      ],
      eventMaxNum: 3,
    })
    await openOwnerHallPage(page)

    const menu = await openMoreMenu(page)
    await menu.getByRole('menuitem', { name: 'Event' }).click()

    await expect(page.getByText("You've reached the limit of 3 events.")).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Create Event' })).toHaveCount(0)
  })
})
