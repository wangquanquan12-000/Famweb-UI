import { expect, test } from '../support/fixtures'
import { AUTH_FILE, hasSavedAuthState } from '../support/env'
import { openGroupDetails } from '../badge/badge'
import {
  expectRequest,
  mockProfileRelations,
  openProfileActionMenu,
  openTargetProfile,
  profileAction,
  relationButton,
  type ProfileState,
} from './profileRelations'

/** 个人卡关系操作：加好友、移除好友、Block/Unblock、举报。全部 mock mutation，不改测试账号真实关系。 */

test.describe('个人卡关系操作', () => {
  test.use({ storageState: hasSavedAuthState() ? AUTH_FILE : { cookies: [], origins: [] } })

  let state: ProfileState

  test.beforeEach(async ({ page }) => {
    test.skip(!hasSavedAuthState(), '没有已保存的登录态，跳过')
    state = { relationship: 0, requests: [], targetUserId: '' }
    await mockProfileRelations(page, state)
    await openGroupDetails(page)
  })

  test('加好友：提交 target_user_id 后关系按钮变成请求已发送', async ({ page }) => {
    await openTargetProfile(page, state)
    await expect(relationButton(page)).toHaveAttribute('data-e2e-relationship', '0')

    await relationButton(page).click()

    await expect(page.getByText('Friend request sent', { exact: true })).toBeVisible({ timeout: 10_000 })
    const request = expectRequest(state, '/v1/core/sociallink/friend/add/')
    expect(request.body.target_user_id).toBe(state.targetUserId)
    expect(request.body.conversation_id).toBeTruthy()
    await expect(relationButton(page)).toHaveAttribute('data-e2e-relationship', '2')
  })

  test('移除好友：Unfriend 提交 target_user_id，关系按钮回到非好友', async ({ page }) => {
    state.relationship = 3
    await openTargetProfile(page, state)
    await expect(relationButton(page)).toHaveAttribute('data-e2e-relationship', '3')

    await openProfileActionMenu(page)
    await expect(profileAction(page, 'unfriend')).toBeVisible()
    await expect(profileAction(page, 'block')).toBeVisible()
    await expect(profileAction(page, 'unblock')).toHaveCount(0)
    await profileAction(page, 'unfriend').click()

    const request = expectRequest(state, '/v1/core/sociallink/friend/remove/')
    expect(request.body.target_user_id).toBe(state.targetUserId)
    await expect(relationButton(page)).toHaveAttribute('data-e2e-relationship', '1')
    await expect(page.locator('[data-confirm-dialog-root="true"]').filter({ visible: true })).toHaveCount(0)
  })

  test('Block/Unblock：提交正确 user_id 并切换菜单状态', async ({ page }) => {
    await openTargetProfile(page, state)

    await openProfileActionMenu(page)
    await profileAction(page, 'block').click()
    await expect(page.getByText('User blocked', { exact: true })).toBeVisible({ timeout: 10_000 })
    const block = expectRequest(state, '/v1/core/sociallink/block/')
    expect(block.body.user_id).toBe(state.targetUserId)

    await openProfileActionMenu(page)
    await expect(profileAction(page, 'unblock')).toBeVisible()
    await profileAction(page, 'unblock').click()
    await expect(page.getByText('User unblocked', { exact: true })).toBeVisible({ timeout: 10_000 })
    const unblock = expectRequest(state, '/v1/core/sociallink/unblock/')
    expect(unblock.body.user_id).toBe(state.targetUserId)

    await openProfileActionMenu(page)
    await expect(profileAction(page, 'block')).toBeVisible()
  })

  test('举报：选择原因、填写描述并提交成功', async ({ page }) => {
    await openTargetProfile(page, state)

    await openProfileActionMenu(page)
    await profileAction(page, 'report').click()

    const dialog = page.locator('[data-e2e-dialog="report"]').filter({ visible: true }).first()
    await expect(dialog).toBeVisible({ timeout: 10_000 })
    await dialog.locator('[data-e2e="report-reason"][data-e2e-reason-id="1"]').click()
    await expect(dialog.locator('[data-e2e-input="report-original-url"]')).toHaveCount(0)

    await dialog.locator('[data-e2e-input="report-desc"]').fill('e2e report reason description')
    await dialog.locator('[data-e2e-button="report-submit"]').click()

    const request = expectRequest(state, '/v1/core/sociallink/report/user/')
    expect(request.body.biz_id).toBe(state.targetUserId)
    expect(String(request.body.reason_id)).toBe('1')
    expect(request.body.content).toBe('e2e report reason description')
    expect(request.body.images).toBe('[]')

    await expect(page.getByText('Thank you for bringing to our attention!', { exact: true })).toBeVisible({
      timeout: 10_000,
    })
    await dialog.locator('[data-e2e-button="report-done"]').click()
    await expect(dialog).toBeHidden({ timeout: 10_000 })
  })
})
