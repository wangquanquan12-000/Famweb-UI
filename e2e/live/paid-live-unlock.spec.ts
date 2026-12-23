import type { BrowserContext, Page } from '@playwright/test'
import { test, expect } from '../support/fixtures'
import {
  AUTH_FILE,
  GROUP_ID,
  MEMBER_AUTH_FILE,
  endLive,
  ensureLoggedIn,
  getE2EAccount,
  getMemberE2EAccount,
  newIsolatedContext,
  openWebcamPreview,
  startLiveFromPreview,
} from './live'
import {
  PAID_PREVIEW_SECONDS,
  clickUnlockLive,
  configurePaidLiveInPreview,
  enterPaidLiveAsAudience,
  expectRechargeDialog,
  expectTicketStillLocked,
  expectUnlockOffer,
} from './paidLive'

/**
 * Paid Live 点击 Unlock Live 的两条轻量逻辑用例：
 * 1. send_ticket 成功 → 付费门禁消失。
 * 2. send_ticket 返回 6301 → 不进入直播间，弹出充值弹窗且门禁保留。
 * 两条都只 mock send_ticket / paid check_join，不 mock 开播、不扣金币、不走充值。
 */

test.use({
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  },
})

test.describe('Paid Live：Unlock Live 点击逻辑', () => {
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
    if (!ownerLogin.ok) test.skip(true, `群主登录未完成：${ownerLogin.detail}`)

    const memberLogin = await ensureLoggedIn(
      memberPage,
      memberContext,
      getMemberE2EAccount(),
      MEMBER_AUTH_FILE,
    )
    if (!memberLogin.ok) test.skip(true, `成员登录未完成：${memberLogin.detail}`)
  })

  test.afterEach(async () => {
    await memberPage?.unrouteAll().catch(() => {})
    if (liveActive && liveStartedByTest && ownerPage) {
      await endLive(ownerPage).catch(() => {})
    }
    liveActive = false
    liveStartedByTest = false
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

  async function startPaidLive() {
    if (!(await openWebcamPreview(ownerPage))) return false
    await configurePaidLiveInPreview(ownerPage, { previewSeconds: PAID_PREVIEW_SECONDS })
    await startLiveFromPreview(ownerPage)
    liveStartedByTest = true
    liveActive = true
    return true
  }

  async function enterPaidGate() {
    const state = await enterPaidLiveAsAudience(memberPage)
    if (state === 'free-join') {
      test.skip(true, '成员号等级达到免费进入门槛，无法验证付费解锁')
    }
    if (state === 'live') {
      throw new Error('Paid Live 已开启，但观众没有看到付费门禁')
    }
    await expectUnlockOffer(memberPage)
  }

  async function mockSendTicketSuccess() {
    await memberPage.route('**/v1/dm/live/send_ticket/', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ result: 'ok', data: {} }),
      }),
    )
    await memberPage.route('**/v1/dm/live/paid/check_join/', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ result: 1 }),
      }),
    )
  }

  async function mockSendTicketInsufficient() {
    await memberPage.route('**/v1/dm/live/send_ticket/', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 6301, message: 'Insufficient balance' } }),
      }),
    )
  }

  test('send_ticket 成功时点 Unlock Live 解锁门禁', async () => {
    if (!(await startPaidLive())) {
      test.skip(true, `群 ${GROUP_ID} 已有直播，等结束后重跑`)
    }
    await enterPaidGate()

    await mockSendTicketSuccess()
    await clickUnlockLive(memberPage)

    await expect(
      memberPage.getByRole('button', { name: /Unlock Live/ }).filter({ visible: true }).first(),
      '解锁成功后付费门禁应消失',
    ).toBeHidden({ timeout: 20_000 })
    await expect(memberPage.locator('[data-recharge-dialog="true"]')).toHaveCount(0)
  })

  test('send_ticket 返回 6301 时点 Unlock Live 不解锁并弹出充值弹窗', async () => {
    if (!(await startPaidLive())) {
      test.skip(true, `群 ${GROUP_ID} 已有直播，等结束后重跑`)
    }
    await enterPaidGate()

    await mockSendTicketInsufficient()
    await clickUnlockLive(memberPage)

    await expectRechargeDialog(memberPage)
    await expectTicketStillLocked(memberPage)
  })
})
