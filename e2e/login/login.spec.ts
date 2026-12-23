import { test, expect } from '../support/fixtures'
import { AUTH_FILE, getE2EAccount, hasSavedAuthState } from '../support/env'
import { describeLoginResult, loginWithPhoneCode, readStoredAuthToken } from '../support/login'

test.describe('H5 冒烟：手机验证码登录', () => {
  test('用固定验证码 2026 手机登录成功', async ({ page }) => {
    const account = getE2EAccount()
    test.skip(!account, 'E2E_PHONE=none，跳过登录用例（见 e2e/README.md）')

    const result = await loginWithPhoneCode(page, account!)
    const summary = describeLoginResult(result)
    test.info().annotations.push({ type: 'login-result', description: summary })

    expect(result.outcome.kind, summary).toBe('logged_in')

    // 登录成功默认跳到 /conversation
    await expect.poll(() => new URL(page.url()).pathname, { timeout: 20_000 }).toMatch(/^\/conversation/)
    expect(await readStoredAuthToken(page)).toBeTruthy()
  })
})

test.describe('H5 冒烟：已登录', () => {
  // 没有登录态文件时用空状态，避免 Playwright 因文件不存在直接报错；用例本身会 skip
  test.use({ storageState: hasSavedAuthState() ? AUTH_FILE : { cookies: [], origins: [] } })

  test.beforeEach(() => {
    test.skip(!hasSavedAuthState(), '没有已保存的登录态（登录 setup 未成功），跳过')
  })

  test('已登录访问 /conversation 不会跳到登录页', async ({ page }) => {
    await page.goto('/conversation', { waitUntil: 'commit' })
    await expect(page.locator('input[name="phone"]')).toHaveCount(0)
    // 给客户端路由守卫一点时间：如果登录态无效，会被 replace 到 /login
    await page.waitForTimeout(5_000)
    expect(new URL(page.url()).pathname).toMatch(/^\/conversation/)
    expect(await readStoredAuthToken(page)).toBeTruthy()
  })
})
