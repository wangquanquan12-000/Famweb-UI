import { test, expect } from '../../support/fixtures'
import {
  ALL_SESSION_IDS,
  expectSessionOrder,
  mockConversationApi,
  openConversationList,
  sessionRow,
  sessionRows,
} from '../support'

/**
 * 会话列表模块：展示、排序、角标、网页访问提示、空态、进入/返回会话。
 * 数据通过 e2e/support/conversation.ts 的 mock 提供，不依赖真实后端与登录接口。
 */
test.describe('会话列表展示与排序', () => {
  test.beforeEach(async ({ page }) => {
    await mockConversationApi(page)
    await openConversationList(page)
  })

  test('置顶会话排最前，其余按最近消息倒序', async ({ page }) => {
    await expectSessionOrder(page, ALL_SESSION_IDS)

    await expect(sessionRow(page, 'e2e-g-night').getByRole('heading', { level: 3 })).toHaveText(
      'Night Owls',
    )
    await expect(sessionRow(page, 'e2e-dm-alice').getByRole('heading', { level: 3 })).toHaveText(
      '@ Alice',
    )
    await expect(sessionRow(page, 'e2e-g-store').getByRole('heading', { level: 3 })).toHaveText(
      '@ Store Helper',
    )
  })

  test('展示未读数、@我、直播、免打扰与置顶标识', async ({ page }) => {
    // 单聊未读数
    await expect(sessionRow(page, 'e2e-dm-alice').getByText('5', { exact: true })).toBeVisible()
    // 被 @：优先展示 @you，而不是未读数
    await expect(sessionRow(page, 'e2e-g-admin').getByText('@you', { exact: true })).toBeVisible()
    // 直播中标记
    await expect(sessionRow(page, 'e2e-g-live').getByText('Live', { exact: true })).toBeVisible()
    // 免打扰：显示静音图标，不显示未读数
    await expect(sessionRow(page, 'e2e-dm-bob').getByAltText('Muted')).toBeVisible()
    await expect(sessionRow(page, 'e2e-dm-bob').getByText('2', { exact: true })).toHaveCount(0)
    // 置顶标记
    await expect(sessionRow(page, 'e2e-g-night').getByAltText('Pin')).toBeVisible()
  })

  test('群主关闭网页访问时行内显示提示', async ({ page }) => {
    await expect(
      sessionRow(page, 'e2e-g-mine').getByText('Web access not enabled'),
    ).toBeVisible()
  })

  test('点击会话进入聊天页，返回后回到列表并清掉未读', async ({ page }) => {
    await expect(sessionRow(page, 'e2e-dm-alice').getByText('5', { exact: true })).toBeVisible()
    await sessionRow(page, 'e2e-dm-alice').click()

    await expect(page).toHaveURL(/\/conversation\/e2e-dm-alice$/)
    await expect(page.getByRole('heading', { name: '@ Alice' })).toBeVisible()
    const back = page.getByRole('button', { name: 'Back' })
    await expect(back).toBeVisible()

    await back.click()
    await expect(page).toHaveURL(/\/conversation$/)
    await expect(page.getByTestId('session-filter-single')).toBeVisible()
    await expect(sessionRow(page, 'e2e-dm-alice')).toBeVisible()
    await expect(sessionRow(page, 'e2e-dm-alice').getByText('5', { exact: true })).toHaveCount(0)
  })
})

test.describe('空会话列表', () => {
  test('默认筛选只显示创建入口，切到单聊筛选显示空态提示', async ({ page }) => {
    await mockConversationApi(page, { sessions: [] })
    await openConversationList(page)

    // 全部筛选下有「Create My Group」入口行，不显示空态文案
    await expect(sessionRows(page)).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Create My Group' })).toBeVisible()

    // 单聊筛选没有创建入口行，显示空态文案
    await page.getByTestId('session-filter-single').click()
    await expect(page.getByText('No results were found.')).toBeVisible()
    await expect(sessionRows(page)).toHaveCount(0)
  })
})
