import path from 'node:path'
import { expect, type Page } from '@playwright/test'
import type { E2EAccount } from '../support/env'
import {
  LoginPage,
  describeLoginResult,
  loginWithPhoneCode,
  readStoredAuthToken,
} from '../support/login'

/**
 * 注册用的未注册手机号。不要用已注册的测试号（18284853161 / 18284853162），
 * 已注册号提交验证码后会直接登录，进不了注册流程。
 * 完整注册成功后，这个号就变成已注册，下次不能再走完整注册。
 */
export function getSignupE2EAccount(): E2EAccount | null {
  const raw = (process.env.E2E_SIGNUP_PHONE || '').trim()
  if (!raw || raw.toLowerCase() === 'none') return null

  let dialCode = (process.env.E2E_SIGNUP_DIAL_CODE || process.env.E2E_DIAL_CODE || '+86').trim()
  if (!dialCode.startsWith('+')) dialCode = `+${dialCode}`

  let phone = raw
  if (raw.startsWith('+')) {
    const compact = raw.replace(/[^\d+]/g, '')
    phone = compact.startsWith(dialCode) ? compact.slice(dialCode.length) : compact.slice(1)
  }
  phone = phone.replace(/\D/g, '')
  if (!phone) return null

  const countryIso =
    process.env.E2E_SIGNUP_COUNTRY_ISO?.trim().toUpperCase() ||
    process.env.E2E_COUNTRY_ISO?.trim().toUpperCase() ||
    (dialCode === '+86' ? 'CN' : undefined)

  return {
    phone,
    dialCode,
    countryIso,
    passcode: (process.env.E2E_PASSCODE || '2026').trim(),
  }
}

export const SIGNUP_AVATAR_FILE = path.join(process.cwd(), 'public/common/def_avatar.png')

export class SignupPage {
  constructor(readonly page: Page) {}

  get nameTitle() {
    return this.page.getByRole('heading', { name: 'Enter your name', exact: true })
  }

  get birthdayTitle() {
    return this.page.getByRole('heading', { name: 'Select your birthday', exact: true })
  }

  get usernameTitle() {
    return this.page.getByRole('heading', { name: 'Create a username', exact: true })
  }

  get avatarTitle() {
    return this.page.getByRole('heading', { name: 'Last Step!', exact: true })
  }

  get nameInput() {
    return this.page.getByPlaceholder('Name', { exact: true })
  }

  get usernameInput() {
    return this.page.getByPlaceholder('Username', { exact: true })
  }

  get nextButton() {
    return this.page.getByRole('button', { name: 'Next', exact: true })
  }

  get backButton() {
    return this.page.getByRole('button', { name: 'Back', exact: true })
  }

  get ageBlockedMessage() {
    return this.page.getByText('Sorry, looks like you are NOT eligible for Fambase.')
  }

  get loginPhoneInput() {
    return this.page.locator('input[name="phone"]')
  }
}

export type ReachSignupResult =
  | { kind: 'signup' }
  | { kind: 'already_registered'; detail: string }
  | { kind: 'blocked'; detail: string }

/** 用未注册手机号走登录页，直到出现注册第一步「Enter your name」。 */
export async function reachSignupNameStep(page: Page, account: E2EAccount): Promise<ReachSignupResult> {
  const result = await loginWithPhoneCode(page, account, { fallbackDirectSubmit: false })
  const summary = describeLoginResult(result)

  if (result.outcome.kind === 'signup_required') {
    const signup = new SignupPage(page)
    await expect(signup.nameTitle).toBeVisible({ timeout: 15_000 })
    return { kind: 'signup' }
  }

  if (result.outcome.kind === 'logged_in') {
    return {
      kind: 'already_registered',
      detail: `这个手机号已经注册，提交验证码后直接登录了，没有进入注册流程。${summary}`,
    }
  }

  return { kind: 'blocked', detail: summary }
}

export async function clickEnabledNext(page: Page) {
  const next = new SignupPage(page).nextButton
  await expect(next).toBeEnabled({ timeout: 20_000 })
  await next.click()
}

export async function fillFullnameAndContinue(page: Page, fullname: string) {
  const signup = new SignupPage(page)
  await expect(signup.nameTitle).toBeVisible()
  await signup.nameInput.fill(fullname)
  await clickEnabledNext(page)
  await expect(signup.birthdayTitle).toBeVisible({ timeout: 20_000 })
}

/** 生日默认是 2000-01-01（已满 18 岁），直接下一步。 */
export async function continueFromDefaultBirthday(page: Page) {
  const signup = new SignupPage(page)
  await expect(signup.birthdayTitle).toBeVisible()
  await clickEnabledNext(page)
  await expect(signup.usernameTitle).toBeVisible({ timeout: 20_000 })
}

export async function fillUsernameAndContinue(page: Page, username: string) {
  const signup = new SignupPage(page)
  await expect(signup.usernameTitle).toBeVisible()
  await signup.usernameInput.fill(username)
  await clickEnabledNext(page)
  await expect(signup.avatarTitle).toBeVisible({ timeout: 20_000 })
}

export async function uploadAvatarAndConfirmCrop(page: Page) {
  const signup = new SignupPage(page)
  await expect(signup.avatarTitle).toBeVisible()

  const fileInput = page.locator('input[type="file"]')
  await fileInput.setInputFiles(SIGNUP_AVATAR_FILE)

  const confirm = page.getByRole('button', { name: 'Confirm', exact: true })
  await expect(confirm).toBeVisible({ timeout: 15_000 })
  await expect(confirm).toBeEnabled({ timeout: 15_000 })
  await confirm.click()

  // 上传完成后 Next 才可点
  await expect(signup.nextButton).toBeEnabled({ timeout: 30_000 })
}

export async function submitRegistration(page: Page) {
  await clickEnabledNext(page)
  await expect
    .poll(() => new URL(page.url()).pathname, { timeout: 30_000 })
    .toMatch(/^\/conversation/)
  expect(await readStoredAuthToken(page)).toBeTruthy()
}

/** 在生日步骤把年份改成未满 18 岁，再选一天。 */
export async function pickUnderageBirthday(page: Page) {
  const signup = new SignupPage(page)
  await expect(signup.birthdayTitle).toBeVisible()

  const trigger = page.locator('button').filter({ hasText: /Birthday|\/ \d{4}/ }).first()
  await trigger.click()

  const year = String(new Date().getFullYear() - 10)
  const selects = page.locator('select')
  await expect(selects.first()).toBeAttached({ timeout: 10_000 })

  const count = await selects.count()
  let changed = false
  for (let i = 0; i < count; i++) {
    const select = selects.nth(i)
    const options = await select.locator('option').allTextContents()
    if (options.some((text) => text.trim() === year)) {
      await select.selectOption({ label: year })
      changed = true
      break
    }
  }
  if (!changed) {
    throw new Error(`生日选择器里找不到年份 ${year}`)
  }

  // react-day-picker 的日期按钮没有 .rdp-day_button，可访问名称是完整日期，例如 "Friday, January 15th, 2016"
  const day = page.getByRole('button', { name: new RegExp(`January 15th, ${year}`) })
  await expect(day).toBeVisible({ timeout: 10_000 })
  await day.click()
  await expect(page.getByRole('button', { name: new RegExp(`Jan / 15 / ${year}`) })).toBeVisible({ timeout: 10_000 })
}

export async function expectBackToLoginForm(page: Page) {
  const login = new LoginPage(page)
  await expect(login.phoneInput).toBeVisible({ timeout: 15_000 })
  await expect(new SignupPage(page).nameTitle).toHaveCount(0)
}
