import { test, expect } from '../../../support/fixtures'
import {
  HALL_DM_ID,
  mockOwnerHallApi,
  openConversationHall,
  openOwnerHallPage,
} from '../support'
import { mockHallGiftApi, openGiftDialog } from './support'

/**
 * 会话大厅 · 送礼物
 * - 入口权限：单聊/普通群成员可见送礼按钮；群主群聊隐藏（群主用 More 创建活动）
 * - 弹窗加载礼物列表，默认选中首个，Send 可用
 * - 选择礼物并发送：请求体字段正确（source=3 大厅），成功后余额/等级按响应更新
 * - 余额不足（6301）时原地打开充值弹窗，不发送成功提示
 */
test.describe('会话大厅 - 送礼物', () => {
  test('单聊大厅显示送礼入口', async ({ page }) => {
    await mockHallGiftApi(page)
    await openConversationHall(page, HALL_DM_ID)
    await expect(page.locator('[title="Send gift"]')).toBeVisible()
  })

  test('群主群聊隐藏送礼入口，改显示 More 入口', async ({ page }) => {
    await mockOwnerHallApi(page)
    await openOwnerHallPage(page)

    await expect(page.getByTestId('chat-input')).toBeVisible()
    await expect(page.locator('[title="Send gift"]')).toHaveCount(0)
    await expect(page.locator('[title="More"]')).toBeVisible()
  })

  test('打开送礼弹窗：加载礼物列表并默认选中首个', async ({ page }) => {
    await mockHallGiftApi(page)
    await openGiftDialog(page)

    await expect(page.locator('img[alt="Rose"]')).toBeVisible()
    await expect(page.locator('img[alt="Crown"]')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeEnabled()
    // 选中的礼物有 primary 边框
    await expect(page.locator('img[alt="Rose"]').locator('xpath=../..')).toHaveClass(/border-primary/)
  })

  test('选择礼物并发送：请求体字段正确', async ({ page }) => {
    const api = await mockHallGiftApi(page)
    await openGiftDialog(page)

    await page.locator('img[alt="Crown"]').click()
    const sendRequest = page.waitForRequest(
      (req) => req.method() === 'POST' && req.url().includes('/v1/dm/conversation/send_gift/'),
    )
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await sendRequest

    await expect.poll(() => api.sendGiftRequests.length).toBe(1)
    const body = api.sendGiftRequests[0]
    expect(body.id).toBe('e2e-dm-alice')
    expect(body.gift_id).toBe('gift-crown')
    expect(body.uuid).toBeTruthy()
    // source=3 表示聊天大厅；location_type=1 普通礼物
    expect(String(body.source)).toBe('3')
    expect(String(body.location_type)).toBe('1')
  })

  test('余额不足（6301）时打开充值弹窗', async ({ page }) => {
    await mockHallGiftApi(page, {
      sendError: { code: 6301, message: 'Insufficient balance' },
    })
    await openGiftDialog(page)

    await page.getByRole('button', { name: 'Send', exact: true }).click()
    // 充值弹窗出现（而不是成功提示）
    await expect(page.getByText('Recharge', { exact: true }).first()).toBeVisible({ timeout: 10_000 })
  })
})
