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
import {
  createLiveGoal,
  createLivePoll,
  deleteLiveGoal,
  deleteLivePoll,
  editLiveGoal,
  mockLiveSettingsApi,
  setWatermark,
  toggleDiamonds,
  updateLiveTitle,
  type LiveSettingsState,
} from './liveFeatures'

/** 直播配置类功能：主播端真实 API + 观众端 UI 联动。 */

test.use({
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  },
})

test.describe('直播设置：水印、钻石、标题、Poll/Goal 跨端', () => {
  test.describe.configure({ mode: 'serial', timeout: 120_000 })

  let ownerContext: BrowserContext | undefined
  let memberContext: BrowserContext | undefined
  let ownerPage: Page
  let memberPage: Page
  let state: LiveSettingsState
  let liveStartedByTest = false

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

    state = { requests: [] }
    await mockLiveSettingsApi(ownerPage, state)
  })

  test.afterAll(async () => {
    try {
      if (liveStartedByTest && ownerPage) await endLive(ownerPage).catch(() => {})
    } finally {
      await memberContext?.close()
      await ownerContext?.close()
    }
  })

  test('预览页设置水印后回显为开启并居中', async () => {
    if (!(await openWebcamPreview(ownerPage))) {
      test.skip(true, `群 ${GROUP_ID} 已有直播，等结束后重跑`)
    }
    await hideDevOverlays(ownerPage)
    await disablePaidLiveInPreview(ownerPage)
    await setWatermark(ownerPage)
  })

  test('直播中切换钻石显隐并让成员进房', async () => {
    const previewStart = ownerPage
      .getByRole('button', { name: 'Start Live', exact: true })
      .filter({ visible: true })
      .first()
    if (!(await previewStart.isVisible().catch(() => false))) {
      test.skip(true, '预览页未打开，无法开播')
    }
    await startLiveFromPreview(ownerPage)
    liveStartedByTest = true

    await toggleDiamonds(ownerPage, state)
    await joinLiveAsAudience(memberPage)
    await hideDevOverlays(memberPage)
  })

  test('直播中修改标题，payload 正确且再次打开能回显', async () => {
    if (!liveStartedByTest) test.skip(true, '当前没有由本用例开启的直播')
    const title = `e2e-live-title-${Date.now()}`
    await updateLiveTitle(ownerPage, state, title)
  })

  test('主播创建并删除投票，观众端 banner 同步出现和消失', async () => {
    if (!liveStartedByTest) test.skip(true, '当前没有由本用例开启的直播')
    const question = `e2e-poll-${Date.now()}`
    await createLivePoll(ownerPage, state, question)

    const memberBanner = memberPage.locator('[data-e2e="live-poll-banner"]').filter({ visible: true }).first()
    await expect(memberBanner, '观众端应看到 Poll banner').toContainText(question, { timeout: 25_000 })

    await deleteLivePoll(ownerPage, state)
    await expect(memberBanner, '删除后观众端 Poll banner 应消失').toHaveCount(0, { timeout: 25_000 })
  })

  test('主播创建、编辑并删除目标，观众端 banner 同步更新和消失', async () => {
    if (!liveStartedByTest) test.skip(true, '当前没有由本用例开启的直播')

    const description = `e2e-goal-${Date.now()}`
    await createLiveGoal(ownerPage, state, description)
    const memberBanner = memberPage.locator('[data-e2e="live-goal-banner"]').filter({ visible: true }).first()
    await expect(memberBanner, '观众端应看到 Goal banner').toContainText(description, { timeout: 25_000 })

    const editedDescription = `${description}-edited`
    await editLiveGoal(ownerPage, state, editedDescription)
    await expect(memberBanner, '编辑后观众端 Goal banner 应更新').toContainText(editedDescription, {
      timeout: 25_000,
    })

    await deleteLiveGoal(ownerPage, state)
    await expect(memberBanner, '删除后观众端 Goal banner 应消失').toHaveCount(0, { timeout: 25_000 })
  })
})
