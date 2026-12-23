import type { Locator, Page } from '@playwright/test'
import { test, expect } from '../../../support/fixtures'
import { HALL_GROUP_ID } from '../support'
import {
  mockGroupDetailsApi,
  openGroupDetails,
  openPermissions,
} from './support'

/**
 * 会话大厅 · 群权限与隐私
 * - 开关按服务端配置回填，切换后走 group/setting/update 接口
 * - 请求失败时回滚开关状态并提示
 */
function toggleRow(page: Page, label: string): Locator {
  // 文案 span → 文案容器 → 行容器（行内最后一个按钮即开关）
  return page.getByText(label, { exact: true }).locator('xpath=../..').getByRole('button').last()
}

test.describe('会话大厅 - 群权限与隐私', () => {
  test('排行榜开关切换后提交 setting/update', async ({ page }) => {
    const api = await mockGroupDetailsApi(page, {
      groupSetting: {
        disable_rank_list: 0,
        disable_profile_link: 0,
        group_permissions_form: 2,
      },
    })
    await openGroupDetails(page)
    await openPermissions(page)

    const rankSwitch = toggleRow(page, 'Disable for viewing Top Rank')
    await expect(rankSwitch).toHaveClass(/bg-\[#cacaca\]/)
    await rankSwitch.click()

    await expect.poll(() => api.settingUpdateRequests.length).toBe(1)
    expect(api.settingUpdateRequests[0]).toMatchObject({
      id: HALL_GROUP_ID,
      disable_rank_list: '1',
    })
    await expect(rankSwitch).toHaveClass(/bg-primary/)
  })

  test('权限接口失败时回滚开关并提示', async ({ page }) => {
    await mockGroupDetailsApi(page, {
      groupSetting: {
        disable_rank_list: 0,
        disable_profile_link: 0,
        group_permissions_form: 2,
      },
    })
    await page.route('**/api/fapi/v1/dm/conversation/group/setting/update/**', (route) =>
      route.fulfill({ json: { error: { code: 5000, message: 'Update failed' } } }),
    )
    await openGroupDetails(page)
    await openPermissions(page)

    const profileSwitch = toggleRow(page, "Disable members' profile links")
    await profileSwitch.click()

    // 拦截器把服务端 message 直接作为 toast 展示
    await expect(page.getByText('Update failed')).toBeVisible()
    await expect(profileSwitch).toHaveClass(/bg-\[#cacaca\]/)
  })
})
