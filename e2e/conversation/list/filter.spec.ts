import { test, expect } from '../../support/fixtures'
import {
  ALL_SESSION_IDS,
  expectSessionOrder,
  mockConversationApi,
  openConversationList,
  openFilterMenu,
} from '../support'

/**
 * 会话筛选模块：单聊/群聊快捷筛选、高级筛选菜单、标签筛选、筛选持久化、
 * 「创建我的群」底部入口的显示规则（all / group / myGroup 才显示）。
 */
test.describe('会话筛选', () => {
  test.beforeEach(async ({ page }) => {
    await mockConversationApi(page)
    await openConversationList(page)
  })

  test('单聊筛选只显示单聊，再次点击恢复全部', async ({ page }) => {
    await page.getByTestId('session-filter-single').click()
    await expectSessionOrder(page, ['e2e-dm-alice', 'e2e-dm-bob'])
    // single 不显示「创建我的群」入口
    await expect(page.getByText('Create My Group')).toHaveCount(0)

    await page.getByTestId('session-filter-single').click()
    await expectSessionOrder(page, ALL_SESSION_IDS)
    await expect(page.getByText('Create My Group')).toBeVisible()
  })

  test('群聊筛选只显示群聊，并保留创建我的群入口', async ({ page }) => {
    await page.getByTestId('session-filter-group').click()
    await expectSessionOrder(page, [
      'e2e-g-night',
      'e2e-g-admin',
      'e2e-g-live',
      'e2e-g-mine',
      'e2e-g-mod',
    ])
    await expect(page.getByText('Create My Group')).toBeVisible()
  })

  test('高级筛选：未读（含被 @ 的会话）', async ({ page }) => {
    const menu = await openFilterMenu(page)
    await menu.getByText('Unread', { exact: true }).click()

    // Night(3) / Alice(5) / Admin(@you) / Bob(2, 免打扰但仍有未读)
    await expectSessionOrder(page, [
      'e2e-g-night',
      'e2e-dm-alice',
      'e2e-g-admin',
      'e2e-dm-bob',
    ])
    await expect(page.getByText('Create My Group')).toHaveCount(0)
  })

  test('高级筛选：直播 / 我的群 / 管理员群 / 版主群 / 订单会话', async ({ page }) => {
    const cases: Array<[string, string[]]> = [
      ['Live', ['e2e-g-live']],
      ['My Group', ['e2e-g-mine']],
      ['Admin Group', ['e2e-g-admin']],
      ['Mod Group', ['e2e-g-mod']],
      ['Order Chat', ['e2e-g-store']],
    ]

    for (const [label, ids] of cases) {
      const menu = await openFilterMenu(page)
      await menu.getByText(label, { exact: true }).click()
      await expectSessionOrder(page, ids)
    }
  })

  test('标签筛选只显示标签内会话', async ({ page }) => {
    const menu = await openFilterMenu(page)
    await menu.getByText('Besties', { exact: true }).click()
    await expectSessionOrder(page, ['e2e-dm-alice'])
  })

  test('筛选状态在刷新后保留', async ({ page }) => {
    await page.getByTestId('session-filter-single').click()
    await expectSessionOrder(page, ['e2e-dm-alice', 'e2e-dm-bob'])

    await page.reload()
    await expect(page.getByTestId('session-filter-single')).toBeVisible({ timeout: 30_000 })
    await expectSessionOrder(page, ['e2e-dm-alice', 'e2e-dm-bob'])
  })
})
