import { test } from '../support/fixtures'
import { AUTH_FILE, getE2EAccount } from '../support/env'
import {
  GROUP_ID,
  MEMBER_AUTH_FILE,
  backToConversation,
  endLiveIfStarted,
  ensureLoggedIn,
  ensureMemberHasTopFansBadge,
  expectTopFansBadgeBesideSender,
  getMemberE2EAccount,
  joinLiveAsAudience,
  newIsolatedContext,
  readLoggedInUser,
  revokeMemberTopFansBadge,
  sendChatMessage,
  startWebcamLive,
  type BadgeGrantState,
  type LoggedInUser,
} from './twoAccountBadge'
import type { BrowserContext, Page } from '@playwright/test'

/**
 * 真实双账号徽章端到端：
 * 1. 群主在群成员资料里给第二个测试号设置 Top Fans 徽章（真实 UI，不拦截 grant 接口）。
 * 2. 成员在群会话里发一条消息，检查这条消息的名字旁边有徽章。
 * 3. 群主用 Web Camera 真开播，成员作为观众进入直播间发一条评论，再检查名字旁边有徽章。
 *
 * 两个账号各用一个 Playwright browser context，Cookie 和 localStorage 互相隔离。
 * 登录优先复用 e2e/.auth/user.json（群主）和 e2e/.auth/member-18284853162.json（成员）；
 * 登录态缺失或失效时，用手机号 + 固定验证码 2026 自己登录。
 * 后端测试环境还没接受 Cloudflare dummy Turnstile token 时，用例会 skip，不会假装通过。
 *
 * 直播依赖 Chromium 的假摄像头，所以直播用例只在 mobile-chrome 跑。
 */

test.use({
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  },
})

test.describe('双账号：设置徽章后会话和直播间消息带徽章', () => {
  test.describe.configure({ mode: 'serial', timeout: 180_000 })

  let ownerContext: BrowserContext | undefined
  let memberContext: BrowserContext | undefined
  let ownerPage: Page
  let memberPage: Page
  let memberUser: LoggedInUser
  let grant: BadgeGrantState | undefined
  let liveStartedByTest = false

  test.beforeAll(async ({ browser }, testInfo) => {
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

    memberUser = await readLoggedInUser(memberPage)
  })

  test.afterAll(async () => {
    try {
      if (ownerPage && liveStartedByTest) {
        await endLiveIfStarted(ownerPage, true)
      }
      if (ownerPage && grant?.grantedByTest && memberUser) {
        await revokeMemberTopFansBadge(ownerPage, memberUser).catch(() => {})
      }
    } finally {
      await memberContext?.close()
      await ownerContext?.close()
    }
  })

  test('群主给成员设置徽章后，成员在会话里发的消息名字旁有徽章', async () => {
    grant = await ensureMemberHasTopFansBadge(ownerPage, memberUser)
    await backToConversation(ownerPage)

    const text = `e2e-badge-chat-${Date.now()}`
    await memberPage.goto(`/conversation/${GROUP_ID}`, { waitUntil: 'domcontentloaded' })
    await sendChatMessage(memberPage, text)

    await expectTopFansBadgeBesideSender(ownerPage, text, grant.badgeName)
    await expectTopFansBadgeBesideSender(memberPage, text, grant.badgeName)
  })

  test('群主开播后，成员在直播间发的评论名字旁有徽章', async ({ browserName }) => {
    test.skip(browserName !== 'chromium', '直播需要 Chromium 假摄像头，mobile-safari 不跑这条')

    if (!grant) {
      grant = await ensureMemberHasTopFansBadge(ownerPage, memberUser)
    }

    const live = await startWebcamLive(ownerPage)
    liveStartedByTest = live.startedByTest

    await joinLiveAsAudience(memberPage)

    const text = `e2e-badge-live-${Date.now()}`
    await sendChatMessage(memberPage, text)

    await expectTopFansBadgeBesideSender(memberPage, text, grant.badgeName)
    await expectTopFansBadgeBesideSender(ownerPage, text, grant.badgeName)
  })
})
