import { test, expect } from '../support/fixtures'
import { AUTH_FILE, hasSavedAuthState } from '../support/env'
import {
  abortBadgeMutations,
  mockBadgeGroupWithResets,
  openBadgeMembers,
  openTopFansBadgeList,
  panelBackButton,
} from './badge'

/**
 * Badge Members 右侧栏。
 * 入口：Top Fans Badge 列表卡片上半行（Tier n + N Member(s)），不是 Customize，
 * 也不是旧的居中弹窗 TopFansBadgeUsersDialog。
 * Tier 标签文案是 Tier1–Tier5（无空格），选中色 #ffcc33。
 * 成员行：level、徽章、"{valid}d valid · {left}d left"；空列表 / No more。
 */
const MOCK_MEMBER = {
  user_id: 'e2e-badge-member-1',
  user_name: 'e2efan',
  nickname: 'E2E Fan',
  portrait: 'https://res.joinfambase.com/media/icons/iconTier1_2026.png',
  level: 10,
  user_role: 0,
  online: 0,
  badges: {
    level: 1,
    name: 'TOP',
    icon_url: 'https://res.joinfambase.com/media/icons/iconTier1_2026.png',
    grant_days: 7,
    expire_ts: Math.floor(Date.now() / 1000) + 3 * 24 * 60 * 60,
  },
  grant_days: 7,
  expire_ts: Math.floor(Date.now() / 1000) + 3 * 24 * 60 * 60,
}

async function mockUserList(
  page: import('@playwright/test').Page,
  members: typeof MOCK_MEMBER[]
) {
  await page.route('**/v1/dm/conversation/badge/user_list/**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        result: 'ok',
        data: members,
        meta: { has_next: false, next_offset: members.length },
      }),
    })
  })
}

test.describe('Badge Members 成员列表', () => {
  test.use({ storageState: hasSavedAuthState() ? AUTH_FILE : { cookies: [], origins: [] } })

  test.beforeEach(async ({ page }) => {
    test.skip(!hasSavedAuthState(), '没有已保存的登录态，跳过')
    await abortBadgeMutations(page)
    await mockBadgeGroupWithResets(page)
  })

  test('从列表上半行进入，标题与 Tier 标签正确，返回回到列表', async ({ page }) => {
    await mockUserList(page, [])
    await openBadgeMembers(page, 2)

    await expect(page.getByRole('heading', { name: 'Badge Members' })).toBeVisible()
    // 不是旧弹窗标题
    await expect(page.getByText('Top Fans Badge Users')).toHaveCount(0)

    for (let i = 1; i <= 5; i++) {
      await expect(page.getByRole('button', { name: `Tier${i}`, exact: true })).toBeVisible()
    }

    const tier2 = page.getByRole('button', { name: 'Tier2', exact: true })
    await expect(tier2).toHaveCSS('color', 'rgb(255, 204, 51)')

    await panelBackButton(page, 'Badge Members').click()
    await expect(page.getByRole('heading', { name: 'Top Fans Badge' })).toBeVisible()
  })

  test('空列表显示 No members have this badge yet', async ({ page }) => {
    await mockUserList(page, [])
    await openBadgeMembers(page, 1)
    await expect(page.getByText('No members have this badge yet')).toBeVisible()
  })

  test('有成员时显示 level、徽章和 valid/left，底部 No more', async ({ page }) => {
    await mockUserList(page, [MOCK_MEMBER])
    await openBadgeMembers(page, 1)

    await expect(page.getByText('E2E Fan', { exact: true })).toBeVisible()
    await expect(page.getByText('10', { exact: true }).first()).toBeVisible()
    await expect(page.getByText('TOP', { exact: true }).first()).toBeVisible()
    await expect(page.locator('img.h-\\[13px\\][src*="iconTier1"]')).toBeVisible()
    // ceil((expire - now) / 86400) ≈ 3
    await expect(page.getByText('7d valid · 3d left')).toBeVisible()
    await expect(page.getByText('No more', { exact: true })).toBeVisible()
  })

  test('切换 Tier 标签会选中对应档并请求成员', async ({ page }) => {
    const requestedLevels: string[] = []
    await page.route('**/v1/dm/conversation/badge/user_list/**', async (route) => {
      const url = new URL(route.request().url())
      requestedLevels.push(url.searchParams.get('level') || '')
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          result: 'ok',
          data: [],
          meta: { has_next: false, next_offset: 0 },
        }),
      })
    })

    await openTopFansBadgeList(page)
    await page.getByRole('button', { name: /Tier 1\b/ }).click()
    await expect(page.getByRole('heading', { name: 'Badge Members' })).toBeVisible()

    await page.getByRole('button', { name: 'Tier3', exact: true }).click()
    const tier3 = page.getByRole('button', { name: 'Tier3', exact: true })
    await expect(tier3).toHaveCSS('color', 'rgb(255, 204, 51)')
    await expect.poll(() => requestedLevels.some((l) => l === '3')).toBeTruthy()
  })
})
