import type { Page } from '@playwright/test'
import { test, expect } from '../../support/fixtures'
import { mockConversationApi, openConversationList } from '../support'

/**
 * 会话搜索模块：本地搜索会话与好友（500ms 防抖）、关键字高亮、
 * 空结果提示、点击结果进入会话、取消返回列表。
 */
async function enterSearchMode(page: Page) {
  await page.getByTestId('session-search-open').click()
  const input = page.getByPlaceholder('Search')
  await expect(input).toBeVisible()
  return input
}

test.describe('会话搜索', () => {
  test.beforeEach(async ({ page }) => {
    await mockConversationApi(page)
    await openConversationList(page)
  })

  test('按名称搜索群聊并高亮关键字', async ({ page }) => {
    const input = await enterSearchMode(page)
    await input.fill('night')

    const result = page.getByRole('button').filter({ hasText: 'Night Owls' })
    await expect(result).toBeVisible()
    await expect(result.locator('span.text-primary')).toHaveText('Night')
  })

  test('按昵称搜索好友，展示用户名', async ({ page }) => {
    const input = await enterSearchMode(page)
    await input.fill('frank')

    // 好友数据要等 ensureFriendsLoaded 走完同步 + 兜底拉取，放宽等待
    await expect(page.getByText('Frank Friend')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText('@frank01')).toBeVisible()
  })

  test('无结果时显示空提示', async ({ page }) => {
    const input = await enterSearchMode(page)
    await input.fill('zzzzzz')

    await expect(page.getByText('No results were found.')).toBeVisible()
  })

  test('点击搜索结果进入会话', async ({ page }) => {
    const input = await enterSearchMode(page)
    await input.fill('night')

    await page.getByRole('button').filter({ hasText: 'Night Owls' }).click()
    await expect(page).toHaveURL(/\/conversation\/e2e-g-night$/)
    await expect(page.getByRole('button', { name: 'Back' })).toBeVisible()
    await expect(page.getByPlaceholder('Search')).toHaveCount(0)
  })

  test('取消搜索返回会话列表', async ({ page }) => {
    await enterSearchMode(page)
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()

    await expect(page.getByPlaceholder('Search')).toHaveCount(0)
    await expect(page.getByTestId('session-filter-single')).toBeVisible()
  })
})
