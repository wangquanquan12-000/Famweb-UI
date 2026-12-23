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
  hideDevOverlays,
  joinLiveAsAudience,
  newIsolatedContext,
  openWebcamPreview,
  startLiveFromPreview,
} from './live'
import { disablePaidLiveInPreview } from './paidLive'
import { ensureMemberBalance } from './customGift'
import {
  closeContributionRanking,
  expectGiftMessage,
  readMemberDiamonds,
  readMemberUserId,
  sendCheapestGift,
  trackLiveGiftRequests,
  type LiveGiftState,
} from './liveGift'

/** 直播间普通礼物：真实双账号 + 真实 send_gift + 真实 socket/contribution API。 */

test.use({
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  },
})

test.describe('直播间普通礼物', () => {
  test.describe.configure({ mode: 'serial', timeout: 120_000 })

  let ownerContext: BrowserContext | undefined
  let memberContext: BrowserContext | undefined
  let ownerPage: Page
  let memberPage: Page
  let state: LiveGiftState
  let memberUserId = ''
  let liveStartedByTest = false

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

    state = { requests: [] }
    memberUserId = readMemberUserId()
    trackLiveGiftRequests(memberPage, state)
    // 两条用例各送一次最低价礼物，准备足够余额，避免 6301 打断链路。
    await ensureMemberBalance(memberPage, 100)
  })

  test.afterAll(async () => {
    try {
      if (liveStartedByTest && ownerPage) await endLive(ownerPage).catch(() => {})
    } finally {
      await memberContext?.close()
      await ownerContext?.close()
    }
  })

  test('开播并让观众进入直播间', async () => {
    if (!(await openWebcamPreview(ownerPage))) {
      test.skip(true, `群 ${GROUP_ID} 已有直播，等结束后重跑`)
    }
    await hideDevOverlays(ownerPage)
    await disablePaidLiveInPreview(ownerPage)
    await startLiveFromPreview(ownerPage)
    liveStartedByTest = true
    await joinLiveAsAudience(memberPage)
  })

  test('观众真实送出普通礼物，payload/余额/礼物消息正确', async () => {
    if (!liveStartedByTest) test.skip(true, '当前没有由本用例开启的直播')

    const sent = await sendCheapestGift(memberPage, state)
    await expectGiftMessage(ownerPage, sent.giftId, memberUserId)
  })

  test('真实送礼后贡献榜中成员钻石数增加', async () => {
    if (!liveStartedByTest) test.skip(true, '当前没有由本用例开启的直播')

    const before = await readMemberDiamonds(ownerPage, memberUserId)
    await closeContributionRanking(ownerPage)

    const sent = await sendCheapestGift(memberPage, state)

    let after = before
    await expect
      .poll(
        async () => {
          after = await readMemberDiamonds(ownerPage, memberUserId)
          return after > before
        },
        { timeout: 20_000, intervals: [1000, 2000, 3000] },
      )
      .toBe(true)
    await closeContributionRanking(ownerPage)
    expectAfterGreaterThan(after, before, sent.price)
  })
})

function expectAfterGreaterThan(after: number, before: number, price: number) {
  if (!(after > before)) {
    throw new Error(`贡献榜钻石未增加：before=${before} after=${after} giftPrice=${price}`)
  }
}
