import type { BrowserContext, Page } from '@playwright/test'
import { expect, test } from '../support/fixtures'
import {
  AUTH_FILE,
  GROUP_ID,
  MEMBER_AUTH_FILE,
  endLive,
  ensureLoggedIn,
  getE2EAccount,
  getMemberE2EAccount,
  joinLiveAsAudience,
  newIsolatedContext,
  openHostChatInput,
  openWebcamPreview,
  sendChatMessage,
  startLiveFromPreview,
} from './live'
import { disablePaidLiveInPreview } from './paidLive'
import { readLoggedInUser } from '../badge/twoAccountBadge'
import {
  announcementDialog,
  announcementIcon,
  expectRequest,
  longPressMessage,
  messageMenu,
  messageRow,
  mockModerationApis,
  type ModerationState,
} from './moderation'

/**
 * 直播内消息/人员管理：真实开播、真实观众进房和发消息。
 * pin/unpin/delete/remove/members 用 route mock 捕获 payload，避免真的改群数据或踢人；
 * 弹窗、菜单、toast 和本地 UI 变化仍走真实前端逻辑。
 */

test.use({
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  },
})

test.describe('直播管理：公告、删除消息、踢出直播间', () => {
  test.describe.configure({ mode: 'serial', timeout: 120_000 })

  let ownerContext: BrowserContext | undefined
  let memberContext: BrowserContext | undefined
  let ownerPage: Page
  let memberPage: Page
  let liveStartedByTest = false
  let liveActive = false
  let memberText = ''
  let hostText = ''
  let state: ModerationState

  test.beforeAll(async ({ browser }, testInfo) => {
    test.setTimeout(180_000)
    test.skip(testInfo.project.name !== 'mobile-chrome', '直播需要 Chromium 假摄像头，mobile-safari 不跑')
    const ownerAccount = getE2EAccount()
    test.skip(!ownerAccount, '没有配置群主测试账号')

    const baseURL = testInfo.project.use.baseURL
    ownerContext = await newIsolatedContext(browser, testInfo.project.name, baseURL, AUTH_FILE)
    memberContext = await newIsolatedContext(browser, testInfo.project.name, baseURL, MEMBER_AUTH_FILE)
    ownerPage = await ownerContext.newPage()
    memberPage = await memberContext.newPage()

    const ownerLogin = await ensureLoggedIn(ownerPage, ownerContext, ownerAccount!, AUTH_FILE)
    if (!ownerLogin.ok) test.skip(true, `群主登录未完成：${ownerLogin.detail}`)

    const memberLogin = await ensureLoggedIn(
      memberPage,
      memberContext,
      getMemberE2EAccount(),
      MEMBER_AUTH_FILE,
    )
    if (!memberLogin.ok) test.skip(true, `成员登录未完成：${memberLogin.detail}`)

    const memberUser = await readLoggedInUser(memberPage)
    state = {
      pinned: false,
      pinnedText: '',
      memberUserId: memberUser.id,
      memberNickname: memberUser.fullname || memberUser.username,
      requests: [],
    }

    await mockModerationApis(ownerPage, state)

    if (!(await openWebcamPreview(ownerPage))) {
      test.skip(true, `群 ${GROUP_ID} 已有直播，等结束后重跑`)
    }
    await disablePaidLiveInPreview(ownerPage)
    await startLiveFromPreview(ownerPage)
    liveStartedByTest = true
    liveActive = true

    await joinLiveAsAudience(memberPage)
    memberText = `e2e-moderation-member-${Date.now()}`
    await sendChatMessage(memberPage, memberText)
    await expect(ownerPage.getByText(memberText, { exact: true }).last()).toBeVisible({ timeout: 20_000 })

    await openHostChatInput(ownerPage)
    hostText = `e2e-moderation-host-${Date.now()}`
    await sendChatMessage(ownerPage, hostText)
    // 删除接口只会在 send_status === 1 的消息上调用；等 Sending 图标消失。
    await expect(messageRow(ownerPage, hostText).locator('img[alt="Sending"]')).toHaveCount(0, {
      timeout: 20_000,
    })
    state.pinnedText = hostText
  })

  test.afterAll(async () => {
    try {
      if (liveActive && liveStartedByTest && ownerPage) {
        await endLive(ownerPage).catch(() => {})
      }
    } finally {
      await memberContext?.close()
      await ownerContext?.close()
    }
  })

  test('设置公告：消息菜单弹确认框，提交 payload 后顶栏出现公告', async () => {
    await longPressMessage(ownerPage, hostText)
    await messageMenu(ownerPage).getByRole('button', { name: /Set announcement/ }).click()

    const confirm = ownerPage
      .locator('div.fixed.inset-0')
      .filter({ has: ownerPage.getByRole('heading', { name: /Confirm Update to Live Announcement/ }) })
      .first()
    await expect(confirm.getByRole('heading', { name: /Confirm Update to Live Announcement/ })).toBeVisible()
    await confirm.getByRole('button', { name: 'Confirm', exact: true }).click()

    await expect(ownerPage.getByText('Announcement set successfully', { exact: true })).toBeVisible({
      timeout: 15_000,
    })
    await expectRequest(state, 'message/pin', (body) => {
      expect(body.live_id).toBeTruthy()
      expect(body.uuid).toBeTruthy()
      expect(body.is_sync_conversation).toBe('0')
    })
    await expect(announcementIcon(ownerPage)).toBeVisible({ timeout: 15_000 })
  })

  test('移除公告：公告弹窗里删除后顶栏公告消失', async () => {
    await announcementIcon(ownerPage).click()
    const dialog = announcementDialog(ownerPage)
    await expect(dialog.getByRole('heading', { name: 'Live Announcement', exact: true })).toBeVisible()
    await expect(dialog.getByText(hostText, { exact: true })).toBeVisible()

    // 弹窗无 aria-label：垃圾桶固定在左上角。
    await dialog.locator('button.absolute.top-6.left-4').click()

    await expect(dialog).toBeHidden({ timeout: 15_000 })
    await expectRequest(state, 'message/unpin', (body) => {
      expect(body.live_id).toBeTruthy()
    })
    await expect(announcementIcon(ownerPage)).toHaveCount(0)
  })

  test('删除消息：二次确认后提交删除请求并显示系统消息', async () => {
    await longPressMessage(ownerPage, hostText)
    await messageMenu(ownerPage).getByRole('button', { name: /Delete/ }).click()

    const confirm = ownerPage.locator('[data-confirm-dialog-root="true"]').filter({ visible: true }).first()
    await expect(confirm.getByText(/Delete message for everyone/)).toBeVisible()
    // ConfirmDialog 有入场动画，等它稳定后再点。
    await ownerPage.waitForTimeout(500)
    await confirm.getByRole('button').last().click({ force: true })
    await expect(confirm).toBeHidden({ timeout: 10_000 })

    const deleteRequest = state.requests.find(
      (request) => request.url.includes('/chat/recall/') || request.url.includes('/chat/delete/'),
    )
    expect(deleteRequest, '应捕获删除消息请求').toBeTruthy()
    const rawBody = deleteRequest!.body
    const deleteBody =
      typeof rawBody === 'string'
        ? rawBody.trim().startsWith('{')
          ? JSON.parse(rawBody)
          : Object.fromEntries(new URLSearchParams(rawBody))
        : rawBody
    expect(deleteBody.conversation_id).toBeTruthy()
    expect(deleteBody.msg_uuid || deleteBody.uuid).toBeTruthy()
    await expect(ownerPage.getByText(/deleted/).filter({ visible: true }).first()).toBeVisible({
      timeout: 10_000,
    })
  })

  test('踢出直播间：成员菜单确认后提交 target_user_id 并提示 Removed', async () => {
    await ownerPage.getByRole('button', { name: /Viewers/ }).filter({ visible: true }).first().click()
    const memberRow = ownerPage
      .locator('div[style*="height: 66px"]')
      .filter({ hasText: state.memberNickname })
      .filter({ visible: true })
      .first()
    await expect(memberRow).toBeVisible({ timeout: 15_000 })
    await memberRow.click({ force: true })
    await ownerPage.waitForTimeout(300)

    const more = ownerPage.locator('img[src*="profileMore"]').filter({ visible: true }).first()
    await expect(more).toBeVisible({ timeout: 10_000 })
    await more.click()

    const removeMenu = ownerPage.getByRole('button', { name: 'Remove from this Live', exact: true })
    await expect(removeMenu, '个人卡菜单里应明确显示 Remove from this Live，而不是 Invite to Live').toBeVisible({
      timeout: 10_000,
    })
    await removeMenu.click()

    const confirm = ownerPage.locator('[data-confirm-dialog-root="true"]').filter({ visible: true }).first()
    await expect(confirm.getByText(/This viewer will be removed from this Live room/)).toBeVisible()
    await confirm.getByRole('button', { name: 'Remove', exact: true }).click()

    await expect(ownerPage.getByText('Removed.', { exact: true })).toBeVisible({ timeout: 15_000 })
    const kickRequest = state.requests.find((request) => request.url.includes('/v1/dm/live/remove/'))
    expect(kickRequest, '应捕获踢出直播间接口 POST /v1/dm/live/remove/').toBeTruthy()
    expect(kickRequest!.method).toBe('POST')
    expect((kickRequest!.body as any).live_id).toBeTruthy()
    expect((kickRequest!.body as any).target_user_id).toBe(state.memberUserId)
  })
})
