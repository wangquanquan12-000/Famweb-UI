import { test, expect } from '../support/fixtures'
import { AUTH_FILE, hasSavedAuthState } from '../support/env'

/**
 * Group Details 群成员列表的徽章筛选。
 * iOS: DMChatGroupSettingController.memberFiltAction
 * 选项文案是 fb_tier_level = "Tier %@"，按列表顺序显示 Tier 1、Tier 2，
 * 不显示徽章自己的 icon 和 name。
 */
test.describe('Group Details 徽章筛选', () => {
  test.use({ storageState: hasSavedAuthState() ? AUTH_FILE : { cookies: [], origins: [] } })

  test.beforeEach(() => {
    test.skip(!hasSavedAuthState(), '没有已保存的登录态，跳过')
  })

  test('筛选选项只显示 Tier 序号，不显示徽章 icon 和名字', async ({ page }) => {
    await page.goto('/conversation', { waitUntil: 'domcontentloaded' })
    await page.getByText("Pandongyuan's group", { exact: true }).first().click()
    await expect.poll(() => new URL(page.url()).pathname, { timeout: 20_000 }).toMatch(/^\/conversation\/.+/)

    await page.getByRole('button', { name: 'Members' }).click()
    await expect(page.getByText('Group Details', { exact: true })).toBeVisible()

    const filterButton = page.getByTestId('group-member-badge-filter')
    await expect(filterButton).toBeVisible()
    await filterButton.click()

    const options = page.getByTestId('group-member-badge-filter-option')
    await expect(options.first()).toBeVisible()
    const count = await options.count()
    expect(count).toBeGreaterThan(0)

    for (let i = 0; i < count; i++) {
      const option = options.nth(i)
      await expect(option).toHaveText(`Tier ${i + 1}`)
      await expect(option.locator('img')).toHaveCount(0)
    }
  })
})
