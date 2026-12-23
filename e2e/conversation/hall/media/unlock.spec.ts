import type { Locator } from '@playwright/test'
import { test, expect } from '../../../support/fixtures'
import { HALL_DM_ID, HALL_GROUP_ID } from '../support'
import {
  LEVEL_MEDIA_UUID,
  LEVEL_UP_COINS,
  LOCKED_MEDIA_ID,
  LOCKED_MEDIA_UUID,
  mockLevelMediaUnlockApi,
  mockMediaUnlockApi,
  openLevelMediaHall,
  openLockedMediaHall,
} from './support'

/**
 * 会话大厅 · 媒体解锁（付费媒体 type 42 / 等级媒体 type 45）
 * - 付费媒体：点击锁定媒体打开送礼解锁弹窗，成功后消息转为已解锁
 * - 等级媒体：按会话等级决定锁定态，点击打开升级弹窗并消费 coins
 * - 余额不足（6301）时打开充值弹窗
 * 与发送 / 预览用例共用 media 目录，同属媒体模块。
 */
/** 锁定遮罩覆盖在图片上（pointer-events），点媒体容器触发卡片的 onClick */
async function clickLockedMedia(row: Locator) {
  await row.locator('img[alt="Media"]').first().evaluate((el) => {
    ;((el as HTMLElement).parentElement?.parentElement as HTMLElement).click()
  })
}

test.describe('会话大厅 - 付费媒体解锁', () => {
  test('锁定媒体展示锁图标，点击打开送礼解锁弹窗', async ({ page }) => {
    await mockMediaUnlockApi(page)
    const row = await openLockedMediaHall(page)

    await expect(row.locator('img[alt="Lock"]')).toBeVisible()
    await expect(row.locator('img[alt="Locked"]')).toBeVisible()

    await clickLockedMedia(row)
    await expect(page.getByRole('heading', { name: 'Send a Gift to Unlock This Media' })).toBeVisible()
    await expect(page.getByText('100 Coins', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Unlock', exact: true })).toBeEnabled()
  })

  test('点击 Unlock 提交解锁请求，消息转为已解锁', async ({ page }) => {
    const api = await mockMediaUnlockApi(page)
    const row = await openLockedMediaHall(page)
    await clickLockedMedia(row)

    const unlockRequest = page.waitForRequest(
      (req) => req.method() === 'POST' && req.url().includes('/v1/dm/paid_media/unlock/'),
    )
    await page.getByRole('button', { name: 'Unlock', exact: true }).click()
    await unlockRequest

    await expect.poll(() => api.unlockRequests.length).toBe(1)
    expect(api.unlockRequests[0]).toMatchObject({
      conversation_id: HALL_DM_ID,
      paid_media_id: LOCKED_MEDIA_ID,
      message_uuid: LOCKED_MEDIA_UUID,
      source: '1',
    })
    await expect(page.getByText('Unlocked successfully')).toBeVisible()
    const unlockedRow = page.locator(`[data-message-uuid="${LOCKED_MEDIA_UUID}"]`)
    await expect(unlockedRow.locator('img[alt="Lock"]')).toHaveCount(0)
  })

  test('余额不足时解锁打开充值弹窗', async ({ page }) => {
    await mockMediaUnlockApi(page, {
      unlockError: { code: 6301, message: 'Insufficient balance' },
    })
    const row = await openLockedMediaHall(page)
    await clickLockedMedia(row)

    await page.getByRole('button', { name: 'Unlock', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Recharge', exact: true }).first()).toBeVisible({
      timeout: 10_000,
    })
  })
})

test.describe('会话大厅 - 等级媒体解锁', () => {
  test('等级不足显示锁定态，点击升级弹窗按群主等级查询并消费 coins', async ({ page }) => {
    const api = await mockLevelMediaUnlockApi(page)
    const row = await openLevelMediaHall(page)

    await expect(row.locator('img[alt="Lock"]')).toBeVisible()
    await expect(row.locator('img[alt="Locked"]')).toBeVisible()

    await clickLockedMedia(row)
    await expect(page.getByText('Only visible to Level 5 and above')).toBeVisible()
    await expect(page.getByText(`${LEVEL_UP_COINS} Coins to level up`, { exact: true })).toBeVisible()

    // 升级差额按群主等级查询，解锁请求携带会话、coins 与目标等级
    await expect.poll(() => api.myLevelRequests.length).toBeGreaterThan(0)
    expect(api.myLevelRequests).toContainEqual({ target_user_id: 'e2e-host' })

    await page.getByRole('button', { name: `Send ${LEVEL_UP_COINS} Coins to level up` }).click()
    await expect.poll(() => api.unlockRequests.length).toBe(1)
    expect(api.unlockRequests[0]).toMatchObject({
      conversation_id: HALL_GROUP_ID,
      coins: LEVEL_UP_COINS,
      target_level: '5',
    })
    // 解锁接口用的是本次操作的 uuid，而非消息 uuid
    expect(String(api.unlockRequests[0].uuid)).toBeTruthy()
    await expect(page.getByText('Level upgraded successfully')).toBeVisible()
  })

  test('等级达到门槛时直接展示解锁态，不显示锁图标', async ({ page }) => {
    await mockLevelMediaUnlockApi(page, { userLevel: 5 })
    const row = await openLevelMediaHall(page)

    await expect(row.locator('img[alt="Unlock"]')).toBeVisible()
    await expect(row.locator('img[alt="Lock"]')).toHaveCount(0)
    await expect(row.locator('img[alt="Locked"]')).toHaveCount(0)
  })

  test('等级升级余额不足时打开充值弹窗', async ({ page }) => {
    await mockLevelMediaUnlockApi(page, {
      unlockError: { code: 6301, message: 'Insufficient balance' },
    })
    const row = await openLevelMediaHall(page)
    await clickLockedMedia(row)

    await page.getByRole('button', { name: `Send ${LEVEL_UP_COINS} Coins to level up` }).click()
    await expect(page.getByRole('button', { name: 'Recharge', exact: true }).first()).toBeVisible({
      timeout: 10_000,
    })
  })
})
