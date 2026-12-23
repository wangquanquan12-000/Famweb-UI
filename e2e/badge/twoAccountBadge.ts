import fs from 'node:fs'
import path from 'node:path'
import { devices, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { expect } from '../support/fixtures'
import { AUTH_DIR, AUTH_FILE, getE2EAccount, getE2EDeviceId, type E2EAccount } from '../support/env'
import { describeLoginResult, loginWithPhoneCode, readStoredAuthToken } from '../support/login'

/** 成员测试号 +86 18284853162。可用 E2E_MEMBER_PHONE 覆盖。 */
export const MEMBER_AUTH_FILE = path.join(AUTH_DIR, 'member-18284853162.json')
const MEMBER_PHONE = '18284853162'

/** Pandongyuan's Marketplace。成员号在这个群可以网页进入；Pandongyuan's group 对成员关闭了网页访问。 */
export const GROUP_ID = 'yMJWzJ6wWmYl'

export interface LoggedInUser {
  id: string
  username: string
  fullname: string
}

export interface BadgeGrantState {
  badgeName: string
  grantedByTest: boolean
}

export function getMemberE2EAccount(): E2EAccount {
  const raw = (process.env.E2E_MEMBER_PHONE || MEMBER_PHONE).trim()
  const phone = raw.replace(/\D/g, '').replace(/^86/, '')
  return {
    phone: phone || MEMBER_PHONE,
    dialCode: '+86',
    countryIso: 'CN',
    passcode: (process.env.E2E_PASSCODE || '2026').trim(),
  }
}

function deviceForProject(projectName: string) {
  const device = projectName === 'mobile-safari' ? devices['iPhone 13'] : devices['Pixel 7']
  const { defaultBrowserType: _ignored, ...contextDevice } = device
  return contextDevice
}

/** 新建一个隔离的浏览器会话：自己的 Cookie / localStorage，等同另一个测试人员。 */
export async function newIsolatedContext(
  browser: Browser,
  projectName: string,
  baseURL: string | undefined,
  storageStatePath: string | null,
): Promise<BrowserContext> {
  const context = await browser.newContext({
    ...deviceForProject(projectName),
    baseURL,
    storageState: storageStatePath && fs.existsSync(storageStatePath) ? storageStatePath : undefined,
  })
  await context.addInitScript(
    ({ deviceId }) => {
      try {
        sessionStorage.setItem('fambase-age-verified', 'true')
        localStorage.setItem('a2hs_prompt_last_shown_ts', String(Date.now()))
        if (deviceId) localStorage.setItem('fambase-device-id', deviceId)
      } catch {
        // 存储不可用时忽略
      }
    },
    { deviceId: getE2EDeviceId() },
  )
  await context.grantPermissions(['camera', 'microphone']).catch(() => {})
  return context
}

export async function dismissBlockingPrompts(page: Page) {
  for (const name of ['Got It', 'Not Now']) {
    const button = page.getByRole('button', { name, exact: true })
    if (await button.isVisible().catch(() => false)) {
      await button.click().catch(() => {})
    }
  }
}

/**
 * 上次直播被中断后，打开群会进开播预览，并弹出 “Live streaming quit unexpectedly, resume?”。
 * Cancel 会结束这场残留直播。观众侧 “Joining the Live...” 用右上角 Close 退出。
 * 会话徽章用例需要回到群聊，不能停在直播预览里找成员。
 */
export async function dismissStaleLiveUi(page: Page) {
  // 残留状态可能有三种：resume 弹窗、直播设置/预览页、直播结束页。
  // 每种都按 DOM 标记处理，并重复几轮，避免弹窗/路由异步地把 UI 再带回来。
  for (let attempt = 0; attempt < 3; attempt++) {
    await dismissBlockingPrompts(page)

    const resume = page.getByText('Live streaming quit unexpectedly, resume?')
    await resume.first().waitFor({ state: 'attached', timeout: attempt === 0 ? 5_000 : 1_500 }).catch(() => {})
    if ((await resume.count()) > 0) {
      const cancel = page
        .locator('[data-confirm-dialog-root="true"]')
        .getByRole('button', { name: 'Cancel', exact: true })
        .first()
      if ((await cancel.count()) > 0) {
        await cancel.click({ force: true, timeout: 8_000 }).catch(() => {})
        await resume.first().waitFor({ state: 'detached', timeout: 10_000 }).catch(() => {})
      }
    }

    const endView = page.locator('[data-e2e="live-end-view"]').filter({ visible: true }).first()
    if ((await endView.count()) > 0) {
      const close = endView.locator('[data-e2e="live-end-close"]').filter({ visible: true }).first()
      if ((await close.count()) > 0) {
        await close.click({ force: true, timeout: 8_000 }).catch(() => {})
      }
      await endView.waitFor({ state: 'detached', timeout: 10_000 }).catch(() => {})
    }

    const liveCreatePage = page.locator('[data-e2e="live-create-page"]').filter({ visible: true }).first()
    if ((await liveCreatePage.count()) > 0) {
      await page.goto(`/conversation/${GROUP_ID}`, { waitUntil: 'domcontentloaded' })
      await dismissBlockingPrompts(page)
      continue
    }

    const joining = page.getByText('Joining the Live...')
    if ((await joining.count()) > 0) {
      const close = page.getByRole('button', { name: 'Close', exact: true }).filter({ visible: true }).first()
      if ((await close.count()) > 0) {
        await close.click({ force: true, timeout: 8_000 }).catch(() => {})
      }
      continue
    }

    break
  }
}

async function pageLooksLoggedOut(page: Page): Promise<boolean> {
  const pathname = new URL(page.url()).pathname
  if (pathname.startsWith('/login')) return true
  if (await page.locator('input[name="phone"]').isVisible().catch(() => false)) return true
  const token = await readStoredAuthToken(page)
  return !token
}

/**
 * 打开群会话。已保存的登录态可用就直接用；没有或已失效时，用手机号 + 固定验证码自己登录。
 * 后端仍拒绝测试用 dummy Turnstile token 时，返回失败原因，由用例 skip。
 */
export async function ensureLoggedIn(
  page: Page,
  context: BrowserContext,
  account: E2EAccount,
  authFile: string,
): Promise<{ ok: true } | { ok: false; detail: string }> {
  await page.goto(`/conversation/${GROUP_ID}`, { waitUntil: 'domcontentloaded' })
  await dismissBlockingPrompts(page)

  const members = page.getByRole('button', { name: 'Members' })
  await Promise.race([
    members.waitFor({ state: 'visible', timeout: 20_000 }),
    page.locator('input[name="phone"]').waitFor({ state: 'visible', timeout: 20_000 }),
  ]).catch(() => {})

  // 已登录时，手机宽度可能停在会话列表，那里没有 Members 按钮。
  // 不能因为看不到 Members 就重新走登录页。
  if (!(await pageLooksLoggedOut(page))) {
    if (!(await members.isVisible().catch(() => false))) {
      const marketplace = page.getByRole('heading', { name: "Pandongyuan's Marketplace", exact: true }).first()
      if (await marketplace.isVisible().catch(() => false)) {
        await marketplace.click()
      } else {
        await page.goto(`/conversation/${GROUP_ID}`, { waitUntil: 'domcontentloaded' })
      }
      await dismissBlockingPrompts(page)
    }
    return { ok: true }
  }

  const result = await loginWithPhoneCode(page, account)
  if (result.outcome.kind !== 'logged_in') {
    return { ok: false, detail: describeLoginResult(result) }
  }

  fs.mkdirSync(AUTH_DIR, { recursive: true })
  await context.storageState({ path: authFile })

  await page.goto(`/conversation/${GROUP_ID}`, { waitUntil: 'domcontentloaded' })
  await dismissBlockingPrompts(page)
  await expect(members).toBeVisible({ timeout: 20_000 })
  return { ok: true }
}

export async function readLoggedInUser(page: Page): Promise<LoggedInUser> {
  const user = await page.evaluate(() => {
    try {
      const raw = localStorage.getItem('fambase-auth-storage')
      if (!raw) return null
      const parsed = JSON.parse(raw)
      const state = parsed?.state || parsed
      const u = state?.user || {}
      return {
        id: typeof u.id === 'string' ? u.id : '',
        username: typeof u.username === 'string' ? u.username : '',
        fullname: typeof u.fullname === 'string' ? u.fullname : '',
      }
    } catch {
      return null
    }
  })
  if (!user || (!user.username && !user.fullname && !user.id)) {
    throw new Error('登录后 localStorage 里没有用户信息，无法确认成员是谁')
  }
  return user
}

export async function openGroupMembers(page: Page) {
  await page.goto(`/conversation/${GROUP_ID}`, { waitUntil: 'domcontentloaded' })
  await dismissBlockingPrompts(page)
  await dismissStaleLiveUi(page)

  const members = page.getByRole('button', { name: 'Members' })
  await members.click({ timeout: 15_000 })
  const details = page.getByText('Group Details', { exact: true })
  const opened = await details.waitFor({ state: 'visible', timeout: 15_000 }).then(() => true).catch(() => false)
  if (opened) return

  // 打开详情的过程中，残留直播预览可能又盖上来。结束它再进成员列表。
  await dismissStaleLiveUi(page)
  await page.goto(`/conversation/${GROUP_ID}`, { waitUntil: 'domcontentloaded' })
  await dismissStaleLiveUi(page)
  await members.click({ timeout: 15_000 })
  await expect(details).toBeVisible({ timeout: 20_000 })
}

async function findMemberRow(page: Page, member: LoggedInUser) {
  const search = page.getByPlaceholder('Search')
  // Group Details 会先转圈，成员列表和搜索框出来之前不要判定找不到人。
  await Promise.race([
    search.waitFor({ state: 'visible', timeout: 20_000 }),
    page.locator('p').filter({ hasText: /^@/ }).first().waitFor({ state: 'visible', timeout: 20_000 }),
  ]).catch(() => {})

  if (await search.isVisible().catch(() => false)) {
    const keyword = member.username || member.fullname
    if (keyword) {
      await search.fill(keyword)
    }
  }

  const candidates = [member.username, member.fullname].filter(Boolean)
  for (const name of candidates) {
    const byUsername = page.getByText(`@${name}`, { exact: true })
    if (await byUsername.first().waitFor({ state: 'visible', timeout: 15_000 }).then(() => true).catch(() => false)) {
      return byUsername.first().locator('xpath=ancestor::div[contains(@class,"w-full")][1]')
    }
    const byNickname = page.getByText(name, { exact: true })
    if (await byNickname.first().waitFor({ state: 'visible', timeout: 5_000 }).then(() => true).catch(() => false)) {
      return byNickname.first().locator('xpath=ancestor::div[contains(@class,"w-full")][1]')
    }
  }
  throw new Error(
    `群 ${GROUP_ID} 的成员列表里找不到第二个测试号（username=${member.username || '空'}，fullname=${member.fullname || '空'}）`,
  )
}

async function openMemberActionMenu(page: Page, member: LoggedInUser) {
  await openGroupMembers(page)
  let row
  try {
    row = await findMemberRow(page, member)
  } catch (error) {
    const resume = page.getByText('Live streaming quit unexpectedly, resume?')
    const preview = page.getByRole('button', { name: 'Start Live', exact: true })
    if ((await resume.count()) === 0 && (await preview.count()) === 0) throw error
    await dismissStaleLiveUi(page)
    await openGroupMembers(page)
    row = await findMemberRow(page, member)
  }
  await row.click()
  const more = page.locator('img[src*="profileMore"]')
  await expect(more).toBeVisible({ timeout: 15_000 })
  await more.click()
}

async function readBadgeNameFromMemberRow(page: Page, member: LoggedInUser): Promise<string> {
  const row = await findMemberRow(page, member)
  const spans = await row.locator('span').allTextContents()
  const ignore = new Set(
    [member.username, member.fullname, `@${member.username}`, `@${member.fullname}`].filter(Boolean),
  )
  for (const text of spans.map((s) => s.trim()).filter(Boolean)) {
    if (ignore.has(text)) continue
    if (/^\d+$/.test(text)) continue
    return text
  }
  return ''
}

/** 群主通过成员资料菜单给成员设置 Top Fans 徽章。已经有徽章时复用，不重复授予。 */
export async function ensureMemberHasTopFansBadge(
  ownerPage: Page,
  member: LoggedInUser,
): Promise<BadgeGrantState> {
  await openMemberActionMenu(ownerPage, member)

  const remove = ownerPage.getByRole('button', { name: 'Remove Top Fans Badge' })
  const set = ownerPage.getByRole('button', { name: 'Set Top Fans Badge' })
  await Promise.race([
    remove.waitFor({ state: 'visible', timeout: 15_000 }),
    set.waitFor({ state: 'visible', timeout: 15_000 }),
  ]).catch(() => {})

  if (await remove.isVisible().catch(() => false)) {
    const existing = await readBadgeNameFromMemberRow(ownerPage, member)
    await ownerPage.keyboard.press('Escape')
    return { badgeName: existing || 'TOP', grantedByTest: false }
  }

  await expect(set, '群主的成员操作菜单里应有 Set Top Fans Badge').toBeVisible()
  await set.click()

  const dialog = ownerPage.getByRole('heading', { name: 'Set Top Fans Badge' })
  await expect(dialog).toBeVisible({ timeout: 15_000 })

  const tier = ownerPage.getByRole('button', { name: /Tier 1\b/ }).first()
  await tier.click()
  const badgeName = (await tier.locator('span.truncate').innerText()).trim()

  await ownerPage.getByRole('button', { name: '7 Days', exact: true }).click()
  await ownerPage.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(dialog).toBeHidden({ timeout: 20_000 })

  return { badgeName: badgeName || 'TOP', grantedByTest: true }
}

export async function revokeMemberTopFansBadge(ownerPage: Page, member: LoggedInUser) {
  await openMemberActionMenu(ownerPage, member)
  const remove = ownerPage.getByRole('button', { name: 'Remove Top Fans Badge' })
  if (!(await remove.isVisible().catch(() => false))) return
  await remove.click()
  await ownerPage.getByRole('button', { name: 'Remove', exact: true }).click()
  await expect(ownerPage.getByText('Remove Top Fans Badge?')).toBeHidden({ timeout: 15_000 }).catch(() => {})
}

export async function backToConversation(page: Page) {
  // 成员操作菜单会盖住返回按钮。先关掉菜单，再关 Group Details。
  // 不要点会话页自己的返回：手机宽度下那个按钮会退回会话列表 /conversation。
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Escape')
  }

  const details = page.getByText('Group Details', { exact: true })
  if (await details.isVisible().catch(() => false)) {
    const detailsBack = page
      .locator('header')
      .filter({ hasText: 'Group Details' })
      .getByRole('button', { name: 'Back' })
    if (await detailsBack.isVisible().catch(() => false)) {
      await detailsBack.click({ timeout: 8_000 }).catch(() => {})
    }
  }

  // 直接打开这个群的会话。已经在同一地址时 reload，避免停在详情层或列表。
  await page.goto(`/conversation/${GROUP_ID}`, { waitUntil: 'domcontentloaded' })
  if (!page.url().includes(`/conversation/${GROUP_ID}`)) {
    await page.goto(`/conversation/${GROUP_ID}`, { waitUntil: 'domcontentloaded' })
  }
  await page.reload({ waitUntil: 'domcontentloaded' })
  await dismissBlockingPrompts(page)
  await expect(page.getByPlaceholder('Message...').last()).toBeVisible({ timeout: 20_000 })
}

export async function sendChatMessage(page: Page, text: string) {
  await dismissBlockingPrompts(page)
  const input = page.getByPlaceholder('Message...').filter({ visible: true }).first()
  await expect(input).toBeVisible({ timeout: 20_000 })
  await input.click()
  await input.fill(text)
  await input.press('Enter')
  await expect(page.getByText(text, { exact: true }).last()).toBeVisible({ timeout: 20_000 })
}

/**
 * 用唯一消息正文定位这条消息，再看同一条消息的发送者行里，名字旁边有没有徽章名。
 * 发送者行顺序：VIP、等级、Top Fans、昵称。
 */
export async function expectTopFansBadgeBesideSender(page: Page, messageText: string, badgeName: string) {
  const content = page.getByText(messageText, { exact: true }).last()
  await expect(content).toBeVisible({ timeout: 30_000 })
  const block = content.locator('xpath=ancestor::div[contains(@class,"flex-1") and contains(@class,"min-w-0")][1]')
  const senderRow = block.locator('div.flex.items-center.gap-1.mb-1').first()
  await expect(
    senderRow.getByText(badgeName, { exact: true }),
    `消息「${messageText}」的名字旁边应有 Top Fans 徽章 ${badgeName}`,
  ).toBeVisible({ timeout: 20_000 })
}

export async function startWebcamLive(ownerPage: Page) {
  await ownerPage.goto(`/conversation/${GROUP_ID}`, { waitUntil: 'domcontentloaded' })
  await dismissBlockingPrompts(ownerPage)

  const hostClose = ownerPage.getByTitle('Close Live').first()
  if (await hostClose.isVisible().catch(() => false)) {
    return { startedByTest: true }
  }

  const alreadyLive = ownerPage.locator('[data-conversation-live-id]')
  if (await alreadyLive.isVisible().catch(() => false)) {
    return { startedByTest: false }
  }

  await ownerPage.locator('[title="Start Live"]').click()
  await expect(ownerPage.getByText('Start Live With', { exact: true })).toBeVisible({ timeout: 10_000 })
  await ownerPage.getByText('Web Camera', { exact: true }).click()

  const previewStart = ownerPage.getByRole('button', { name: 'Start Live', exact: true })
  await expect(previewStart).toBeVisible({ timeout: 30_000 })
  await previewStart.click()

  await expect(ownerPage.getByTitle('Close Live').first()).toBeVisible({ timeout: 40_000 })
  return { startedByTest: true }
}

export async function joinLiveAsAudience(memberPage: Page) {
  await memberPage.goto(`/conversation/${GROUP_ID}`, { waitUntil: 'domcontentloaded' })
  await dismissBlockingPrompts(memberPage)

  const liveInput = memberPage.getByPlaceholder('Message...')
  const banner = memberPage.locator('[data-conversation-live-id]')
  // 直播间同时挂着手机和桌面两套底部栏，各有一个 Like。只认当前看得见的那个。
  const audienceLike = memberPage.getByTitle('Like').filter({ visible: true }).first()

  // 观众进入会话后可能自动打开直播间；没有自动打开时点顶部 “xxx is Live” 横幅。
  const opened = await Promise.race([
    audienceLike.waitFor({ state: 'visible', timeout: 8_000 }).then(() => 'live'),
    banner.waitFor({ state: 'visible', timeout: 15_000 }).then(() => 'banner'),
  ]).catch(() => 'none')

  if (opened !== 'live' && (await banner.isVisible().catch(() => false))) {
    await banner.click()
  }

  await expect(audienceLike, '成员应进入直播间（底部有 Like）').toBeVisible({ timeout: 30_000 })
  await expect(liveInput.filter({ visible: true }).first()).toBeVisible({ timeout: 15_000 })
}

export async function endLiveIfStarted(ownerPage: Page, startedByTest: boolean) {
  if (!startedByTest) return
  const close = ownerPage.getByTitle('Close Live').first()
  if (!(await close.isVisible().catch(() => false))) return
  await close.click({ timeout: 8_000 }).catch(() => {})
  const endNow = ownerPage.getByRole('button', { name: 'End Now', exact: true })
  if (await endNow.isVisible().catch(() => false)) {
    await endNow.click({ timeout: 8_000 }).catch(() => {})
  }
}

export { AUTH_FILE, getE2EAccount }
