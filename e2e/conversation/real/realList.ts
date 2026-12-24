import type { Page } from '@playwright/test'
import { expect } from '../../support/fixtures'

/**
 * 会话列表真实加载冒烟的辅助函数。
 * list/ 下的用例全部 mock 列表数据，这条走真实接口：
 * 证明登录态下会话列表能真实加载、测试群在列、点击能进群聊。
 */
export async function openRealConversationList(page: Page) {
  await page.goto('/conversation', { waitUntil: 'domcontentloaded' })
  // 筛选入口出现说明列表页已渲染（与 mock 用例的就绪标记一致）
  await expect(page.getByTestId('session-filter-single')).toBeVisible({ timeout: 30_000 })
}

export function realSessionRows(page: Page) {
  return page.locator('[data-testid="session-item"]')
}

export function realSessionRow(page: Page, sessionId: string) {
  return page.locator(`[data-testid="session-item"][data-session-id="${sessionId}"]`)
}
