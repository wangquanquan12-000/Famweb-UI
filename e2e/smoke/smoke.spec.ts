import { test, expect } from '../support/fixtures'
import { LoginPage } from '../support/login'

test.describe('H5 冒烟：未登录', () => {
  test('移动端首页能打开', async ({ page }) => {
    const response = await page.goto('/')
    expect(response?.ok()).toBeTruthy()
    await expect(page.getByRole('heading', { name: 'Keep Community Engaged' })).toBeVisible()
    await expect(page.getByRole('button', { name: /Start/ })).toBeVisible()
  })

  test('登录页显示手机号登录，并可切换到扫码登录', async ({ page }) => {
    const login = new LoginPage(page)
    await login.goto()

    await expect(page.getByRole('heading', { name: 'Welcome to Fambase.' })).toBeVisible()
    await expect(login.phoneInput).toBeVisible()
    await expect(login.passcodeInput).toBeVisible()
    await expect(login.sendCodeButton).toBeVisible()

    // 「Log in with QR code」只在 next dev 下渲染（process.env.NODE_ENV === 'development'）
    test.skip((await login.qrSwitchButton.count()) === 0, '当前环境没有渲染扫码登录入口（仅开发模式显示）')
    await login.qrSwitchButton.click()

    await expect(login.qrCanvas).toBeVisible()
    await expect(page.getByText(/Open the Fambase app/)).toBeVisible()
    await expect(login.phoneInput).toBeHidden()
    // 注：扫码页上「Log in with phone number」返回入口在 main 分支代码里被注释掉了，
    // 页面上没有切回手机号登录的按钮，所以这里只验证 手机 → 扫码 的切换。
  })

  test('未登录访问需要登录的页面会跳到登录页', async ({ page }) => {
    // 用 commit：未登录时 /conversation 会被客户端 window.location.replace 到 /login，
    // WebKit 下等待 load 可能报 Navigation canceled
    await page.goto('/conversation', { waitUntil: 'commit' })
    // 不用 waitForURL（它会等 load）；轮询当前 URL，期间 dev server 的 chunk 恢复刷新（?_cr=）也不影响
    await expect
      .poll(() => new URL(page.url()).pathname, { timeout: 20_000 })
      .toBe('/login')
    const url = new URL(page.url())
    expect(url.pathname).toBe('/login')
    expect(url.searchParams.get('redirect')).toBe('/conversation')
    await expect(page.locator('input[name="phone"]')).toBeVisible()
  })
})
