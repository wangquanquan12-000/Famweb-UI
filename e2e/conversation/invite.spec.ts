import type { Page } from '@playwright/test'
import { test, expect } from '../support/fixtures'
import { getE2EAccount } from '../support/env'
import { LoginPage, isCodeSent, selectAccountCountry } from '../support/login'
import { seedConversationAuth, type SessionFixture } from './support'
import { mockHallApi, parseRequestBody } from './hall/support'

/**
 * 邀请加群：/conversation?invite=CODE
 * - 已登录：直接 POST /v1/core/invite/accept/ → 列表带回新群 → 进入群大厅
 * - 未登录：先跳 /login?redirect=（redirect 保留 invite），在登录页真实提交表单，
 *   登录成功后应用按 redirect 自动回到邀请链接并继续加群
 * - 无 invite 参数：不触发加群请求
 * 只 mock 邀请/会话业务接口；登录接口放行到真实后端，复用 e2e/setup 已跑通的
 * Send Code + 固定验证码流程。其余用例的登录态仍用 seedConversationAuth 注入。
 */
const INVITE_CODE = 'e2e-invite-code'
const INVITED_GROUP_ID = 'e2e-g-invited'
const INVITED_GROUP_NAME = 'Invited Group'

function ok(data: unknown) {
  return { result: 'ok', data }
}

/** 新群一开始就在列表 fixture 里：accept 成功后 loadSessions 会把它带回并进入大厅 */
const INVITE_SESSIONS: SessionFixture[] = [
  {
    id: INVITED_GROUP_ID,
    type: 2,
    group_name: INVITED_GROUP_NAME,
    member_count: 3,
    last_message_content: 'Welcome',
    last_message_timestamp: 1_700_000_100,
    unread_count: 0,
  },
]

interface InviteApiHandle {
  /** 已到达的接受邀请请求体（按到达顺序） */
  acceptBodies: Array<Record<string, unknown>>
}

async function mockInviteJoinApi(page: Page): Promise<InviteApiHandle> {
  const handle: InviteApiHandle = { acceptBodies: [] }
  await mockHallApi(page, { sessions: INVITE_SESSIONS })
  // 认证类接口放行到真实后端：mockConversationApi 的 catch-all 会把登录响应吞成空对象，
  // 而登录流程本身已由 e2e/setup/auth.setup.ts 与 e2e/login/login.spec.ts 覆盖。
  await page.route('**/api/fapi/v1/core/appauth/**', (route) => route.continue())
  await page.route('**/api/fapi/v1/core/invite/accept/**', (route) => {
    handle.acceptBodies.push(parseRequestBody(route))
    return route.fulfill({
      json: ok({
        invite_group_info: {
          id: INVITED_GROUP_ID,
          group_name: INVITED_GROUP_NAME,
          portrait: '',
        },
      }),
    })
  })
  return handle
}

/**
 * 在跳转后的 /login?redirect=... 页面上走真实表单登录（不重新导航，保留 redirect）。
 * Send Code 依赖 Cloudflare Turnstile；被挡住时沿用 e2e/support/login.ts 的既有 fallback：
 * 去掉 Next 的 disabled 后用 form.requestSubmit 触发真实 React onSubmit。
 */
async function loginThroughForm(page: Page) {
  const account = getE2EAccount()
  test.skip(!account, 'E2E_PHONE=none，跳过需要真实登录的用例')

  const login = new LoginPage(page)
  // /login 默认区号是 +1，测试账号是 +86；沿用 setup 的区号选择逻辑，否则后端会判验证码错误
  await selectAccountCountry(login, account!)
  await login.phoneInput.fill(account!.phone)
  await login.sendCodeButton.click()

  const deadline = Date.now() + 20_000
  let codeSent = false
  while (Date.now() < deadline && !codeSent) {
    codeSent = await isCodeSent(login)
    if (!codeSent) await page.waitForTimeout(500)
  }

  await login.passcodeInput.fill(account!.passcode)
  if (codeSent) {
    await login.submitButton.click()
  } else {
    await login.submitButton.evaluate((btn: HTMLButtonElement) => {
      btn.disabled = false
      btn.form!.requestSubmit(btn)
    })
  }

  // 登录成功后 LoginForm 会 router.replace(redirect)，等待离开 /login
  await expect
    .poll(() => new URL(page.url()).pathname.startsWith('/login'), { timeout: 30_000 })
    .toBe(false)
}

async function expectJoinedHall(page: Page) {
  await expect(page).toHaveURL(new RegExp(`/conversation/${INVITED_GROUP_ID}$`), {
    timeout: 30_000,
  })
  await expect(page.getByTestId('chat-input')).toBeVisible({ timeout: 30_000 })
}

function expectAcceptBody(body: Record<string, unknown>) {
  expect(body.invite_code).toBe(INVITE_CODE)
  expect(String(body.source_type)).toBe('2')
  expect(String(body.confirm_sensitive)).toBe('0')
}

test.describe('会话模块 - 邀请加群', () => {
  test('已登录访问邀请链接：直接接受邀请并进入群大厅', async ({ page }) => {
    const api = await mockInviteJoinApi(page)
    await seedConversationAuth(page)
    await page.goto(`/conversation?invite=${INVITE_CODE}`, { waitUntil: 'domcontentloaded' })

    await expectJoinedHall(page)
    expect(api.acceptBodies.length).toBeGreaterThan(0)
    expectAcceptBody(api.acceptBodies[0])
    // 进入大厅后 URL 上的 invite 参数被清掉
    await expect(page).not.toHaveURL(/invite=/)
  })

  test('未登录访问邀请链接：带 redirect 跳登录，真实表单登录后继续加群', async ({ page }) => {
    const api = await mockInviteJoinApi(page)
    await page.goto(`/conversation?invite=${INVITE_CODE}`, { waitUntil: 'domcontentloaded' })

    await expect(page).toHaveURL(/\/login/, { timeout: 30_000 })
    const redirect = new URL(page.url()).searchParams.get('redirect')
    expect(redirect).toContain(`invite=${INVITE_CODE}`)
    expect(api.acceptBodies).toHaveLength(0)

    // 真实提交登录表单；应用自己按 redirect 回到邀请链接，不需要测试代跳
    await loginThroughForm(page)

    await expectJoinedHall(page)
    expect(api.acceptBodies.length).toBeGreaterThan(0)
    expectAcceptBody(api.acceptBodies[0])
  })

  test('普通会话列表不带 invite 时不触发加群请求', async ({ page }) => {
    const api = await mockInviteJoinApi(page)
    await seedConversationAuth(page)
    await page.goto('/conversation', { waitUntil: 'domcontentloaded' })

    await expect(page.getByTestId('session-filter-single')).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(300)
    expect(api.acceptBodies).toHaveLength(0)
  })
})
