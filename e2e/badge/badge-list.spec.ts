import { test, expect } from '../support/fixtures'
import { AUTH_FILE, hasSavedAuthState } from '../support/env'
import {
  abortBadgeMutations,
  mockBadgeGroupWithResets,
  navHeaderByTitle,
  openGroupSettings,
  openTopFansBadgeList,
  panelBackButton,
} from './badge'

/**
 * Top Fans Badge 列表页 / Group Settings Header。
 * 需求：列表页和编辑页 Header 与 Group Settings 统一用 AppNavHeader，高度 56px，
 * 不要改成设计图其它高度。
 */
test.describe('Top Fans Badge 列表与 Header', () => {
  test.use({ storageState: hasSavedAuthState() ? AUTH_FILE : { cookies: [], origins: [] } })

  test.beforeEach(async ({ page }) => {
    test.skip(!hasSavedAuthState(), '没有已保存的登录态，跳过')
    await abortBadgeMutations(page)
    await mockBadgeGroupWithResets(page)
  })

  test('Group Settings、徽章列表、编辑页 Header 高度都是 56', async ({ page }) => {
    await openGroupSettings(page)
    const settingsHeader = navHeaderByTitle(page, 'Group Settings')
    await expect(settingsHeader).toBeVisible()
    expect((await settingsHeader.boundingBox())?.height).toBe(56)

    await page.getByText('Top Fans Badge', { exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Top Fans Badge' })).toBeVisible()
    const listHeader = navHeaderByTitle(page, 'Top Fans Badge')
    await expect(listHeader).toBeVisible()
    expect((await listHeader.boundingBox())?.height).toBe(56)

    const card = page.locator('div.mb-3').filter({ hasText: 'Tier 1' }).first()
    await card.getByRole('button', { name: 'Customize' }).click()
    await expect(page.getByRole('heading', { name: 'Customize Badge: Tier 1' })).toBeVisible()
    const editHeader = navHeaderByTitle(page, 'Customize Badge: Tier 1')
    await expect(editHeader).toBeVisible()
    expect((await editHeader.boundingBox())?.height).toBe(56)
  })

  test('列表卡片上半行进成员页，Customize 进编辑页', async ({ page }) => {
    await openTopFansBadgeList(page)

    await page.getByRole('button', { name: /Tier 1\b/ }).click()
    await expect(page.getByRole('heading', { name: 'Badge Members' })).toBeVisible()
    await panelBackButton(page, 'Badge Members').click()
    await expect(page.getByRole('heading', { name: 'Top Fans Badge' })).toBeVisible()

    const card = page.locator('div.mb-3').filter({ hasText: 'Tier 1' }).first()
    await card.getByRole('button', { name: 'Customize' }).click()
    await expect(page.getByRole('heading', { name: 'Customize Badge: Tier 1' })).toBeVisible()
  })
})
