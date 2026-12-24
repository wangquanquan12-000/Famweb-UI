import { test, expect } from '../../support/fixtures'
import { AUTH_FILE, hasSavedAuthState } from '../../support/env'
import { REAL_GROUP_ID } from './realSend'
import { openRealConversationList, realSessionRow, realSessionRows } from './realList'

/**
 * 会话 · 会话列表真实加载（真实链路冒烟）
 * list/ 下的用例全部 mock 列表数据，证明不了真实接口与渲染对得上；
 * 这条用已保存登录态打开真实会话列表，校验列表有数据、
 * 测试群在列、点击能进入群聊大厅。
 * 前置：已保存登录态；e2e/.env.local 配置 E2E_REAL_GROUP_ID，
 * 且该账号是测试群成员（刚发过消息的群会排在列表前面）。
 */
test.describe('会话 - 会话列表真实加载', () => {
  test.use({ storageState: hasSavedAuthState() ? AUTH_FILE : { cookies: [], origins: [] } })

  test.beforeEach(async () => {
    test.skip(!hasSavedAuthState(), '没有已保存的登录态，跳过')
    test.skip(!REAL_GROUP_ID, '没有配置 E2E_REAL_GROUP_ID 测试群，跳过')
  })

  test('真实会话列表加载出数据，测试群在列并可点击进入', async ({ page }) => {
    await openRealConversationList(page)

    // 真实接口返回了会话数据，列表不是空的
    await expect
      .poll(() => realSessionRows(page).count(), { timeout: 20_000 })
      .toBeGreaterThan(0)

    // 测试群在列表里（不在首屏时先滚到它）
    const groupRow = realSessionRow(page, REAL_GROUP_ID)
    await groupRow.scrollIntoViewIfNeeded()
    await expect(groupRow).toBeVisible({ timeout: 20_000 })

    // 点击进入群聊大厅，输入框出现说明大厅真实加载完成
    await groupRow.click()
    await expect(page).toHaveURL(new RegExp(`/conversation/${REAL_GROUP_ID}$`))
    await expect(page.getByTestId('chat-input')).toBeVisible({ timeout: 30_000 })
  })
})
