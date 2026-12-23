import { expect, type Page } from '@playwright/test'
import { hideDevOverlays, joinLiveAsAudience, openWebcamPreview, startLiveFromPreview } from './live'
import { disablePaidLiveInPreview } from './paidLive'

/** 开一场普通直播，并让成员以观众身份进入。 */
export async function startLiveWithAudience(ownerPage: Page, memberPage: Page) {
  if (!(await openWebcamPreview(ownerPage))) return false
  await disablePaidLiveInPreview(ownerPage)
  await startLiveFromPreview(ownerPage)
  await joinLiveAsAudience(memberPage)
  await hideDevOverlays(ownerPage)
  await hideDevOverlays(memberPage)
  return true
}

export async function raiseHand(page: Page) {
  await hideDevOverlays(page)
  const raise = page.locator('[data-e2e="raise-hand"][data-e2e-state="raise"]').filter({ visible: true }).first()
  await expect(raise).toBeVisible({ timeout: 20_000 })
  await raise.click()
  await expect(
    page.locator('[data-e2e="raise-hand"][data-e2e-state="cancel"]').filter({ visible: true }).first(),
  ).toBeVisible({ timeout: 15_000 })
}

export async function inviteRaisedHandUser(ownerPage: Page, memberUserId: string) {
  await hideDevOverlays(ownerPage)
  const open = ownerPage.locator('[data-e2e="live-with-open"]').filter({ visible: true }).first()
  await expect(open).toBeVisible({ timeout: 15_000 })
  await expect(open, '举手后 Live With 入口应显示角标').toContainText('1')
  await open.click()

  const dialog = ownerPage.locator('[data-e2e="go-live-with-dialog"]').filter({ visible: true }).first()
  await expect(dialog).toBeVisible({ timeout: 15_000 })
  const row = dialog.locator(`[data-e2e="go-live-with-member"][data-e2e-user-id="${memberUserId}"]`)
  await expect(row).toBeVisible({ timeout: 15_000 })
  await row.click()

  await dialog.locator('[data-e2e="go-live-with-send"]').click()
  await expect(dialog).toBeHidden({ timeout: 15_000 })
}

export async function inviteFromViewerProfile(ownerPage: Page, memberUserId: string, memberNickname: string) {
  await hideDevOverlays(ownerPage)
  await ownerPage.getByRole('button', { name: /Viewers/ }).filter({ visible: true }).first().click()
  const row = ownerPage.locator(`[data-e2e="viewer-row"][data-e2e-user-id="${memberUserId}"]`).first()
  await expect(row, `Viewers 列表应有 ${memberNickname}`).toBeVisible({ timeout: 20_000 })
  await row.click({ force: true })

  const invite = ownerPage.locator('[data-e2e="profile-invite-live"]').filter({ visible: true }).first()
  await expect(invite).toBeVisible({ timeout: 15_000 })
  await invite.click()
}

export async function acceptLiveWithInvite(memberPage: Page) {
  await hideDevOverlays(memberPage)
  const dialog = memberPage.locator('[data-e2e="invite-dialog"]').filter({ visible: true }).first()
  await expect(dialog, '成员应收到连麦邀请').toBeVisible({ timeout: 25_000 })
  await dialog.locator('[data-e2e="invite-accept"]').click()
  await expect(dialog).toBeHidden({ timeout: 20_000 })
}

export function videoSlot(page: Page, userId: string) {
  return page.locator(`[data-e2e="live-video-slot"][data-e2e-user-id="${userId}"]`).first()
}

export async function expectCoHostConnected(ownerPage: Page, memberPage: Page, memberUserId: string) {
  await expect(videoSlot(ownerPage, memberUserId), '主播端应看到连麦视频格').toBeVisible({ timeout: 25_000 })
  await expect(videoSlot(ownerPage, memberUserId)).toHaveAttribute('data-e2e-role', 'cohost')
  await expect(videoSlot(memberPage, memberUserId), '成员端应看到自己的连麦视频格').toBeVisible({
    timeout: 25_000,
  })
  await expect(
    memberPage.locator('[data-e2e="self-hang-up-top"]').filter({ visible: true }).first(),
    '成员端应出现挂断连麦按钮',
  ).toBeVisible({ timeout: 20_000 })
}

export async function hostMoveBackToAudience(ownerPage: Page, memberUserId: string) {
  await hideDevOverlays(ownerPage)
  const slot = videoSlot(ownerPage, memberUserId)
  await expect(slot).toBeVisible({ timeout: 15_000 })
  await slot.click({ force: true })

  const hangUp = slot.locator('[data-e2e="hang-up-user"]')
  await expect(hangUp).toBeVisible({ timeout: 10_000 })
  await hangUp.click({ force: true })

  const confirm = ownerPage.locator('[data-confirm-dialog-root="true"]').filter({ visible: true }).first()
  await expect(confirm).toBeVisible({ timeout: 10_000 })
  await confirm.getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect(confirm).toBeHidden({ timeout: 15_000 })
  await expect(slot, '主播端连麦视频格应移除').toHaveCount(0, { timeout: 20_000 })
}

export async function coHostSelfHangUp(memberPage: Page) {
  await hideDevOverlays(memberPage)
  const hangUp = memberPage.locator('[data-e2e="self-hang-up-top"]').filter({ visible: true }).first()
  await expect(hangUp).toBeVisible({ timeout: 15_000 })
  await hangUp.click()
  await expect(hangUp, '成员端连麦挂断按钮应消失').toHaveCount(0, { timeout: 20_000 })
}
