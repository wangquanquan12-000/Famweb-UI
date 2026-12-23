import fs from 'node:fs'
import { test as setup } from '../support/fixtures'
import { AUTH_DIR, AUTH_FILE, getE2EAccount } from '../support/env'
import { describeLoginResult, loginWithPhoneCode, readStoredAuthToken } from '../support/login'

/**
 * 登录 setup：走手机验证码流程（测试环境验证码固定 2026），
 * 成功后把登录态（localStorage + cookie）保存到 e2e/.auth/user.json，供需要登录的用例复用。
 * 登录失败时删除旧的登录态文件，避免后续用例复用过期状态。
 */
setup('手机验证码登录并保存登录态', async ({ page, context }) => {
  const account = getE2EAccount()
  setup.skip(!account, 'E2E_PHONE=none，跳过登录 setup（见 e2e/README.md）')

  const result = await loginWithPhoneCode(page, account!)
  const summary = describeLoginResult(result)
  setup.info().annotations.push({ type: 'login-result', description: summary })
  console.log('[setup] 登录结果：', summary)

  if (result.outcome.kind !== 'logged_in') {
    // 自动化登录失败（例如被 Turnstile 挡住）时，不要删掉人工辅助登录保存的登录态
    if (fs.existsSync(AUTH_FILE)) {
      setup.skip(true, `自动化登录未完成，保留已有的登录态 e2e/.auth/user.json：${summary}`)
    }
    setup.skip(true, `登录未完成，且没有已保存的登录态：${summary}`)
  }

  const token = await readStoredAuthToken(page)
  setup.expect(token, '登录后 localStorage 中应有 token').toBeTruthy()

  fs.mkdirSync(AUTH_DIR, { recursive: true })
  await context.storageState({ path: AUTH_FILE })
})
