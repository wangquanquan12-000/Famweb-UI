import { test, expect } from '../../support/fixtures'
import { openConversationList } from '../support'
import {
  HALL_DM_ID,
  HALL_GROUP_ID,
  enterHallFromList,
  mockHallApi,
  openConversationHall,
} from './support'

/**
 * 会话大厅 · 外壳与头部（第一步范围）
 * - 从列表进入、URL、返回列表卸载大厅
 * - 单聊/群聊标题与头部按钮（成员入口；群聊额外有排行入口）
 * - 深链直接打开大厅
 */
test.describe('会话大厅 - 外壳与头部', () => {
  test('从列表进入单聊大厅，标题正确且可返回列表', async ({ page }) => {
    await mockHallApi(page)
    await openConversationList(page)
    await enterHallFromList(page, HALL_DM_ID)

    await expect(page.getByRole('heading', { name: '@ Alice' })).toBeVisible()
    // 单聊有成员入口，没有群排行入口
    await expect(page.getByRole('button', { name: 'Members' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Top Rank' })).toHaveCount(0)

    await page.getByRole('button', { name: 'Back' }).click()
    await expect(page).toHaveURL(/\/conversation$/)
    await expect(page.getByTestId('chat-input')).toHaveCount(0)
  })

  test('群聊大厅标题显示成员数，展示成员与排行入口', async ({ page }) => {
    await mockHallApi(page)
    await openConversationList(page)
    await enterHallFromList(page, HALL_GROUP_ID)

    const heading = page.getByRole('heading', { name: /Night Owls/ })
    await expect(heading).toBeVisible()
    await expect(heading).toContainText('(12)')
    await expect(page.getByRole('button', { name: 'Members' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Top Rank' })).toBeVisible()
  })

  test('深链直接打开大厅，URL 保持会话地址', async ({ page }) => {
    await mockHallApi(page)
    await openConversationHall(page, HALL_DM_ID)

    await expect(page).toHaveURL(new RegExp(`/conversation/${HALL_DM_ID}$`))
    await expect(page.getByRole('heading', { name: '@ Alice' })).toBeVisible()
  })
})
