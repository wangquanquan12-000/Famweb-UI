/**
 * 人工辅助登录（有界面浏览器）
 *
 * 流程：
 *  1. 打开一个有界面的 Chromium（持久化 profile：e2e/.manual-profile），窗口保持打开
 *  2. 页面脚本执行前写入：
 *     - localStorage fambase-device-id = 测试设备 ID
 *     - sessionStorage fambase-age-verified = true（跳过 18+ 弹窗）
 *     - localStorage a2hs_prompt_last_shown_ts = now（抑制安装 App 弹窗）
 *  3. 打开 /login，选 +86，填手机号，点 Send Code
 *  4. 停下来等用户手动通过 Cloudflare 人工验证（脚本不做任何自动绕过）
 *  5. 检测到发码成功（出现倒计时 / Resend Code，或 send_passcode 成功响应）后，
 *     自动填验证码 2026，点 Next
 *  6. 登录成功后把登录态保存到 e2e/.auth/user.json，写状态文件 e2e/.auth/manual-login-status.json
 *
 * 运行：node e2e/manual/manual-login.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import dotenv from 'dotenv'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const E2E_DIR = path.join(__dirname, '..')
dotenv.config({ path: path.join(E2E_DIR, '.env.local'), quiet: true })

const AUTH_DIR = path.join(E2E_DIR, '.auth')
const AUTH_FILE = path.join(AUTH_DIR, process.env.E2E_AUTH_FILE || 'member-18284853162.json')
const STATUS_FILE = path.join(AUTH_DIR, 'manual-login-status.json')
const LOG_FILE = path.join(AUTH_DIR, 'manual-login.log')
/** 单独的持久化 profile，不是用户日常 Chrome 的资料目录 */
const PROFILE_DIR = path.join(E2E_DIR, process.env.E2E_PROFILE_DIR || '.manual-profile-member')
/** 使用用户 Mac 上安装的 Google Chrome */
const CHROME_CHANNEL = process.env.E2E_CHROME_CHANNEL || 'chrome'

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:3000'
const DEVICE_ID = (process.env.E2E_DEVICE_ID || 'web-04c18b65-33fb-4feb-9e71-1ef838f366cb').trim()
const PHONE = (process.env.E2E_PHONE && process.env.E2E_PHONE !== 'none' ? process.env.E2E_PHONE : '18284853161').replace(/^\+?86/, '').replace(/\D/g, '')
const COUNTRY_ISO = (process.env.E2E_COUNTRY_ISO || 'CN').toUpperCase()
const DIAL_CODE = (process.env.E2E_DIAL_CODE || '+86').trim()
const PASSCODE = (process.env.E2E_PASSCODE || '2026').trim()
/** 等待人工验证的最长时间（分钟），默认 60 */
const WAIT_MINUTES = Number(process.env.E2E_MANUAL_WAIT_MINUTES || 60)
/** 登录成功并保存后是否保持浏览器打开（默认保持） */
const KEEP_OPEN = process.env.E2E_KEEP_OPEN !== '0'

fs.mkdirSync(AUTH_DIR, { recursive: true })

function log(msg) {
  const line = `[${new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}] ${msg}`
  console.log(line)
  fs.appendFileSync(LOG_FILE, line + '\n')
}

function setStatus(state, extra = {}) {
  const payload = { state, updatedAt: new Date().toISOString(), ...extra }
  fs.writeFileSync(STATUS_FILE, JSON.stringify(payload, null, 2))
  log(`状态 → ${state}${extra.detail ? `：${extra.detail}` : ''}`)
}

async function selectCountry(page) {
  const countryButton = page.locator('form button[type="button"]').first()
  const shown = (await countryButton.innerText()).replace(/\s+/g, '')
  if (shown.includes(DIAL_CODE)) {
    log(`区号已是 ${DIAL_CODE}，不用切换`)
    return
  }
  await countryButton.click()
  const search = page.getByPlaceholder('Search country...')
  await search.fill(COUNTRY_ISO)
  const items = page.locator('button[type="button"]').filter({ has: page.locator('span.flex-1') })
  await items.first().click()
  log(`已选择国家 ${COUNTRY_ISO}，当前：${(await countryButton.innerText()).replace(/\s+/g, ' ')}`)
}

async function isCodeSent(page) {
  if ((await page.locator('form span').filter({ hasText: /^\d+s$/ }).count()) > 0) return true
  return (await page.getByRole('button', { name: 'Resend Code' }).count()) > 0
}

function hasTurnstileFrame(page) {
  return page.frames().some((f) => f.url().includes('challenges.cloudflare.com'))
}

async function main() {
  fs.writeFileSync(LOG_FILE, '')
  setStatus('starting')

  const context = await chromium.launchPersistentContext(PROFILE_DIR, {
    channel: CHROME_CHANNEL,
    headless: false,
    viewport: null,
    // 去掉 Playwright 默认加的 --enable-automation（它会让 navigator.webdriver = true）
    ignoreDefaultArgs: ['--enable-automation'],
    args: ['--window-size=480,960', '--disable-blink-features=AutomationControlled'],
    locale: 'en-US',
  })

  await context.addInitScript(
    ({ deviceId }) => {
      try {
        sessionStorage.setItem('fambase-age-verified', 'true')
        localStorage.setItem('a2hs_prompt_last_shown_ts', String(Date.now()))
        localStorage.setItem('fambase-device-id', deviceId)
      } catch {}
    },
    { deviceId: DEVICE_ID },
  )

  const page = context.pages()[0] || (await context.newPage())

  let sendCodeApiOk = false
  let loginApiResult = null
  page.on('response', async (r) => {
    const url = r.url()
    if (r.request().method() !== 'POST' || r.status() === 308) return
    if (url.includes('/appauth/send_passcode')) {
      const body = await r.text().catch(() => '')
      log(`send_passcode 响应：HTTP ${r.status()} ${body.slice(0, 200)}`)
      if (r.ok()) sendCodeApiOk = true
    }
    if (url.includes('/appauth/login/mobile')) {
      const body = await r.text().catch(() => '')
      loginApiResult = { status: r.status(), body: body.replace(/"(token|refresh_token|user_token)":"[^"]*"/g, '"$1":"<redacted>"').slice(0, 300) }
      log(`login/mobile 响应：HTTP ${loginApiResult.status} ${loginApiResult.body}`)
    }
  })

  await page.goto(`${BASE_URL}/login`)
  const phoneInput = page.locator('input[name="phone"]')
  await phoneInput.waitFor({ state: 'visible', timeout: 60_000 })
  log(`已打开登录页：${page.url()}；device-id=${await page.evaluate(() => localStorage.getItem('fambase-device-id'))}`)
  const probe = await page.evaluate(() => ({
    webdriver: navigator.webdriver,
    webdriverType: typeof navigator.webdriver,
    ua: navigator.userAgent,
  }))
  const browserVersion = context.browser()?.version?.() ?? 'unknown'
  log(`浏览器版本：${browserVersion}；navigator.webdriver=${String(probe.webdriver)} (${probe.webdriverType})；UA=${probe.ua}`)
  fs.writeFileSync(
    path.join(AUTH_DIR, 'manual-login-browser.json'),
    JSON.stringify({ browserVersion, ...probe, profileDir: PROFILE_DIR, channel: CHROME_CHANNEL }, null, 2),
  )

  await selectCountry(page)
  await phoneInput.fill(PHONE)
  log(`已填写手机号 ${DIAL_CODE} ${PHONE}`)

  await page.locator('form').getByRole('button', { name: /^(Send Code|Resend Code)$/ }).click()
  log('已点击 Send Code')

  // 等待发码成功；期间用户手动完成 Turnstile
  const deadline = Date.now() + WAIT_MINUTES * 60_000
  let announced = false
  let sent = false
  while (Date.now() < deadline) {
    if (page.isClosed()) {
      setStatus('browser_closed', { detail: '浏览器被关闭，流程中止' })
      return
    }
    if ((await isCodeSent(page).catch(() => false)) || sendCodeApiOk) {
      sent = true
      break
    }
    if (!announced && hasTurnstileFrame(page)) {
      announced = true
      setStatus('waiting_human_verification', {
        detail: '请在浏览器里的 Cloudflare「Verify you are human」勾选框上点击，完成人工验证',
      })
    }
    await page.waitForTimeout(1000)
  }

  if (!sent) {
    setStatus('timeout', { detail: `等待 ${WAIT_MINUTES} 分钟仍未检测到发码成功` })
  } else {
    setStatus('code_sent', { detail: '检测到发码成功，开始自动填验证码并提交' })
    await page.locator('input[name="passcode"]').fill(PASSCODE)
    const next = page.locator('form').getByRole('button', { name: 'Next', exact: true })
    await next.click()
    log('已填写验证码并点击 Next')

    const loginDeadline = Date.now() + 60_000
    let loggedIn = false
    while (Date.now() < loginDeadline) {
      if (!new URL(page.url()).pathname.startsWith('/login')) {
        loggedIn = true
        break
      }
      await page.waitForTimeout(500)
    }

    const token = await page
      .evaluate(() => {
        try {
          const raw = localStorage.getItem('fambase-auth-storage')
          const parsed = raw ? JSON.parse(raw) : null
          const t = (parsed?.state || parsed)?.token
          return typeof t === 'string' && t.length > 0 ? t : null
        } catch {
          return null
        }
      })
      .catch(() => null)

    if (loggedIn && token) {
      await context.storageState({ path: AUTH_FILE })
      setStatus('logged_in_saved', { detail: `登录成功，当前页面 ${page.url()}，登录态已保存到 e2e/.auth/user.json` })
    } else {
      setStatus('login_failed', {
        detail: `提交后未离开登录页或没有 token。接口结果：${loginApiResult ? JSON.stringify(loginApiResult) : '未捕获'}`,
      })
    }
  }

  if (KEEP_OPEN) {
    log('浏览器保持打开。结束脚本请在终端 Ctrl+C，或直接关闭浏览器窗口。')
    await new Promise((resolve) => {
      context.on('close', resolve)
    })
  } else {
    await context.close()
  }
}

main().catch((err) => {
  setStatus('error', { detail: String(err?.stack || err).slice(0, 500) })
  process.exitCode = 1
})
