import type { BrowserContext, Page } from '@playwright/test'
import { test, expect } from '../support/fixtures'
import {
  AUTH_FILE,
  GROUP_ID,
  MEMBER_AUTH_FILE,
  cancelEndLive,
  endLive,
  ensureLoggedIn,
  expectLiveMessage,
  flipCameraDuringLive,
  getE2EAccount,
  getMemberE2EAccount,
  joinLiveAsAudience,
  newIsolatedContext,
  openHostChatInput,
  sendChatMessage,
  startWebcamLive,
} from './live'

/**
 * 直播模块端到端：真实测试环境，不 mock 接口。
 * 组一个串行流程：群主开播 → 预览/直播中翻转摄像头 → 成员和主播互发消息 → Cancel 不关播、End Now 关播。
 * 开播依赖 Chromium 假摄像头和麦克风，两个测试账号各用一个隔离 context。
 * 群里已经有别人的直播时会跳过，不结束别人的直播。
 */

test.use({
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  },
})

test.describe('直播：开播、翻转摄像头、收发消息、关播', () => {
  test.describe.configure({ mode: 'serial', timeout: 240_000 })

  let ownerContext: BrowserContext | undefined
  let memberContext: BrowserContext | undefined
  let ownerPage: Page
  let memberPage: Page
  let liveStartedByTest = false
  let liveActive = false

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
    if (!ownerLogin.ok) {
      test.skip(true, `群主登录未完成：${ownerLogin.detail}`)
    }

    const memberLogin = await ensureLoggedIn(
      memberPage,
      memberContext,
      getMemberE2EAccount(),
      MEMBER_AUTH_FILE,
    )
    if (!memberLogin.ok) {
      test.skip(true, `成员登录未完成：${memberLogin.detail}`)
    }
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

  test('开播前预览页可翻转摄像头，并用 Web Camera 开播', async () => {
    const result = await startWebcamLive(ownerPage)
    if (!result.startedByTest) {
      test.skip(true, `群 ${GROUP_ID} 已有直播，等结束后重跑，避免影响别人`)
    }

    liveStartedByTest = true
    liveActive = true
    await expect(ownerPage.getByTitle('Close Live', { exact: true }).filter({ visible: true }).first()).toBeVisible()
  })

  test('直播中从 More 菜单翻转前后置摄像头', async () => {
    test.skip(!liveActive, '群主开播用例未成功，跳过')
    await flipCameraDuringLive(ownerPage)
  })

  test('直播间成员和主播互发消息，双方都能看到', async () => {
    test.skip(!liveActive, '群主开播用例未成功，跳过')
    await joinLiveAsAudience(memberPage)

    const memberText = `e2e-live-member-${Date.now()}`
    await sendChatMessage(memberPage, memberText)
    await expectLiveMessage(ownerPage, memberText)

    await openHostChatInput(ownerPage)
    const hostText = `e2e-live-host-${Date.now()}`
    await sendChatMessage(ownerPage, hostText)
    await expectLiveMessage(memberPage, hostText)
  })

  test('关播：Cancel 不结束，End Now 才结束', async () => {
    test.skip(!liveActive, '群主开播用例未成功，跳过')

    await cancelEndLive(ownerPage)
    liveActive = true

    await endLive(ownerPage)
    liveActive = false
  })
})
