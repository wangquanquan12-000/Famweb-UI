import { test, expect } from '../../../support/fixtures'
import { HALL_GROUP_ID } from '../support'
import {
  confirmDialog,
  mockGroupDetailsApi,
  openGroupDetails,
  openMemberProfileMore,
  profileMenuItem,
} from './support'

/**
 * 会话大厅 · 群详情 · 成员资料弹窗 More 菜单
 *
 * 入口：Members → 点成员昵称 → 资料弹窗 → More。
 * 覆盖 More 下各项操作：任命/取消管理员、任命/取消版主、设为/移除 Performer、
 * 任命/取消 Performer Mod、设置/移除 Top Fans 徽章、个人禁言、移出群聊、解除好友、拉黑/取消拉黑、举报。
 * 角色、relationship、rule_list 全部由 user_detail mock 注入；各操作只断言接口请求体与 toast。
 */

const ALICE = 'e2e-alice'

test.describe('会话大厅 - 群详情成员资料 More 菜单', () => {
  test('群主打开成员资料，More 展示全部管理项', async ({ page }) => {
    const api = await mockGroupDetailsApi(page)
    await openGroupDetails(page)
    await openMemberProfileMore(page, api)

    for (const label of [
      'Make a Performer',
      'Make an Admin',
      'Make a Moderator',
      'Make Performer Mod',
      'Set Top Fans Badge',
      'Disable Sending Message',
      'Remove from Group',
      'Report',
      'Block',
    ]) {
      await expect(profileMenuItem(page, label)).toBeVisible()
    }

    // 目标不是管理员/版主/Performer/Performer Mod，且没有徽章、不是好友
    for (const label of [
      'Remove Admin',
      'Remove Moderator',
      'Remove as Performer',
      'Remove Performer Mod',
      'Remove Top Fans Badge',
      'Unfriend',
    ]) {
      await expect(page.getByRole('button', { name: label, exact: true })).toHaveCount(0)
    }
  })

  test('Make an Admin：确认后调用 group/make_admin 并提示', async ({ page }) => {
    const api = await mockGroupDetailsApi(page)
    await openGroupDetails(page)
    await openMemberProfileMore(page, api)

    await profileMenuItem(page, 'Make an Admin').click()

    const dialog = confirmDialog(page)
    await expect(dialog.getByText('Make “Alice” as an Admin?')).toBeVisible()
    await dialog.getByRole('button', { name: 'Confirm', exact: true }).click()

    await expect.poll(() => api.profile.makeAdmin.length).toBe(1)
    expect(api.profile.makeAdmin[0]).toMatchObject({
      target_user_id: ALICE,
      id: HALL_GROUP_ID,
    })
    await expect(page.getByText('Appointed as Admin')).toBeVisible()
  })

  test('Make a Moderator：确认后调用 group/add_moderator 并提示', async ({ page }) => {
    const api = await mockGroupDetailsApi(page)
    await openGroupDetails(page)
    await openMemberProfileMore(page, api)

    await profileMenuItem(page, 'Make a Moderator').click()

    const dialog = confirmDialog(page)
    await expect(dialog.getByText('Make “Alice” as a Moderator?')).toBeVisible()
    await dialog.getByRole('button', { name: 'Confirm', exact: true }).click()

    await expect.poll(() => api.profile.makeModerator.length).toBe(1)
    expect(api.profile.makeModerator[0]).toMatchObject({
      target_user_id: ALICE,
      id: HALL_GROUP_ID,
    })
    await expect(page.getByText('Appointed as Moderator')).toBeVisible()
  })

  test('Remove Admin：目标为管理员时确认移除', async ({ page }) => {
    const api = await mockGroupDetailsApi(page, {
      profileDetail: { target_user_role: 3 },
    })
    await openGroupDetails(page)
    await openMemberProfileMore(page, api)

    await profileMenuItem(page, 'Remove Admin').click()

    const dialog = confirmDialog(page)
    await expect(dialog.getByText('Are you sure you want to remove this admin?')).toBeVisible()
    await dialog.getByRole('button', { name: 'Remove', exact: true }).click()

    await expect.poll(() => api.profile.removeAdmin.length).toBe(1)
    expect(api.profile.removeAdmin[0]).toMatchObject({
      target_user_id: ALICE,
      id: HALL_GROUP_ID,
    })
    await expect(page.getByText('Removed.')).toBeVisible()
  })

  test('Remove Moderator：目标为版主时确认移除', async ({ page }) => {
    const api = await mockGroupDetailsApi(page, {
      profileDetail: { target_user_role: 2 },
    })
    await openGroupDetails(page)
    await openMemberProfileMore(page, api)

    await profileMenuItem(page, 'Remove Moderator').click()

    const dialog = confirmDialog(page)
    await expect(dialog.getByText('Are you sure you want to remove this moderator?')).toBeVisible()
    await dialog.getByRole('button', { name: 'Remove', exact: true }).click()

    await expect.poll(() => api.profile.removeModerator.length).toBe(1)
    expect(api.profile.removeModerator[0]).toMatchObject({
      target_user_id: ALICE,
      id: HALL_GROUP_ID,
    })
  })

  test('Make a Performer：选择时长与分成后提交 make_performer', async ({ page }) => {
    const api = await mockGroupDetailsApi(page)
    await openGroupDetails(page)
    await openMemberProfileMore(page, api)

    await profileMenuItem(page, 'Make a Performer').click()

    // 打开弹窗即请求 performer/check 获取上限/选项
    await expect(page.getByRole('heading', { name: 'Make a Performer' })).toBeVisible()
    await expect.poll(() => api.profile.performerCheck.length).toBe(1)
    expect(api.profile.performerCheck[0]).toMatchObject({ conversation_id: HALL_GROUP_ID })

    await page.getByRole('button', { name: 'Select time', exact: true }).click()
    await page.getByRole('button', { name: 'Within 24h', exact: true }).click()
    await page.getByRole('button', { name: 'Select rate', exact: true }).click()
    await page.getByRole('button', { name: '10%', exact: true }).click()
    await page.getByRole('button', { name: 'Save', exact: true }).click()

    await expect.poll(() => api.profile.makePerformer.length).toBe(1)
    expect(api.profile.makePerformer[0]).toMatchObject({
      conversation_id: HALL_GROUP_ID,
      target_user_id: ALICE,
      valid_time: '86400',
      take_rate: '10',
      enable_set_performer_mod: '1',
      auto_end_live_on_expiry: '0',
      enable_send_locked_media: '0',
    })
    await expect(page.getByText('Success', { exact: true })).toBeVisible()
  })

  test('Remove as Performer：目标为 Performer 时确认移除', async ({ page }) => {
    const api = await mockGroupDetailsApi(page, {
      profileDetail: {
        performer_list: [{ user_id: ALICE }],
        target_is_performer: true,
      },
    })
    await openGroupDetails(page)
    await openMemberProfileMore(page, api)

    await profileMenuItem(page, 'Remove as Performer').click()

    const dialog = confirmDialog(page)
    await expect(dialog.getByText('Remove “Alice” as Performer?')).toBeVisible()
    await dialog.getByRole('button', { name: 'Remove', exact: true }).click()

    await expect.poll(() => api.profile.removePerformer.length).toBe(1)
    expect(api.profile.removePerformer[0]).toMatchObject({
      conversation_id: HALL_GROUP_ID,
      target_user_id: ALICE,
    })
  })

  test('Make Performer Mod：确认后调用 make_perform_mod', async ({ page }) => {
    const api = await mockGroupDetailsApi(page)
    await openGroupDetails(page)
    await openMemberProfileMore(page, api)

    await profileMenuItem(page, 'Make Performer Mod').click()

    const dialog = confirmDialog(page)
    await expect(dialog.getByText('Make “Alice” as a Performer Moderator?')).toBeVisible()
    await dialog.getByRole('button', { name: 'Confirm', exact: true }).click()

    await expect.poll(() => api.profile.makePerformMod.length).toBe(1)
    expect(api.profile.makePerformMod[0]).toMatchObject({
      conversation_id: HALL_GROUP_ID,
      target_user_id: ALICE,
    })
    await expect(page.getByText('Appointed as Performer Moderator')).toBeVisible()
  })

  test('Remove Performer Mod：目标为 Performer Mod 时确认移除', async ({ page }) => {
    const api = await mockGroupDetailsApi(page, {
      profileDetail: { target_live_user_role: 2 },
    })
    await openGroupDetails(page)
    await openMemberProfileMore(page, api)

    await profileMenuItem(page, 'Remove Performer Mod').click()

    const dialog = confirmDialog(page)
    await expect(dialog.getByText('Remove Performer Moderator?')).toBeVisible()
    await dialog.getByRole('button', { name: 'Remove', exact: true }).click()

    await expect.poll(() => api.profile.removePerformMod.length).toBe(1)
    expect(api.profile.removePerformMod[0]).toMatchObject({
      conversation_id: HALL_GROUP_ID,
      target_user_id: ALICE,
    })
  })

  test('Set Top Fans Badge：先校验再拉取徽章档位并打开弹窗', async ({ page }) => {
    const api = await mockGroupDetailsApi(page)
    await openGroupDetails(page)
    await openMemberProfileMore(page, api)

    await profileMenuItem(page, 'Set Top Fans Badge').click()

    await expect.poll(() => api.profile.badgeGrantCheck.length).toBe(1)
    expect(api.profile.badgeGrantCheck[0]).toMatchObject({
      conversation_id: HALL_GROUP_ID,
      user_id: ALICE,
    })
    // badge/group 可能被资料弹窗与群设置面板各拉一次，只校验查询参数
    await expect.poll(() => api.profile.badgeGroup.length).toBeGreaterThan(0)
    for (const query of api.profile.badgeGroup) {
      expect(query).toMatchObject({ conversation_id: HALL_GROUP_ID })
    }

    await expect(page.getByRole('heading', { name: 'Set Top Fans Badge' })).toBeVisible()
    await expect(page.getByText('Select Badge', { exact: true })).toBeVisible()
    await expect(page.getByText('Select Time', { exact: true })).toBeVisible()
  })

  test('Remove Top Fans Badge：展示剩余天数，确认后撤销', async ({ page }) => {
    const expireTs = Math.floor(Date.now() / 1000) + 3 * 24 * 60 * 60
    const api = await mockGroupDetailsApi(page, {
      profileDetail: {
        badges: { level: 1, name: 'Gold', icon_url: '', expire_ts: expireTs },
      },
    })
    await openGroupDetails(page)
    await openMemberProfileMore(page, api)

    const removeBadge = page
      .getByRole('button', { name: /Remove Top Fans Badge/ })
      .last()
    await expect(removeBadge).toContainText('3d left')
    await removeBadge.click()

    const dialog = confirmDialog(page)
    await expect(
      dialog.getByText('Are you sure you want to remove this Top Fans Badge?'),
    ).toBeVisible()
    await dialog.getByRole('button', { name: 'Remove', exact: true }).click()

    await expect.poll(() => api.profile.badgeRevoke.length).toBe(1)
    expect(api.profile.badgeRevoke[0]).toMatchObject({
      conversation_id: HALL_GROUP_ID,
      user_id: ALICE,
    })
    await expect(page.getByText('Removed.')).toBeVisible()
  })

  test('Disable Sending Message：选择时长后提交个人禁言', async ({ page }) => {
    const api = await mockGroupDetailsApi(page)
    await openGroupDetails(page)
    await openMemberProfileMore(page, api)

    await profileMenuItem(page, 'Disable Sending Message').click()

    const dialog = page.getByRole('dialog', { name: 'Disable Sending Message' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('radio', { name: '1 hour', exact: true }).click()

    await expect.poll(() => api.profile.personalMute.length).toBe(1)
    // fallback 选项：1=30 minutes 2=1 hour
    expect(api.profile.personalMute[0]).toMatchObject({
      action: 'set',
      body: {
        conversation_id: HALL_GROUP_ID,
        target_user_id: ALICE,
        duration_type: '2',
      },
    })
    await expect(page.getByText('Successful.', { exact: true })).toBeVisible()
  })

  test('Remove from Group：确认后移出群聊并从列表移除', async ({ page }) => {
    const api = await mockGroupDetailsApi(page)
    await openGroupDetails(page)
    await openMemberProfileMore(page, api)

    await profileMenuItem(page, 'Remove from Group').click()

    const dialog = confirmDialog(page)
    await expect(dialog.getByText('Remove @alice01 from Group?')).toBeVisible()
    await dialog.getByRole('button', { name: 'Remove', exact: true }).click()

    await expect.poll(() => api.profile.removeFromGroup.length).toBe(1)
    expect(api.profile.removeFromGroup[0]).toMatchObject({
      id: HALL_GROUP_ID,
      user_id: ALICE,
    })
    await expect(page.getByText('Removed.')).toBeVisible()
    await expect(page.getByText('Alice', { exact: true })).toHaveCount(0)
  })

  test('Unfriend：好友确认解除后菜单不再展示 Unfriend', async ({ page }) => {
    const api = await mockGroupDetailsApi(page, {
      profileDetail: { relationship: 3 },
    })
    await openGroupDetails(page)
    await openMemberProfileMore(page, api)

    await profileMenuItem(page, 'Unfriend').click()

    await expect.poll(() => api.profile.unfriend.length).toBe(1)
    expect(api.profile.unfriend[0]).toMatchObject({ target_user_id: ALICE })

    // 关系降为群友，重新打开 More 不再有 Unfriend
    await page.getByRole('button', { name: 'More', exact: true }).click()
    await expect(profileMenuItem(page, 'Report')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Unfriend', exact: true })).toHaveCount(0)
  })

  test('Block：拉黑后重新打开 More 可 Unblock', async ({ page }) => {
    const api = await mockGroupDetailsApi(page)
    await openGroupDetails(page)
    await openMemberProfileMore(page, api)

    await profileMenuItem(page, 'Block').click()

    await expect.poll(() => api.profile.block.length).toBe(1)
    expect(api.profile.block[0]).toMatchObject({ user_id: ALICE })
    await expect(page.getByText('User blocked')).toBeVisible()

    await page.getByRole('button', { name: 'More', exact: true }).click()
    await profileMenuItem(page, 'Unblock').click()

    await expect.poll(() => api.profile.unblock.length).toBe(1)
    expect(api.profile.unblock[0]).toMatchObject({ user_id: ALICE })
    await expect(page.getByText('User unblocked')).toBeVisible()
  })

  test('Report：打开举报弹窗并按用户类型拉取原因', async ({ page }) => {
    const api = await mockGroupDetailsApi(page)
    await openGroupDetails(page)
    await openMemberProfileMore(page, api)

    await profileMenuItem(page, 'Report').click()

    await expect.poll(() => api.profile.reportReasons.length).toBe(1)
    expect(api.profile.reportReasons[0]).toMatchObject({ report_type: '3' })
    await expect(page.getByText('Select a Reason', { exact: true })).toBeVisible()
    await expect(page.getByText('Spam', { exact: true })).toBeVisible()
  })
})
