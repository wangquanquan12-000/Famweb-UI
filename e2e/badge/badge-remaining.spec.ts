import { test, expect } from '../support/fixtures'
import { AUTH_FILE, hasSavedAuthState } from '../support/env'

/**
 * 群主打开已设置徽章的用户 profile 操作框。
 * iOS: TRProfileView+Actions.removeBadge
 * 副标题在右侧箭头左边，文案 fb_remove_top_fans_badge_exprise = "%@d left"，
 * 天数 = ceil((expire_ts - now) / 86400)，已过期为 0。
 *
 * 当前测试账号的群里没有已授予徽章的成员，所以这里只改接口返回的 badges，
 * 不调用授予/撤销接口。
 */
const GROUP_ID = 'rbwVe7DbA6qJ'

function badgeWithExpireTs(expireTs: number) {
  return {
    level: 1,
    name: 'TOP',
    icon_url: 'https://res.joinfambase.com/media/icons/iconTier1_2026.png',
    expire_ts: expireTs,
    grant_days: 1,
  }
}

function badgeWithOneDayLeft() {
  return badgeWithExpireTs(Math.floor(Date.now() / 1000) + 12 * 60 * 60)
}

function badgeExpired() {
  return badgeWithExpireTs(Math.floor(Date.now() / 1000) - 60)
}

async function mockMemberBadges(
  page: import('@playwright/test').Page,
  badge: ReturnType<typeof badgeWithExpireTs>
) {
  await page.route('**/v1/dm/conversation/group/search**', async (route) => {
    const response = await route.fetch()
    const json = await response.json()
    const list = Array.isArray(json?.data) ? json.data : []
    for (const member of list) {
      member.badges = badge
    }
    await route.fulfill({ response, json })
  })

  await page.route('**/v1/core/appuser/user_detail**', async (route) => {
    const response = await route.fetch()
    const json = await response.json()
    const data = json?.data
    if (data) {
      data.badges = badge
    }
    await route.fulfill({ response, json })
  })
}

async function openRemoveBadgeMenu(page: import('@playwright/test').Page) {
  await page.goto(`/conversation/${GROUP_ID}`, { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Members' }).click()
  await expect(page.getByText('Group Details', { exact: true })).toBeVisible()

  const memberRow = page
    .locator('[data-e2e="group-member-item"]')
    .filter({ has: page.locator('[data-e2e="top-fans-badge"]') })
    .filter({ visible: true })
    .first()
  await expect(memberRow, '应有带徽章的非群主成员').toBeVisible({ timeout: 20_000 })
  await memberRow.click()
  const more = page.locator('img[src*="profileMore"]')
  await expect(more).toBeVisible({ timeout: 20_000 })
  await more.click()

  return page.getByRole('button', { name: /Remove Top Fans Badge/ })
}

test.describe('Profile 操作框徽章剩余时间', () => {
  test.use({ storageState: hasSavedAuthState() ? AUTH_FILE : { cookies: [], origins: [] } })

  test.beforeEach(() => {
    test.skip(!hasSavedAuthState(), '没有已保存的登录态，跳过')
  })

  test('Remove Top Fans Badge 右侧箭头旁显示 1d left', async ({ page }) => {
    await mockMemberBadges(page, badgeWithOneDayLeft())
    const remove = await openRemoveBadgeMenu(page)
    await expect(remove).toBeVisible()
    await expect(remove.getByTestId('remove-top-fans-expire')).toHaveText('1d left')
  })

  test('已过期时 Remove Top Fans Badge 显示 0d left', async ({ page }) => {
    await mockMemberBadges(page, badgeExpired())
    const remove = await openRemoveBadgeMenu(page)
    await expect(remove).toBeVisible()
    await expect(remove.getByTestId('remove-top-fans-expire')).toHaveText('0d left')
  })
})
