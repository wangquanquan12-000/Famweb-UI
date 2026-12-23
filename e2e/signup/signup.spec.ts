import { test, expect } from '../support/fixtures'
import {
  SignupPage,
  continueFromDefaultBirthday,
  expectBackToLoginForm,
  fillFullnameAndContinue,
  fillUsernameAndContinue,
  getSignupE2EAccount,
  pickUnderageBirthday,
  reachSignupNameStep,
  submitRegistration,
  uploadAvatarAndConfirmCrop,
} from './signup'

/**
 * 注册功能真实端到端（测试环境，不 mock 接口），合成一条用例，避免每条都从手机号重新走一遍。
 *
 * 同一条里按顺序检查：
 * 1. 未注册手机号提交验证码后，进入注册第一步「Enter your name」。
 * 2. 名字步骤点返回，回到手机号登录。这一步会离开注册流程，所以要再输一次手机号。
 * 3. 未满 18 岁的生日被拦住，Next 不可点。拦截页的返回也会回到手机号登录，所以之后还要再输一次手机号。
 * 4. 用户名不足 6 位时，Next 不可点。
 * 5. 走完名字、生日、用户名、头像，注册成功后进入 /conversation。
 *
 * 需要一个测试环境尚未注册的手机号：E2E_SIGNUP_PHONE。
 * 最后一步会真正创建账号，同一个号之后再跑会变成已注册登录。
 */

test.use({ storageState: { cookies: [], origins: [] } })

test.describe('注册功能', () => {
  test('一条流程覆盖注册各步骤', async ({ page }) => {
    const account = getSignupE2EAccount()
    test.skip(!account, '没有配置未注册手机号 E2E_SIGNUP_PHONE，跳过注册用例')

    async function openSignup() {
      const reached = await reachSignupNameStep(page, account!)
      if (reached.kind === 'already_registered') {
        test.skip(true, reached.detail)
      }
      if (reached.kind === 'blocked') {
        test.skip(true, `没能进入注册流程：${reached.detail}`)
      }
    }

    const signup = new SignupPage(page)
    const stamp = Date.now().toString().slice(-8)

    await test.step('未注册手机号提交验证码后进入注册的名字步骤', async () => {
      await openSignup()
      await expect(signup.nameTitle).toBeVisible()
      await expect(signup.nameInput).toBeVisible()
      await expect(signup.nextButton).toBeDisabled()
    })

    await test.step('名字步骤点返回，回到手机号登录', async () => {
      await signup.backButton.click()
      await expectBackToLoginForm(page)
    })

    await test.step('未满 18 岁的生日不能继续注册', async () => {
      await openSignup()
      await fillFullnameAndContinue(page, 'E2E Signup')
      await pickUnderageBirthday(page)
      await signup.nextButton.click()
      await expect(signup.ageBlockedMessage).toBeVisible({ timeout: 20_000 })
      await expect(signup.nextButton).toBeDisabled()
    })

    await test.step('从未成年拦截页返回，再进入注册', async () => {
      await signup.backButton.click()
      await expectBackToLoginForm(page)
      await openSignup()
    })

    await test.step('用户名不足 6 位时不能进入下一步', async () => {
      await fillFullnameAndContinue(page, `E2E ${stamp}`)
      await continueFromDefaultBirthday(page)
      await signup.usernameInput.fill('abc')
      await expect(signup.nextButton).toBeDisabled()
    })

    await test.step('走完注册步骤后进入已登录的会话页', async () => {
      await signup.usernameInput.fill('')
      await fillUsernameAndContinue(page, `e2e${stamp}`)
      await uploadAvatarAndConfirmCrop(page)
      await submitRegistration(page)
    })
  })
})
