import type { BrowserContext, Page } from '@playwright/test'
import { test } from '../support/fixtures'
import {
  AUTH_FILE,
  GROUP_ID,
  MEMBER_AUTH_FILE,
  endLive,
  ensureLoggedIn,
  getE2EAccount,
  getMemberE2EAccount,
  hideDevOverlays,
  joinLiveAsAudience,
  newIsolatedContext,
  openWebcamPreview,
  startLiveFromPreview,
} from './live'
import { disablePaidLiveInPreview } from './paidLive'
import {
  cleanupCustomGiftsViaUi,
  createCustomGift,
  deleteCustomGift,
  enableCustomGift,
  ensureMemberBalance,
  mockCustomGiftApis,
  sendCustomGiftAsAudience,
  type CustomGiftState,
} from './customGift'

/** 自定义礼物：真实 create/open/delete/send；图片上传和 feature flag mock。 */

test.use({
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  },
})

test.describe('直播间自定义礼物：观众真实送礼', () => {
  test.describe.configure({ mode: 'serial', timeout: 120_000 })

  let ownerContext: BrowserContext | undefined
  let memberContext: BrowserContext | undefined
  let ownerPage: Page
  let memberPage: Page
  let state: CustomGiftState
  let liveStartedByTest = false
  let giftName = ''
  const giftPrice = 123

  test.beforeAll(async ({ browser }, testInfo) => {
    test.setTimeout(240_000)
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

    state = { requests: [], gifts: [] }
    giftName = `E${Date.now().toString().slice(-8)}`
    await mockCustomGiftApis(ownerPage, state)
    await mockCustomGiftApis(memberPage, state)
    await ensureMemberBalance(memberPage, giftPrice)
  })

  test.afterAll(async () => {
    try {
      if (liveStartedByTest && ownerPage) await endLive(ownerPage).catch(() => {})
    } finally {
      await memberContext?.close()
      await ownerContext?.close()
    }
  })

  test('预览页创建 1 金币自定义礼物', async () => {
    if (!(await openWebcamPreview(ownerPage))) {
      test.skip(true, `群 ${GROUP_ID} 已有直播，等结束后重跑`)
    }
    await hideDevOverlays(ownerPage)
    await disablePaidLiveInPreview(ownerPage)
    await cleanupCustomGiftsViaUi(ownerPage, state)
    await createCustomGift(ownerPage, state, giftName, giftPrice)
  })

  test('观众真实送出自定义礼物，最后清理', async () => {
    const previewStart = ownerPage
      .getByRole('button', { name: 'Start Live', exact: true })
      .filter({ visible: true })
      .first()
    if (!(await previewStart.isVisible().catch(() => false))) {
      test.skip(true, '预览页未打开，无法开播')
    }
    await startLiveFromPreview(ownerPage)
    liveStartedByTest = true

    await enableCustomGift(ownerPage, state)
    await joinLiveAsAudience(memberPage)
    await sendCustomGiftAsAudience(memberPage, state, giftName)
    await deleteCustomGift(ownerPage, state, giftName)
  })
})
