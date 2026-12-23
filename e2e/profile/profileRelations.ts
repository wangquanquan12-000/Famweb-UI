import { expect, type Page } from '@playwright/test'

export interface ProfileRequest {
  url: string
  method: string
  body: Record<string, unknown>
}

export interface ProfileState {
  relationship: number
  requests: ProfileRequest[]
  targetUserId: string
}

export const TARGET_USER_ID = 'e2e-profile-target'
export const TARGET_NICKNAME = 'E2E Target'

function ok(data: unknown = {}) {
  return JSON.stringify({ result: 'ok', data })
}

function apiRoute(path: string) {
  return new RegExp(`/api/fapi/v1/${path}/?(?:\\?.*)?$`)
}

function parseBody(raw: string): Record<string, unknown> {
  const text = raw || ''
  if (text.trim().startsWith('{')) return JSON.parse(text)
  return Object.fromEntries(new URLSearchParams(text))
}

function userDetail(targetUserId: string, relationship: number) {
  return {
    id: targetUserId,
    user_id: targetUserId,
    nickname: TARGET_NICKNAME,
    user_name: 'e2e_profile_target',
    portrait: 'https://res.joinfambase.com/media/icons/iconTier1_2026.png',
    level: 5,
    relationship,
    user_role: 1,
    target_user_role: 9,
    rule_list: [],
    live_rule_list: [],
    website_list: [],
    in_conversation: 1,
  }
}

export async function mockProfileRelations(page: Page, state: ProfileState) {
  await page.route(apiRoute('core/appuser/user_detail'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: ok(userDetail(state.targetUserId, state.relationship)),
    }),
  )

  const record = async (route: any, data: unknown = {}, onBody?: (body: Record<string, unknown>) => void) => {
    const body = parseBody(route.request().postData() || '')
    state.requests.push({ url: route.request().url(), method: route.request().method(), body })
    onBody?.(body)
    await route.fulfill({ status: 200, contentType: 'application/json', body: ok(data) })
  }

  await page.route(apiRoute('core/sociallink/friend/add'), (route) =>
    record(route, { relationship: 2 }, () => {
      state.relationship = 2
    }),
  )
  await page.route(apiRoute('core/sociallink/friend/remove'), (route) =>
    record(route, {}, () => {
      state.relationship = 1
    }),
  )
  await page.route(apiRoute('core/sociallink/block'), (route) =>
    record(route, {}, () => {
      state.relationship = -2
    }),
  )
  await page.route(apiRoute('core/sociallink/unblock'), (route) =>
    record(route, {}, () => {
      state.relationship = 0
    }),
  )

  await page.route(apiRoute('core/sociallink/report/reasons'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: ok([{ id: 1, title: 'Spam', need_original_url: 0 }]),
    }),
  )
  await page.route(apiRoute('core/sociallink/report/user'), (route) => record(route))
}

export async function openTargetProfile(page: Page, state: ProfileState) {
  const rows = page.locator('[data-e2e="group-member-item"]').filter({ visible: true })
  await expect(rows.first(), '群成员列表应可见').toBeVisible({ timeout: 20_000 })

  const ids = await rows.evaluateAll((elements) =>
    elements.map((element) => element.getAttribute('data-e2e-user-id') || ''),
  )
  const currentUserId = await page.evaluate(() => localStorage.getItem('fambase-login-user-id') || '')
  const targetId =
    ids.find((id) => id && id !== currentUserId) || ids.find((id) => id) || TARGET_USER_ID
  state.targetUserId = targetId

  const member = page.locator(`[data-e2e="group-member-item"][data-e2e-user-id="${targetId}"]`).first()
  await member.click()
  await expect(page.locator('[data-e2e="profile-relation-btn"]').first()).toBeVisible({ timeout: 15_000 })
}

export function relationButton(page: Page) {
  return page.locator('[data-e2e="profile-relation-btn"]').filter({ visible: true }).first()
}

export async function openProfileActionMenu(page: Page) {
  await page.locator('[data-e2e="profile-more-btn"]').filter({ visible: true }).first().click()
}

export function profileAction(page: Page, name: 'unfriend' | 'block' | 'unblock' | 'report') {
  return page.locator(`[data-e2e="profile-action-${name}"]`).filter({ visible: true }).first()
}

export function expectRequest(state: ProfileState, suffix: string) {
  const request = state.requests.find((item) => item.url.includes(suffix))
  expect(request, `应捕获请求 ${suffix}`).toBeTruthy()
  return request!
}
