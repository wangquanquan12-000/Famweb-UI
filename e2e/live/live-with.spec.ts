import type { BrowserContext, Page } from '@playwright/test'
import { expect, test } from '../support/fixtures'
import {
  AUTH_FILE,
  GROUP_ID,
  endLive,
  ensureLoggedIn,
  getE2EAccount,
  getMemberE2EAccount,
  newIsolatedContext,
} from './live'
import { MEMBER_AUTH_FILE, readLoggedInUser } from '../badge/twoAccountBadge'
import {
  acceptLiveWithInvite,
  coHostSelfHangUp,
  expectCoHostConnected,
  hostMoveBackToAudience,
  inviteFromViewerProfile,
  inviteRaisedHandUser,
  raiseHand,
  startLiveWithAudience,
  videoSlot,
} from './liveWith'

/**
 * 直播连麦：真实双账号 + 真实 socket。
 * 用业务 DOM 的 data-e2e-* 标记定位，不依赖图标 title/文案。
 */

test.use({
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  },
})

test.describe('直播连麦：邀请、接受、下麦', () => {
  test.describe.configure({ mode: 'serial', timeout: 180_000 })

  let ownerContext: BrowserContext | undefined
  let memberContext: BrowserContext | undefined
  let ownerPage: Page
  let memberPage: Page
  let memberUserId = ''
  let memberNickname = ''
  let liveStartedByTest = false
  let liveActive = false

  test.beforeAll(async ({ browser }, testInfo) => {
    test.setTimeout(180_000)
    test.skip(testInfo.project.name !== 'mobile-chrome', '连麦需要 Chromium 假摄像头，mobile-safari 不跑')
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
    memberUserId = memberUser.id
    memberNickname = memberUser.fullname || memberUser.username

    if (!(await startLiveWithAudience(ownerPage, memberPage))) {
      test.skip(true, `群 ${GROUP_ID} 已有直播，等结束后重跑`)
    }
    liveStartedByTest = true
    liveActive = true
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

  test('举手邀请 → 成员接受 → 主播把成员移回观众', async () => {
    await raiseHand(memberPage)
    await inviteRaisedHandUser(ownerPage, memberUserId)
    await acceptLiveWithInvite(memberPage)
    await expectCoHostConnected(ownerPage, memberPage, memberUserId)

    await hostMoveBackToAudience(ownerPage, memberUserId)
    await expect(videoSlot(ownerPage, memberUserId), '主播端连麦格应消失').toHaveCount(0)
    await expect(
      memberPage.locator('[data-e2e="self-hang-up-top"]').filter({ visible: true }).first(),
      '成员端应恢复观众态',
    ).toHaveCount(0)
  })

  test('Viewers 个人卡直邀 → 成员接受 → 成员主动下麦', async () => {
    await inviteFromViewerProfile(ownerPage, memberUserId, memberNickname)
    await acceptLiveWithInvite(memberPage)
    await expectCoHostConnected(ownerPage, memberPage, memberUserId)

    await coHostSelfHangUp(memberPage)
    await expect(videoSlot(ownerPage, memberUserId), '主播端连麦格应移除').toHaveCount(0, { timeout: 20_000 })
  })
})
