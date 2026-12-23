import { test, expect } from '../../../support/fixtures'
import { HALL_GROUP_ID } from '../support'
import {
  mockGroupDetailsApi,
  openGroupDetails,
  openInviteDialog,
} from './support'

/**
 * 会话大厅 · 群详情 · Invite Friends 弹窗
 *
 * 入口：Members → Invite。覆盖：好友列表与已在群状态、邀请单个好友、
 * 复制链接、二维码生成/失败、关闭后重开重新拉取列表。
 * 接口全部 mock，只断言请求体、按钮状态与文案。
 */

const FRIEND_LINK = 'https://fambase.test/invite/e2e-g-night'

test.describe('会话大厅 - 群详情 Invite Friends', () => {
  test('Invite 打开弹窗，展示标题、两个入口和好友列表', async ({ page }) => {
    const api = await mockGroupDetailsApi(page)
    await openGroupDetails(page)
    await openInviteDialog(page)

    await expect(page.getByText('Have fun with your friends in Group!')).toBeVisible()
    await expect(page.getByText('All links and QR codes expire in 24 hrs!')).toBeVisible()
    await expect(
      page.getByRole('button', { name: 'Invite by sharing links', exact: true }),
    ).toBeVisible()
    await expect(
      page.getByRole('button', { name: 'Invite by sharing QR code', exact: true }),
    ).toBeVisible()
    await expect(page.getByText('Frank Friend', { exact: true })).toBeVisible()
    await expect(page.getByText('Grace Guest', { exact: true })).toBeVisible()

    await expect.poll(() => api.invite.friends.length).toBeGreaterThan(0)
    expect(
      api.invite.friends.some(
        (query) => query.offset === '0' && query.limit === '20',
      ),
    ).toBe(true)
    await expect.poll(() => api.invite.relationship.length).toBeGreaterThan(0)
    expect(api.invite.relationship[0]).toMatchObject({ id: HALL_GROUP_ID })
  })

  test('已入群好友显示 Added 不可点，未入群好友可邀请并更新状态', async ({ page }) => {
    const api = await mockGroupDetailsApi(page)
    await openGroupDetails(page)
    await openInviteDialog(page)

    await expect(page.getByRole('button', { name: 'Added', exact: true })).toBeDisabled()
    const addGrace = page.getByRole('button', { name: 'Add', exact: true })
    await expect(addGrace).toBeEnabled()
    await addGrace.click()

    await expect.poll(() => api.invite.sendInvite.length).toBe(1)
    expect(api.invite.sendInvite[0]).toMatchObject({
      id: HALL_GROUP_ID,
      target_user_ids: '["e2e-grace"]',
    })
    await expect(page.getByText('Grace Guest has been added.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Added', exact: true })).toHaveCount(2)
    for (const button of await page.getByRole('button', { name: 'Added', exact: true }).all()) {
      await expect(button).toBeDisabled()
    }
  })

  test('Invite by sharing links：创建邀请链接并复制到剪贴板', async ({ page }) => {
    await page.addInitScript(() => {
      ;(window as any).__e2eCopiedText = null
      const stub = {
        writeText: async (text: string) => {
          ;(window as any).__e2eCopiedText = text
        },
      }
      try {
        Object.defineProperty(navigator, 'clipboard', { value: stub, configurable: true })
      } catch {
        // 不支持覆盖的浏览器忽略
      }
    })
    const api = await mockGroupDetailsApi(page)
    await openGroupDetails(page)
    await openInviteDialog(page)

    await page.getByRole('button', { name: 'Invite by sharing links', exact: true }).click()

    await expect.poll(() => api.invite.createInvite.length).toBe(1)
    expect(api.invite.createInvite[0]).toMatchObject({
      conversation_id: HALL_GROUP_ID,
      type: '5',
      platform: '1',
    })
    await expect
      .poll(() => page.evaluate(() => (window as any).__e2eCopiedText))
      .toBe(FRIEND_LINK)
    await expect(page.getByText('Invite link copied to clipboard')).toBeVisible()
  })

  test('Invite by sharing QR code：生成二维码并展示有效期', async ({ page }) => {
    const api = await mockGroupDetailsApi(page)
    await openGroupDetails(page)
    await openInviteDialog(page)

    await page.getByRole('button', { name: 'Invite by sharing QR code', exact: true }).click()

    await expect.poll(() => api.invite.createInvite.length).toBe(1)
    expect(api.invite.createInvite[0]).toMatchObject({
      conversation_id: HALL_GROUP_ID,
      // 二维码走 createInvite type=1，链接走 type=5
      type: '1',
      platform: '1',
    })
    const qrImage = page.getByRole('img', { name: 'Invite by sharing QR code' })
    await expect(qrImage).toBeVisible()
    expect(await qrImage.getAttribute('src')).toMatch(/^data:image\/png;base64,/)
    await expect(
      page.getByText('Invitation QR Code, expires on 2026-12-12 18:00'),
    ).toBeVisible()
    await expect(
      page.getByRole('button', { name: 'Save to Downloads Folder', exact: true }),
    ).toBeVisible()
  })

  test('二维码邀请链接为空时提示生成失败，不弹出二维码', async ({ page }) => {
    const api = await mockGroupDetailsApi(page, { inviteLink: null })
    await openGroupDetails(page)
    await openInviteDialog(page)

    await page.getByRole('button', { name: 'Invite by sharing QR code', exact: true }).click()

    await expect.poll(() => api.invite.createInvite.length).toBe(1)
    await expect(page.getByText('Failed to generate invite link for QR code')).toBeVisible()
    await expect(page.getByRole('img', { name: 'Invite by sharing QR code' })).toHaveCount(0)
  })

  test('返回后弹窗关闭，重新打开会再次拉好友列表', async ({ page }) => {
    const api = await mockGroupDetailsApi(page)
    await openGroupDetails(page)
    await openInviteDialog(page)

    await expect.poll(() => api.invite.relationship.length).toBe(1)
    await page.getByRole('button', { name: 'Back', exact: true }).last().click()
    await expect(page.getByRole('heading', { name: 'Invite Friends' })).toHaveCount(0)

    await openInviteDialog(page)
    await expect.poll(() => api.invite.relationship.length).toBe(2)
    await expect(page.getByText('Grace Guest', { exact: true })).toBeVisible()
  })
})
