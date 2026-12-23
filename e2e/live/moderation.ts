import { expect, type Locator, type Page } from '@playwright/test'

export interface ModerationRequest {
  url: string
  method: string
  body: unknown
}

export interface ModerationState {
  pinned: boolean
  pinnedText: string
  memberUserId: string
  memberNickname: string
  requests: ModerationRequest[]
}

function record(state: ModerationState, route: any) {
  let body: unknown = route.request().postData()
  try {
    body = route.request().postDataJSON()
  } catch {
    // keep raw string
  }
  state.requests.push({ url: route.request().url(), method: route.request().method(), body })
}

function ok(data: unknown = {}) {
  return JSON.stringify({ result: 'ok', data })
}

export async function mockModerationApis(page: Page, state: ModerationState) {
  page.on('request', (request) => {
    const url = request.url()
    if (url.includes('/v1/dm/chat/recall/') || url.includes('/v1/dm/chat/delete/')) {
      state.requests.push({
        url,
        method: request.method(),
        body: request.postData() || undefined,
      })
    }
  })

  await page.route('**/api/fapi/v1/dm/live/detail/refresh/v2/**', async (route) => {
    const original = await route.fetch()
    const json = await original.json()
    const detail = json.data && typeof json.data === 'object' ? json.data : { ...json }
    detail.pin_message_info = state.pinned
      ? {
          uuid: 'e2e-announcement',
          announcement_type: 1,
          user_info: { nickname: 'Moderation Test' },
          payload: { content: state.pinnedText },
        }
      : null
    json.data = detail
    await route.fulfill({ response: original, body: JSON.stringify(json) })
  })

  await page.route('**/api/fapi/v1/dm/live/message/pin/**', async (route) => {
    record(state, route)
    state.pinned = true
    await route.fulfill({ status: 200, contentType: 'application/json', body: ok() })
  })

  await page.route('**/api/fapi/v1/dm/live/message/unpin/**', async (route) => {
    record(state, route)
    state.pinned = false
    await route.fulfill({ status: 200, contentType: 'application/json', body: ok() })
  })

  for (const pattern of [
    '**/api/fapi/v1/dm/chat/recall/**',
    '**/api/fapi/v1/dm/chat/delete/**',
  ]) {
    await page.route(pattern, async (route) => {
      record(state, route)
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: ok({ content_me: 'You deleted a message' }),
      })
    })
  }

  await page.route('**/api/fapi/v1/dm/live/members/diamonds/v2/**', async (route) => {
    record(state, route)
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: ok([
        {
          user_id: state.memberUserId,
          nickname: state.memberNickname,
          user_name: state.memberNickname,
          diamonds: 0,
          level: 1,
          role: 9,
          live_user_role: 0,
        },
      ]),
    })
  })

  await page.route('**/api/fapi/v1/dm/live/remove/**', async (route) => {
    record(state, route)
    await route.fulfill({ status: 200, contentType: 'application/json', body: ok() })
  })
}

export function messageRow(page: Page, text: string): Locator {
  return page
    .getByText(text, { exact: true })
    .filter({ visible: true })
    .last()
    .locator('xpath=ancestor::div[contains(@class,"flex") and contains(@class,"gap-3")][1]')
}

/** 对消息正文节点执行 500ms 长按，打开 MessageMenu。 */
export async function longPressMessage(page: Page, text: string) {
  const content = page.getByText(text, { exact: true }).filter({ visible: true }).last()
  await expect(content).toBeVisible({ timeout: 20_000 })
  const row = messageRow(page, text)
  const box = await row.boundingBox()
  if (!box) throw new Error(`消息「${text}」没有可长按区域`)

  await page.mouse.move(box.x + Math.min(box.width / 2, 120), box.y + box.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(650)
  await page.mouse.up()
  await expect(page.locator('[data-long-press-menu]').filter({ visible: true }).first()).toBeVisible({
    timeout: 10_000,
  })
}

export function messageMenu(page: Page): Locator {
  return page.locator('[data-long-press-menu]').filter({ visible: true }).first()
}

export function announcementIcon(page: Page): Locator {
  return page.locator('button:has(span svg)').filter({ visible: true }).first()
}

export function announcementDialog(page: Page): Locator {
  return page
    .locator('div.fixed.inset-0')
    .filter({ has: page.getByRole('heading', { name: 'Live Announcement', exact: true }) })
    .first()
}

export async function expectRequest(
  state: ModerationState,
  suffix: string,
  check: (body: any) => void,
) {
  const request = state.requests.find((item) => item.url.includes(suffix))
  expect(request, `应捕获 ${suffix} 请求`).toBeTruthy()
  check(request!.body)
}
