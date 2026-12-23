import { test, expect } from '../../support/fixtures'
import {
  expectSessionOrder,
  mockConversationApi,
  openConversationList,
  openSessionActionMenu,
  sessionRow,
  sessionRows,
} from '../support'

function isApiPath(requestUrl: string, suffix: string) {
  try {
    return new URL(requestUrl).pathname.endsWith(suffix)
  } catch {
    return false
  }
}

/**
 * 会话操作模块：长按（触屏 / 右键）打开操作菜单、置顶/取消置顶、
 * 删除会话的二次确认与取消。
 */
test.describe('会话长按操作', () => {
  test.beforeEach(async ({ page }) => {
    const api = await mockConversationApi(page)
    await openConversationList(page)
    // 启动约 1s 后 socket 连接成功会再同步一次列表；等这次刷新落定再做置顶/删除，
    // 否则连接时发出的旧列表快照可能在操作之后才应用，把本地结果覆盖回去
    await api.waitForListRefresh()
  })

  test('触屏长按打开菜单，取消置顶后回到普通排序', async ({ page }) => {
    const row = sessionRow(page, 'e2e-g-night')
    const box = await row.boundingBox()
    expect(box).not.toBeNull()

    await row.dispatchEvent('pointerdown', {
      pointerId: 1,
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
      buttons: 1,
      clientX: (box?.x ?? 0) + 24,
      clientY: (box?.y ?? 0) + 24,
    })

    const menu = page.getByTestId('session-action-menu')
    await expect(menu).toBeVisible()

    // 松手后才解锁菜单按钮（iOS 合成点击保护）
    await page.evaluate(() => {
      document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'touch' }))
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    })

    const pinButton = page.getByTestId('session-action-pin')
    await expect(pinButton).toBeVisible({ timeout: 5_000 })
    await expect(pinButton).toContainText('Unpin')

    await Promise.all([
      page.waitForRequest(
        (req) => req.method() === 'POST' && isApiPath(req.url(), '/v1/dm/conversation/unpin/'),
      ),
      pinButton.click(),
    ])

    await expect(menu).toHaveCount(0)
    await expectSessionOrder(page, [
      'e2e-dm-alice',
      'e2e-g-admin',
      'e2e-g-live',
      'e2e-dm-bob',
      'e2e-g-night',
      'e2e-g-mine',
      'e2e-g-mod',
      'e2e-g-store',
    ])
    await expect(sessionRow(page, 'e2e-g-night').getByAltText('Pin')).toHaveCount(0)
  })

  test('右键菜单置顶会话，排到列表最前', async ({ page }) => {
    const menu = await openSessionActionMenu(page, 'e2e-g-mine')

    const pinButton = page.getByTestId('session-action-pin')
    await expect(menu.getByText('Pin', { exact: true })).toBeVisible({ timeout: 5_000 })
    await expect(pinButton).toBeVisible({ timeout: 5_000 })

    await Promise.all([
      page.waitForRequest(
        (req) => req.method() === 'POST' && isApiPath(req.url(), '/v1/dm/conversation/pin/'),
      ),
      pinButton.click(),
    ])

    await expectSessionOrder(page, [
      'e2e-g-mine',
      'e2e-g-night',
      'e2e-dm-alice',
      'e2e-g-admin',
      'e2e-g-live',
      'e2e-dm-bob',
      'e2e-g-mod',
      'e2e-g-store',
    ])
    await expect(sessionRow(page, 'e2e-g-mine').getByAltText('Pin')).toBeVisible()
  })

  test('删除会话需要二次确认，取消后会话保留', async ({ page }) => {
    const menu = await openSessionActionMenu(page, 'e2e-dm-bob')

    const deleteItem = page.getByTestId('session-action-delete')
    await expect(deleteItem).toBeVisible({ timeout: 5_000 })
    await deleteItem.click()
    await expect(menu).toHaveCount(0)

    const dialog = page.locator('[data-confirm-dialog-root]')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText('Delete Conversation')).toBeVisible()

    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(sessionRow(page, 'e2e-dm-bob')).toBeVisible()
  })

  test('确认删除后会话从列表移除', async ({ page }) => {
    await openSessionActionMenu(page, 'e2e-dm-bob')

    const deleteItem = page.getByTestId('session-action-delete')
    await expect(deleteItem).toBeVisible({ timeout: 5_000 })
    await deleteItem.click()

    const dialog = page.locator('[data-confirm-dialog-root]')
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click()

    await expect(dialog).toHaveCount(0)
    await expect(sessionRow(page, 'e2e-dm-bob')).toHaveCount(0)
    await expect(sessionRows(page)).toHaveCount(7)
  })
})
