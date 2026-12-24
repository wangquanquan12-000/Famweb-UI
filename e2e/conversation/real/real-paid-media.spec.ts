import { test, expect } from '../../support/fixtures'
import { AUTH_FILE, hasSavedAuthState } from '../../support/env'
import { REAL_GROUP_ID, openRealGroup } from './realSend'
import { sendRealPaidMedia } from './realPaidMedia'

/**
 * 会话 · 付费媒体真实发送（真实链路冒烟）
 * hall/media 下的用例全部 mock 发送链路，证明不了真实上传与发送；
 * 这条用已保存登录态进真实测试群，选 1 张图后 Who can see 选付费礼物
 * （礼物随机选一个）发送锁定媒体，校验消息上屏状态。
 * 前置：已保存登录态；e2e/.env.local 配置 E2E_REAL_GROUP_ID；
 * 登录账号是群主且群已开启付费媒体，否则跳过。
 * 锁定媒体会真实留在群里，文案带时间可辨认，不自动清理。
 */
test.describe('会话 - 付费媒体真实发送', () => {
  test.use({ storageState: hasSavedAuthState() ? AUTH_FILE : { cookies: [], origins: [] } })

  test.beforeEach(async () => {
    test.skip(!hasSavedAuthState(), '没有已保存的登录态，跳过')
    test.skip(!REAL_GROUP_ID, '没有配置 E2E_REAL_GROUP_ID 测试群，跳过')
  })

  test('在测试群发送一条付费媒体，服务端确认后锁定消息上屏', async ({ page }) => {
    // 真实上传+发送走公网，给足时间但不拖满默认超时
    test.setTimeout(120_000)
    await openRealGroup(page)

    const caption = `test paid ${new Date().toLocaleString('zh-CN', { hour12: false })}`
    const result = await sendRealPaidMedia(page, caption)
    test.skip(result === null, '发送弹窗没有 Who can see 入口（需群主且群已开启付费媒体），跳过')

    // 发送请求匹配上时校验响应状态；没匹配上以消息上屏状态为准
    if (result && result.status > 0) {
      expect(result.status).toBe(200)
    }

    // 锁定媒体消息上屏：辅助函数已等新消息行状态变已发送，
    // 这里再确认最后一行可见且状态为已发送
    const row = page
      .locator('[data-testid="chat-message-list"] [data-message-uuid]')
      .last()
    await expect(row).toBeVisible({ timeout: 20_000 })
    await expect(row).toHaveAttribute('data-send-status', '1', { timeout: 20_000 })
  })
})
