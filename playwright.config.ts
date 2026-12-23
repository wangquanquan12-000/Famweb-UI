import { defineConfig, devices } from '@playwright/test'
import dotenv from 'dotenv'

// 本地私有配置（测试手机号等），已被 .gitignore 忽略
dotenv.config({ path: 'e2e/.env.local', quiet: true })

/**
 * Next 16 同一个项目目录只允许一个 `next dev`。
 * 默认复用（或启动）http://localhost:3000；也可以用 E2E_BASE_URL 指向已部署的测试环境。
 */
const PORT = Number(process.env.E2E_PORT || 3000)
const BASE_URL = process.env.E2E_BASE_URL || `http://localhost:${PORT}`

export default defineConfig({
  testDir: './e2e',
  outputDir: './e2e/.results',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { outputFolder: 'e2e/.report', open: 'never' }]],
  timeout: 90_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: BASE_URL,
    locale: 'en-US',
    // 失败时保留截图、trace、视频
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    // 登录 setup：走手机验证码登录并保存登录态到 e2e/.auth/user.json。
    // 两个移动端项目依赖 setup，保证先生成（或清理）登录态文件再跑需要登录态的用例。
    // setup 登录失败时是 skip 而不是 fail，所以不会连带跳过其它用例。
    {
      name: 'setup',
      testMatch: /auth\.setup\.ts/,
      use: { ...devices['iPhone 13'] },
    },
    // iOS Safari 内核
    {
      name: 'mobile-safari',
      testIgnore: /auth\.setup\.ts/,
      dependencies: ['setup'],
      use: { ...devices['iPhone 13'] },
    },
    // Android Chrome 内核
    {
      name: 'mobile-chrome',
      testIgnore: /auth\.setup\.ts/,
      dependencies: ['setup'],
      use: { ...devices['Pixel 7'] },
    },
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: `npx dotenv -e .env.development -- sh -c "node scripts/generate-app-version.js && next dev -p ${PORT}"`,
        url: `${BASE_URL}/login`,
        reuseExistingServer: true,
        timeout: 180_000,
        stdout: 'ignore',
        stderr: 'pipe',
      },
})
