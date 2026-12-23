import { test, expect } from '../../../support/fixtures'
import { HALL_GROUP_ID } from '../support'
import {
  mockGroupDetailsApi,
  openGroupDetails,
  openGroupSettings,
  type MockGroupDetailsApiOptions,
} from './support'

/**
 * 会话大厅 · 群详情设置
 * - 群主/管理员看到 Group Profile / Permission & Privacy / Manage Group Members / Delete the Group
 * - 普通成员只看到 Report Group / Leave Group
 * - 群资料编辑：回填群名与公告；群名必填；保存走 group/update 接口
 * - 离开群：二次确认后走 group/leave 接口
 */
test.describe('会话大厅 - 群详情设置', () => {
  test('群主设置菜单展示资料、权限、成员管理和删除入口', async ({ page }) => {
    await mockGroupDetailsApi(page)
    await openGroupDetails(page)
    await openGroupSettings(page)

    await expect(page.getByText('Group Profile', { exact: true })).toBeVisible()
    await expect(page.getByText('Permission & Privacy', { exact: true })).toBeVisible()
    await expect(page.getByText('Manage Group Members', { exact: true })).toBeVisible()
    await expect(page.getByText('Delete the Group', { exact: true })).toBeVisible()
    await expect(page.getByText('Leave this group', { exact: true })).toHaveCount(0)
  })

  test('普通成员设置菜单只有举报和退群入口', async ({ page }) => {
    const options: MockGroupDetailsApiOptions = {
      sessionExtra: { owner_id: 'another-owner' },
      groupDetail: {
        group_name: 'Night Owls',
        announcement: 'A friendly group for night owls',
        user_role: 9,
        member_count: 12,
      },
    }
    await mockGroupDetailsApi(page, options)
    await openGroupDetails(page)
    await openGroupSettings(page)

    await expect(page.getByText('Report Group', { exact: true })).toBeVisible()
    await expect(page.getByText('Leave Group', { exact: true })).toBeVisible()
    await expect(page.getByText('Group Profile', { exact: true })).toHaveCount(0)
    await expect(page.getByText('Permission & Privacy', { exact: true })).toHaveCount(0)
  })

  test('群资料编辑：回填群名与公告，保存提交 group/update', async ({ page }) => {
    const api = await mockGroupDetailsApi(page)
    await openGroupDetails(page)
    await openGroupSettings(page)
    await page.getByText('Group Profile', { exact: true }).click()

    const nameInput = page.getByPlaceholder('Group name (Required)')
    const descInput = page.getByPlaceholder('Describe your group...')
    await expect(nameInput).toHaveValue('Night Owls')
    await expect(descInput).toHaveValue('A friendly group for night owls')

    await nameInput.fill('Night Owls 2026')
    await descInput.fill('Updated group description')
    const updateRequest = page.waitForRequest(
      (req) => req.method() === 'POST' && req.url().includes('/v1/dm/conversation/group/update/'),
    )
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await updateRequest

    await expect.poll(() => api.updateRequests.length).toBe(1)
    expect(api.updateRequests[0]).toMatchObject({
      group_name: 'Night Owls 2026',
      announcement: 'Updated group description',
    })
    await expect(page.getByText('Group updated successfully')).toBeVisible()
  })

  test('群资料编辑：清空群名时提示必填且不发请求', async ({ page }) => {
    const api = await mockGroupDetailsApi(page)
    await openGroupDetails(page)
    await openGroupSettings(page)
    await page.getByText('Group Profile', { exact: true }).click()

    // 面板打开后 group/info 会异步回填；必须等回填完成再清空，
    // 否则迟到的回填会把空值覆盖回旧群名，Save 反而通过校验并发出请求
    const nameInput = page.getByPlaceholder('Group name (Required)')
    await expect(nameInput).toHaveValue('Night Owls')
    await nameInput.fill('')
    await page.getByRole('button', { name: 'Save', exact: true }).click()

    await expect(page.getByText('Please enter a group name')).toBeVisible()
    expect(api.updateRequests).toHaveLength(0)
  })

  test('普通成员退群：确认后走 group/leave 接口', async ({ page }) => {
    const api = await mockGroupDetailsApi(page, {
      sessionExtra: { owner_id: 'another-owner' },
      groupDetail: {
        group_name: 'Night Owls',
        user_role: 9,
        member_count: 12,
      },
    })
    await openGroupDetails(page)
    await openGroupSettings(page)

    await page.getByText('Leave Group', { exact: true }).click()
    await expect(page.getByText('Leave this group?')).toBeVisible()
    await page.getByRole('button', { name: 'Leave', exact: true }).click()

    await expect.poll(() => api.leaveRequests.length).toBe(1)
    expect(api.leaveRequests[0]).toMatchObject({ id: HALL_GROUP_ID })
  })
})
