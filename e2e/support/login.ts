import { expect, type Page, type Response } from '@playwright/test'
import type { E2EAccount } from './env'

export const LOGIN_API_PATH = '/appauth/login/mobile'
export const SEND_CODE_API_PATH = '/appauth/send_passcode'
/** lib/constants/auth.ts */
const AUTH_ERROR_SIGNUP_REQUIRED = 1154

export type LoginOutcome =
  | { kind: 'logged_in'; url: string }
  | { kind: 'signup_required'; detail: string }
  | { kind: 'rejected'; detail: string }
  | { kind: 'turnstile_blocked'; detail: string }
  | { kind: 'no_response'; detail: string }

export class LoginPage {
  constructor(readonly page: Page) {}

  get phoneInput() {
    return this.page.locator('input[name="phone"]')
  }

  get passcodeInput() {
    return this.page.locator('input[name="passcode"]')
  }

  /** 手机号输入框右侧的 Send Code / Resend Code 按钮 */
  get sendCodeButton() {
    return this.page.locator('form').getByRole('button', { name: /^(Send Code|Resend Code)$/ })
  }

  /** 发送成功后出现的倒计时（如 60s） */
  get countdown() {
    return this.page.locator('form span').filter({ hasText: /^\d+s$/ })
  }

  /** 登录表单的 Next 按钮（vConsole 里也有 type=submit 的按钮，所以按文字限定） */
  get submitButton() {
    return this.page.locator('form').getByRole('button', { name: 'Next', exact: true })
  }

  /** 仅在 next dev（NODE_ENV=development）下渲染 */
  get qrSwitchButton() {
    return this.page.getByRole('button', { name: /Log in with QR code/ })
  }

  get qrCanvas() {
    return this.page.locator('canvas')
  }

  /** 手机号输入框左侧的区号按钮 */
  get countryButton() {
    return this.page.locator('form button[type="button"]').first()
  }

  async goto(redirect?: string) {
    await this.page.goto(redirect ? `/login?redirect=${encodeURIComponent(redirect)}` : '/login')
    await this.phoneInput.waitFor({ state: 'visible' })
  }

  /** 通过 ISO（如 CN）或区号在国家选择器里选择 */
  async selectCountry(keyword: string) {
    await this.countryButton.click()
    const search = this.page.getByPlaceholder('Search country...')
    await search.fill(keyword)
    const items = this.page.locator('button[type="button"]').filter({ has: this.page.locator('span.flex-1') })
    await items.first().click()
  }
}

/** 等待某个 POST 接口的响应（忽略 308 重定向），超时返回 null */
function waitForApi(page: Page, pathPart: string, timeout: number): Promise<Response | null> {
  return page
    .waitForResponse(
      (r) => r.url().includes(pathPart) && r.request().method() === 'POST' && r.status() !== 308,
      { timeout },
    )
    .catch(() => null)
}

async function readJson(res: Response | null): Promise<any> {
  if (!res) return null
  try {
    return JSON.parse(await res.text())
  } catch {
    return null
  }
}

function hasTurnstileFrame(page: Page): boolean {
  return page.frames().some((f) => f.url().includes('challenges.cloudflare.com'))
}

export async function isCodeSent(login: LoginPage): Promise<boolean> {
  if ((await login.countdown.count()) > 0) return true
  return (await login.page.getByRole('button', { name: 'Resend Code' }).count()) > 0
}

export type LoginMethod = 'send_code' | 'direct_submit'

export interface LoginResult {
  outcome: LoginOutcome
  /** 实际走到提交登录的方式 */
  method: LoginMethod | null
  /** 过程记录，便于在报告里看到每一步发生了什么 */
  notes: string[]
}

export async function selectAccountCountry(login: LoginPage, account: E2EAccount) {
  const keyword = account.countryIso || (account.dialCode !== '+1' ? account.dialCode : '')
  if (!keyword) return
  const shown = (await login.countryButton.innerText()).replace(/\s+/g, '')
  if (shown.includes(account.dialCode)) return
  await login.selectCountry(keyword)
}

async function waitLeftLogin(page: Page, timeout = 20_000): Promise<boolean> {
  // 轮询 URL，避免 WebKit 下 waitForURL 等 load 时报 Navigation canceled
  return expect
    .poll(() => new URL(page.url()).pathname.startsWith('/login'), { timeout })
    .toBe(false)
    .then(() => true)
    .catch(() => false)
}

/**
 * 填验证码并提交。
 * 前端「Next」按钮在 Send Code 成功前是禁用的（canSubmit = codeSent && ...），但提交处理函数本身不检查 codeSent，
 * 所以 allowDisabled=true 时先在 DOM 上去掉 disabled，再用 form.requestSubmit 触发 React 的 onSubmit。
 * 只改测试浏览器里的 DOM，不改应用代码。
 */
async function submitPasscode(
  page: Page,
  login: LoginPage,
  passcode: string,
  allowDisabled: boolean,
): Promise<LoginOutcome> {
  await login.passcodeInput.fill(passcode)
  const loginResponsePromise = waitForApi(page, LOGIN_API_PATH, 30_000)

  if (allowDisabled && (await login.submitButton.isDisabled())) {
    await login.submitButton.evaluate((btn: HTMLButtonElement) => {
      btn.disabled = false
      btn.form!.requestSubmit(btn)
    })
  } else {
    await login.submitButton.click()
  }

  const res = await loginResponsePromise
  const body = await readJson(res)

  if (await waitLeftLogin(page)) {
    return { kind: 'logged_in', url: page.url() }
  }

  const errorText = (await page.locator('form p').allTextContents())
    .map((s) => s.trim())
    .filter(Boolean)
    .join(' | ')
  const code = body?.error?.code
  if (code === AUTH_ERROR_SIGNUP_REQUIRED || (await page.getByText('Enter your name').count()) > 0) {
    return { kind: 'signup_required', detail: '该手机号尚未注册，进入了注册流程' }
  }
  if (res || /incorrect|invalid|错误/i.test(errorText)) {
    return {
      kind: 'rejected',
      detail: `${res ? `登录接口 HTTP ${res.status()}` : '登录被拒绝'}${code ? ` code=${code}` : ''} ${body?.error?.message ?? ''} ${errorText}`.trim(),
    }
  }
  return { kind: 'no_response', detail: `登录接口没有响应。${errorText}`.trim() }
}

/**
 * 手机号 + 验证码登录：
 * 1. 打开 /login，选国家，填手机号
 * 2. 点 Send Code（会先做 Cloudflare Turnstile 人机校验，再调 send_passcode）
 * 3. 发送成功 → 填验证码，点 Next
 * 4. 发送被 Turnstile 挡住（且 fallbackDirectSubmit=true）→ 不发码，直接填验证码提交登录
 */
export async function loginWithPhoneCode(
  page: Page,
  account: E2EAccount,
  options: { sendCodeTimeout?: number; fallbackDirectSubmit?: boolean } = {},
): Promise<LoginResult> {
  const sendCodeTimeout = options.sendCodeTimeout ?? 20_000
  const fallbackDirectSubmit = options.fallbackDirectSubmit ?? true
  const notes: string[] = []
  const login = new LoginPage(page)
  await login.goto()

  await selectAccountCountry(login, account)
  notes.push(`区号按钮：${(await login.countryButton.innerText()).replace(/\s+/g, ' ').trim()}`)
  await login.phoneInput.fill(account.phone)

  await login.sendCodeButton.click()

  const deadline = Date.now() + sendCodeTimeout
  let sent = false
  let turnstileSeen = false
  while (Date.now() < deadline) {
    if (await isCodeSent(login)) {
      sent = true
      break
    }
    if (hasTurnstileFrame(page)) turnstileSeen = true
    await page.waitForTimeout(500)
  }

  if (sent) {
    notes.push('Send Code 成功（出现倒计时）')
    const outcome = await submitPasscode(page, login, account.passcode, false)
    return { outcome, method: 'send_code', notes }
  }

  if (turnstileSeen || hasTurnstileFrame(page)) {
    notes.push('点 Send Code 后 Cloudflare Turnstile 弹出「Verify you are human」人工勾选，send_passcode 未发出')
  } else {
    const inlineError = await page.locator('form p').allTextContents()
    notes.push(`Send Code 未成功：${inlineError.map((s) => s.trim()).filter(Boolean).join(' | ') || '无提示'}`)
  }

  if (!fallbackDirectSubmit) {
    return {
      outcome: { kind: 'turnstile_blocked', detail: notes[notes.length - 1] },
      method: null,
      notes,
    }
  }

  notes.push('改为不点 Send Code，直接填验证码提交登录')
  const outcome = await submitPasscode(page, login, account.passcode, true)
  return { outcome, method: 'direct_submit', notes }
}

export function describeLoginResult(result: LoginResult): string {
  const o = result.outcome
  const head = `${o.kind}${'detail' in o ? `：${o.detail}` : `：${o.url}`}`
  return [head, `方式=${result.method ?? '未提交'}`, ...result.notes].join('；')
}

/** 读取 localStorage 中 zustand 持久化的登录 token（fambase-auth-storage） */
export async function readStoredAuthToken(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    try {
      const raw = localStorage.getItem('fambase-auth-storage')
      if (!raw) return null
      const parsed = JSON.parse(raw)
      const token = (parsed?.state || parsed)?.token
      return typeof token === 'string' && token.length > 0 ? token : null
    } catch {
      return null
    }
  })
}
