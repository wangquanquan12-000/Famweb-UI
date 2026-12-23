import { expect, test } from '../support/fixtures'
import { MEMBER_AUTH_FILE } from '../badge/twoAccountBadge'
import {
  expectLovensePlaybackCountdown,
  mockAudienceLiveEntry,
  openMockAudienceLive,
} from './lovense'

/**
 * Lovense 直播间播放浮层：会话直播入口、join、live detail、extension_progress 全 mock。
 * 只验证观众端播放卡片、队列和倒计时；不连 Lovense App/真设备，不验证震动，也不需要真实开播。
 */

test.use({ storageState: MEMBER_AUTH_FILE })

test.describe('Lovense：直播间播放浮层', () => {
  test.afterEach(async ({ page }) => {
    await page.unrouteAll().catch(() => {})
  })

  test('mock extension_progress 后，观众看到 Lovense 播放卡片、队列和倒计时', async ({ page }) => {
    await mockAudienceLiveEntry(page)
    await openMockAudienceLive(page)
    await expectLovensePlaybackCountdown(page)
  })
})
