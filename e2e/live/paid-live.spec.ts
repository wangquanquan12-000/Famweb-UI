import type { BrowserContext, Page } from '@playwright/test'
import { test, expect } from '../support/fixtures'
import {
  AUTH_FILE,
  GROUP_ID,
  MEMBER_AUTH_FILE,
  endLive,
  ensureLoggedIn,
  expectLiveMessage,
  getE2EAccount,
  getMemberE2EAccount,
  newIsolatedContext,
  openWebcamPreview,
  sendChatMessage,
  startLiveFromPreview,
} from './live'
import {
  PAID_PREVIEW_SECONDS,
  closePaidLiveDialog,
  configurePaidLiveInPreview,
  enterPaidLiveAsAudience,
  expectAudienceEnteredLive,
  expectPreviewExpired,
  expectPaidLivePreviewLabel,
  expectUnlockOffer,
  openPaidLiveDialogDuringLive,
  turnOffPaidLiveDuringLive,
} from './paidLive'

/**
 * Paid Live 端到端：不 mock 接口，也不点 Unlock Live（会真实扣站内金币）。
 * 1. 主播在预览页开启 Paid Live、选礼物门票、设置 10s Preview 后开播。
 * 2. 观众进入时被 Preview / 付费门禁拦截；Preview 到期后仍要求付费解锁。
 * 3. 主播直播中关闭 Paid Live，观众自动解除限制进入直播间并发消息。
 * 只在 mobile-chrome 跑：开播依赖 Chromium 假摄像头。
 */

test.use({
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  },
})

test.describe('Paid Live：门票、Preview、观众门禁、直播中关闭', () => {
  test.describe.configure({ mode: 'serial', timeout: 240_000 })

  let ownerContext: BrowserContext | undefined
  let memberContext: BrowserContext | undefined
  let ownerPage: Page
  let memberPage: Page
  let liveStartedByTest = false
  let liveActive = false
  let paidLiveOn = false

  test.beforeAll(async ({ browser }, testInfo) => {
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

  test('主播在预览页开启 Paid Live，设置礼物门票和 Preview 后开播', async () => {
    if (!(await openWebcamPreview(ownerPage))) {
      test.skip(true, `群 ${GROUP_ID} 已有直播，等结束后重跑`)
    }


    await configurePaidLiveInPreview(ownerPage, { previewSeconds: PAID_PREVIEW_SECONDS })
    await startLiveFromPreview(ownerPage)
    liveStartedByTest = true
    liveActive = true
    paidLiveOn = true

    const dialog = await openPaidLiveDialogDuringLive(ownerPage)
    await expectPaidLivePreviewLabel(dialog, PAID_PREVIEW_SECONDS)
    await closePaidLiveDialog(dialog)
  })

  test('观众进入付费直播间先走 Preview，到期后仍需要付费解锁', async () => {
    test.skip(!liveActive || !paidLiveOn, '主播 Paid Live 开播用例未成功，跳过')

    const state = await enterPaidLiveAsAudience(memberPage)
    if (state === 'free-join') {
      test.skip(true, '成员号等级达到免费进入门槛，无法验证付费门禁')
    }
    if (state === 'live') {
      throw new Error('Paid Live 已开启，但观众没有看到付费门禁，直接进了直播间')
    }

    if (state === 'preview') {
      await expectUnlockOffer(memberPage)
      await expectPreviewExpired(memberPage)
    } else if (state === 'gift' || state === 'preview-ended') {
      // 加入得晚时 Preview 已经结束，直接看到付费门禁。
    } else {
      throw new Error(`未识别观众门禁状态：${state}`)
    }

    // 只验证解锁入口存在，不点击，避免真实扣金币。
    await expectUnlockOffer(memberPage)
  })

  test('主播直播中关闭 Paid Live，观众解除门禁进入直播间', async () => {
    test.skip(!liveActive || !paidLiveOn, '主播 Paid Live 开播用例未成功，跳过')

    await turnOffPaidLiveDuringLive(ownerPage)
    paidLiveOn = false

    await expectAudienceEnteredLive(memberPage)
    const text = `e2e-paid-live-off-${Date.now()}`
    await sendChatMessage(memberPage, text)
    await expectLiveMessage(ownerPage, text)
  })
})
