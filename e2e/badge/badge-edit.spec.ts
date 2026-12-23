import { test, expect } from '../support/fixtures'
import { AUTH_FILE, hasSavedAuthState } from '../support/env'
import {
  DEFAULT_RESET_ICON,
  abortBadgeMutations,
  mockBadgeGroupWithResets,
  openBadgeEdit,
} from './badge'

/**
 * Customize Badge 编辑页。
 * - 删图：Image 区显示 badge-add.png；Preview 图标用 reset_icon_url，不能消失。
 * - 删图后 Save 不可点（canSave 要求 iconUrl）。
 * - Name：只有三格都填满才更新 Preview；Reset 恢复 reset_name / reset_icon_url。
 * - UI：Name caret #ffcc33、输入高 40、Preview 名与消息/成员列表徽章一致（默认字体、加粗），
 *   Image 说明色 #C6C6D1；有图标时外层无背景色块。
 */
function nameInputs(page: import('@playwright/test').Page) {
  return page.locator('input.caret-\\[\\#ffcc33\\]')
}

function previewBlock(page: import('@playwright/test').Page) {
  return page.getByRole('heading', { name: 'Preview' }).locator('xpath=following-sibling::div[1]')
}

function previewBadgeName(page: import('@playwright/test').Page) {
  return previewBlock(page).locator('span.text-\\[12px\\].font-bold').first()
}

function previewBadgeIcon(page: import('@playwright/test').Page) {
  return previewBadgeName(page).locator('xpath=preceding-sibling::img[1]')
}

async function clearAndTypeName(
  page: import('@playwright/test').Page,
  chars: [string, string, string]
) {
  const inputs = nameInputs(page)
  for (let i = 0; i < 3; i++) {
    await inputs.nth(i).click()
    await inputs.nth(i).fill('')
  }
  for (let i = 0; i < 3; i++) {
    await inputs.nth(i).click()
    await inputs.nth(i).fill(chars[i])
  }
}

test.describe('Customize Badge 编辑页', () => {
  test.use({ storageState: hasSavedAuthState() ? AUTH_FILE : { cookies: [], origins: [] } })

  test.beforeEach(async ({ page }) => {
    test.skip(!hasSavedAuthState(), '没有已保存的登录态，跳过')
    await abortBadgeMutations(page)
    await mockBadgeGroupWithResets(page)
  })

  test('删掉徽章图后 Image 显示加号，Preview 用默认 reset_icon_url，Save 不可点', async ({
    page,
  }) => {
    await openBadgeEdit(page, 1)

    const upload = page.getByRole('button', { name: 'Upload' })
    await expect(upload.locator('img').first()).not.toHaveAttribute('src', /badge-add\.png/)

    // 有图标时外层不应有背景色块
    const uploadBg = await upload.evaluate((el) => getComputedStyle(el).backgroundColor)
    expect(['rgba(0, 0, 0, 0)', 'transparent', 'rgba(0,0,0,0)']).toContain(uploadBg)

    await page.locator('img[src*="switch-delete"]').click()
    await expect(upload.locator('img[src="/live/exclusive-gift/badge-add.png"]')).toBeVisible()

    // Preview 徽章 icon 仍在，指向 reset_icon_url，不能只剩名字
    await expect(previewBadgeIcon(page)).toBeVisible()
    await expect(previewBadgeIcon(page)).toHaveAttribute('src', DEFAULT_RESET_ICON)
    await expect(previewBadgeName(page)).not.toHaveText('')

    await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled()
  })

  test('删 Name 字母不改 Preview；三格填满才更新；再删 Preview 保持；Reset 恢复默认', async ({
    page,
  }) => {
    await openBadgeEdit(page, 1)

    const inputs = nameInputs(page)
    await expect(inputs).toHaveCount(3)

    const initialPreview = (await previewBadgeName(page).innerText()).trim()
    expect(initialPreview.length).toBeGreaterThan(0)

    // 删掉一个字母后 Preview 不变
    await inputs.nth(2).click()
    await inputs.nth(2).fill('')
    await expect(previewBadgeName(page)).toHaveText(initialPreview)

    // 改成 ABC 并填满后 Preview 才变成 ABC
    await clearAndTypeName(page, ['A', 'B', 'C'])
    await expect(previewBadgeName(page)).toHaveText('ABC')

    // 再删其中一个，Preview 继续 ABC
    await inputs.nth(1).click()
    await inputs.nth(1).fill('')
    await expect(previewBadgeName(page)).toHaveText('ABC')

    // Reset：Preview 名与图标恢复默认
    await page.getByRole('button', { name: 'Reset' }).click()
    await expect(previewBadgeName(page)).toHaveText(/^(TOP|FAN|VIP|ACE|PRO)$/)
    await expect(previewBadgeIcon(page)).toHaveAttribute('src', DEFAULT_RESET_ICON)
    await expect(inputs.nth(0)).not.toHaveValue('')
    await expect(inputs.nth(1)).not.toHaveValue('')
    await expect(inputs.nth(2)).not.toHaveValue('')
  })

  test('编辑页 UI：Image 说明色、Name caret/高度、Preview 名字体与成员徽章一致', async ({ page }) => {
    await openBadgeEdit(page, 1)

    const limit = page.getByText('(1:1, up to 1MB)', { exact: true })
    await expect(limit).toBeVisible()
    await expect(limit).toHaveCSS('color', 'rgb(198, 198, 209)')

    const input = nameInputs(page).first()
    const box = await input.boundingBox()
    expect(box?.height).toBe(40)
    const caret = await input.evaluate((el) => getComputedStyle(el).caretColor)
    expect(caret).toBe('rgb(255, 204, 51)')

    const styles = await previewBadgeName(page).evaluate((el) => {
      const s = getComputedStyle(el)
      return { weight: s.fontWeight, family: s.fontFamily }
    })
    expect(['700', 'bold']).toContain(styles.weight)
    expect(styles.family.toLowerCase()).not.toContain('winkyrough')
  })
})
