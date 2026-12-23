import type { Page, Route } from '@playwright/test'
import { expect } from '../support/fixtures'

export const GROUP_ID = 'rbwVe7DbA6qJ'

export const DEFAULT_RESET_ICON =
  'https://res.joinfambase.com/media/icons/iconTier1_2026.png'
export const DEFAULT_CUSTOM_ICON =
  'https://res.joinfambase.com/media/icons/iconTier2_2026.png'

const DEFAULT_NAMES = ['TOP', 'FAN', 'VIP', 'ACE', 'PRO'] as const

/** 拦截保存 / 授予 / 撤销，避免测试写脏数据 */
export async function abortBadgeMutations(page: Page) {
  const abort = async (route: Route) => {
    await route.abort()
  }
  await page.route('**/v1/dm/conversation/badge/create/**', abort)
  await page.route('**/v1/dm/conversation/badge/grant/**', abort)
  await page.route('**/v1/dm/conversation/badge/revoke/**', abort)
}

/**
 * 确保 badge/group 返回可测的 5 档，以及稳定的 reset_name / reset_icon_url。
 * icon_url 与 reset_icon_url 刻意不同，方便断言删图后 Preview 切回默认图。
 */
export async function mockBadgeGroupWithResets(page: Page) {
  await page.route('**/v1/dm/conversation/badge/group/**', async (route) => {
    const response = await route.fetch()
    const json = await response.json()
    const data = json?.data && typeof json.data === 'object' ? { ...json.data } : {}
    const rawList = Array.isArray(data.badge_list) ? data.badge_list : []

    data.badge_list = DEFAULT_NAMES.map((resetName, index) => {
      const existing = rawList[index] || {}
      return {
        ...existing,
        level: existing.level ?? index + 1,
        name: resetName,
        icon_url: DEFAULT_CUSTOM_ICON,
        reset_name: resetName,
        reset_icon_url: DEFAULT_RESET_ICON,
        active_grants: Number(existing.active_grants || 0),
        is_custom: true,
      }
    })
    if (data.max_grant_limit == null) data.max_grant_limit = 50
    if (data.enable == null) data.enable = 1
    json.data = data
    if (!json.result) json.result = 'ok'
    await route.fulfill({ response, json })
  })
}

export async function openGroupDetails(page: Page) {
  await page.goto(`/conversation/${GROUP_ID}`, { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Members' }).click()
  await expect(page.getByText('Group Details', { exact: true })).toBeVisible({ timeout: 20_000 })
}

export async function openGroupSettings(page: Page) {
  await openGroupDetails(page)
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.getByText('Group Settings', { exact: true })).toBeVisible({ timeout: 20_000 })
}

export async function openTopFansBadgeList(page: Page) {
  await openGroupSettings(page)
  await page.getByText('Top Fans Badge', { exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Top Fans Badge' })).toBeVisible({
    timeout: 20_000,
  })
}

/** 点某一档卡片上半行进入 Badge Members（不是 Customize） */
export async function openBadgeMembers(page: Page, tierIndex1Based = 1) {
  await openTopFansBadgeList(page)
  await page.getByRole('button', { name: new RegExp(`Tier ${tierIndex1Based}\\b`) }).click()
  await expect(page.getByRole('heading', { name: 'Badge Members' })).toBeVisible({
    timeout: 20_000,
  })
}

/** 点某一档 Customize 进入编辑页 */
export async function openBadgeEdit(page: Page, tierIndex1Based = 1) {
  await openTopFansBadgeList(page)
  const card = page
    .locator('div.mb-3')
    .filter({ hasText: `Tier ${tierIndex1Based}` })
    .first()
  await card.getByRole('button', { name: 'Customize' }).click()
  await expect(
    page.getByRole('heading', { name: `Customize Badge: Tier ${tierIndex1Based}` })
  ).toBeVisible({ timeout: 20_000 })
}


/** 右侧栏 AppNavHeader 的返回（w-3），避开会话页 Back（w-11） */
export function panelBackButton(page: Page, _title?: string) {
  return page.locator('button[aria-label="Back"].w-3')
}


/** AppNavHeader 外层：h-14 / md:h-[56px] */
export function navHeaderByTitle(page: Page, title: string) {
  return page.locator('div.relative.h-14').filter({ hasText: title }).first()
}
