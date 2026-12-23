import { test, expect } from '../../../support/fixtures'
import { mockMediaPreviewApi, openImagePreview } from './support'

/**
 * 会话大厅 · 大图预览（媒体模块）
 * - 点击消息里的图片打开 lightbox，展示原图
 * - 移动端点 Close 关闭预览；关闭后消息列表仍在
 * 与发送 / 解锁用例共用 media 目录。
 */
test.describe('会话大厅 - 大图预览', () => {
  test('点击消息图片打开大图预览并展示原图', async ({ page }) => {
    await mockMediaPreviewApi(page)
    const dialog = await openImagePreview(page)

    await expect(dialog).toHaveAttribute('aria-label', 'Lightbox')
    // 移动端隐藏缩放/下载工具栏，只展示原图与关闭按钮
    await expect(dialog.locator('img').first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'Close', exact: true })).toBeVisible()
  })

  test('移动端关闭按钮关闭预览回到会话', async ({ page }) => {
    await mockMediaPreviewApi(page)
    const dialog = await openImagePreview(page)

    await page.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByTestId('chat-input')).toBeVisible()
  })
})
