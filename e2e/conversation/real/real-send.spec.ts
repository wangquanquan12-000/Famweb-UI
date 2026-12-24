import { test, expect } from '../../support/fixtures'
import { AUTH_FILE, hasSavedAuthState } from '../../support/env'
import { REAL_GROUP_ID, openRealGroup, realMessageRow, sendRealTextMessage } from './realSend'

/**
 * 会话 · 群聊真实发送（真实链路冒烟）
 * 会话模块其余用例全部 mock，证明不了前后端联通；
 * 这条用已保存登录态进真实测试群发一条带时间戳的消息，
 * 校验发送请求、服务端响应和消息上屏状态。
 * 前置：已跑 setup 或 manual-login 保存登录态；
 * e2e/.env.local 配置 E2E_REAL_GROUP_ID 为测试群 ID。
 * 消息会真实留在群里，内容带时间戳可辨认，不自动清理。
 */
test.describe('会话 - 群聊真实发送', () => {
  test.use({ storageState: hasSavedAuthState() ? AUTH_FILE : { cookies: [], origins: [] } })

  test.beforeEach(async () => {
    test.skip(!hasSavedAuthState(), '没有已保存的登录态，跳过')
    test.skip(!REAL_GROUP_ID, '没有配置 E2E_REAL_GROUP_ID 测试群，跳过')
  })

  test('在测试群发送一条文本消息，服务端确认后上屏为发送成功', async ({ page }) => {
    await openRealGroup(page)

    const content = `test ${new Date().toLocaleString('zh-CN', { hour12: false })}`
    const { body, status } = await sendRealTextMessage(page, content)

    // 发送请求打到测试群，文本类型，内容一致
    expect(body.conversation_id).toBe(REAL_GROUP_ID)
    expect(String(body.type)).toBe('1')
    expect(JSON.parse(body.payload).content).toBe(content)
    // 真实后端接受了这条消息
    expect(status).toBe(200)

    const row = realMessageRow(page, String(body.uuid))
    await expect(row).toBeVisible({ timeout: 20_000 })
    await expect(row).toContainText(content)
    // 乐观上屏先处于发送中，服务端确认后转成功
    await expect(row).toHaveAttribute('data-send-status', '1', { timeout: 20_000 })
    await expect(page.getByTestId('chat-input')).toHaveValue('')
  })
})
