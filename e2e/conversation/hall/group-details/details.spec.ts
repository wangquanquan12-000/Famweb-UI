import { test, expect } from '../../../support/fixtures'
import { HALL_GROUP_ID } from '../support'
import {
  mockGroupDetailsApi,
  openGroupDetails,
  type MockGroupDetailsApiOptions,
} from './support'

/**
 * 会话大厅 · 群详情（面板与成员）
 * - 头部 Members 按钮打开群详情：标题、群名、公告、成员数
 * - 成员列表展示头像/昵称/用户名；搜索按关键字过滤，无结果显示空态
 * - 角色区分：群主展示 Statistics / 邀请入口，成员展示 Report
 * - 通知开关走 mute / un_mute 接口并给出提示
 */
test.describe('会话大厅 - 群详情', () => {
  test('Members 按钮打开群详情，展示群名、公告和成员数', async ({ page }) => {
    await mockGroupDetailsApi(page)
    await openGroupDetails(page)

    await expect(page.getByRole('heading', { name: 'Group Details' })).toBeVisible()
    await expect(page.getByText('A friendly group for night owls')).toBeVisible()
    await expect(page.getByText('Members (0/12)')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Invite', exact: true })).toBeVisible()
  })

  test('成员列表展示昵称和用户名，搜索可过滤成员', async ({ page }) => {
    await mockGroupDetailsApi(page)
    await openGroupDetails(page)

    await expect(page.getByText('Alice', { exact: true })).toBeVisible()
    await expect(page.getByText('@alice01')).toBeVisible()
    await expect(page.getByText('Bob', { exact: true })).toBeVisible()

    await page.getByPlaceholder('Search', { exact: true }).fill('Alice')
    await expect(page.getByText('Alice', { exact: true })).toBeVisible()
    await expect(page.getByText('Bob', { exact: true })).toHaveCount(0)
  })

  test('搜索无结果时展示空态', async ({ page }) => {
    await mockGroupDetailsApi(page)
    await openGroupDetails(page)

    await page.getByPlaceholder('Search', { exact: true }).fill('Nobody')
    await expect(page.getByText('No results were found.')).toBeVisible()
    await expect(page.getByText('Alice', { exact: true })).toHaveCount(0)
  })

  test('群主显示 Statistics 与邀请入口，普通成员显示 Report', async ({ page }) => {
    const options: MockGroupDetailsApiOptions = {
      groupDetail: {
        group_name: 'Night Owls',
        announcement: 'A friendly group for night owls',
        user_role: 9,
        member_count: 12,
        mute: 0,
      },
      sessionExtra: { owner_id: 'another-owner' },
    }
    await mockGroupDetailsApi(page, options)
    await openGroupDetails(page)

    await expect(page.getByRole('button', { name: 'Statistics' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Report', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Invite', exact: true })).toHaveCount(0)
  })

  test('通知按钮静音群聊，再点取消静音', async ({ page }) => {
    const api = await mockGroupDetailsApi(page)
    await openGroupDetails(page)

    await page.getByRole('button', { name: 'Notifications' }).click()
    await expect.poll(() => api.muteRequests.length).toBe(1)
    expect(api.muteRequests[0].action).toBe('mute')
    expect(api.muteRequests[0].body).toMatchObject({ id: HALL_GROUP_ID })
    await expect(page.getByText('You have muted this group')).toBeVisible()

    await page.getByRole('button', { name: 'Notifications' }).click()
    await expect.poll(() => api.muteRequests.length).toBe(2)
    expect(api.muteRequests[1].action).toBe('unmute')
    await expect(page.getByText('You have unmuted this group')).toBeVisible()
  })
})
