import fs from 'node:fs'
import { expect, type Page, type Response } from '@playwright/test'
import { MEMBER_AUTH_FILE, hideDevOverlays } from './live'

export interface LiveGiftRequest {
  url: string
  method: string
  body: Record<string, unknown>
}

export interface LiveGiftState {
  requests: LiveGiftRequest[]
}

export interface SentGift {
  giftId: string
  price: number
  balanceBefore: number
  balanceAfterExpected: number
}

function parseBody(raw: string): Record<string, unknown> {
  const text = raw || ''
  if (text.trim().startsWith('{')) return JSON.parse(text)
  return Object.fromEntries(new URLSearchParams(text))
}

export function readMemberUserId(): string {
  const raw = fs.readFileSync(MEMBER_AUTH_FILE, 'utf8')
  const state = JSON.parse(raw)
  for (const origin of state.origins || []) {
    const item = (origin.localStorage || []).find(
      (entry: { name?: string; key?: string }) =>
        (entry.name || entry.key) === 'fambase-login-user-id',
    )
    if (item?.value) return String(item.value)
  }
  throw new Error('成员登录态里没有 fambase-login-user-id')
}

export function trackLiveGiftRequests(page: Page, state: LiveGiftState) {
  page.on('request', (request) => {
    if (!request.url().includes('/v1/dm/conversation/send_gift')) return
    state.requests.push({
      url: request.url(),
      method: request.method(),
      body: parseBody(request.postData() || ''),
    })
  })
}

function giftPanel(page: Page) {
  return page.locator('[data-e2e-dialog="gift"]').filter({ visible: true }).first()
}

export async function openLiveGiftPanel(page: Page) {
  await hideDevOverlays(page)
  if (await giftPanel(page).count()) return giftPanel(page)

  const entry = page.locator('[data-e2e="gift-entry"]').filter({ visible: true }).first()
  await expect(entry, '直播间应有 Gift 入口').toBeVisible({ timeout: 15_000 })
  await entry.click()
  await expect(giftPanel(page), '应打开礼物面板').toBeVisible({ timeout: 15_000 })
  return giftPanel(page)
}

export async function closeLiveGiftPanel(page: Page) {
  if (!(await giftPanel(page).count())) return
  const close = giftPanel(page).locator('button').filter({ has: page.locator('svg.lucide-x') }).first()
  if (await close.count()) await close.click({ force: true })
}

export async function pickCheapestGift(page: Page): Promise<SentGift> {
  const panel = await openLiveGiftPanel(page)
  const giftItems = panel.locator('[data-e2e="gift-item"][data-e2e-tab="gift"]')
  await expect(giftItems.first(), '普通礼物列表应可见').toBeVisible({ timeout: 20_000 })

  const count = await giftItems.count()
  let cheapestIndex = -1
  let cheapestPrice = Number.MAX_SAFE_INTEGER
  for (let i = 0; i < count; i++) {
    const rawPrice = await giftItems.nth(i).getAttribute('data-e2e-price')
    const price = Number(String(rawPrice || '').replace(/,/g, ''))
    if (Number.isFinite(price) && price >= 1 && price < cheapestPrice) {
      cheapestPrice = price
      cheapestIndex = i
    }
  }
  expect(cheapestIndex, '应找到普通礼物').toBeGreaterThanOrEqual(0)

  const gift = giftItems.nth(cheapestIndex)
  const giftId = await gift.getAttribute('data-e2e-gift-id')
  expect(giftId, '礼物项应有 gift id').toBeTruthy()

  const balance = panel.locator('[data-e2e="gift-balance"]')
  await expect.poll(async () => await balance.getAttribute('data-e2e-value'), { timeout: 15_000 }).toBeTruthy()
  const balanceBefore = Number(await balance.getAttribute('data-e2e-value'))

  await gift.click()
  await expect(gift).toHaveAttribute('data-e2e-selected', 'true')

  return {
    giftId: giftId!,
    price: cheapestPrice,
    balanceBefore,
    balanceAfterExpected: balanceBefore - cheapestPrice,
  }
}

function isRedirect(status: number) {
  return status >= 300 && status < 400
}

async function readResponseText(response: Response) {
  try {
    return await response.text()
  } catch {
    return ''
  }
}

export async function sendCheapestGift(page: Page, state: LiveGiftState) {
  const sent = await pickCheapestGift(page)
  const requestCountBefore = state.requests.length
  const responsePromise = page.waitForResponse(
    (response) =>
      response.url().includes('/v1/dm/conversation/send_gift') && !isRedirect(response.status()),
    { timeout: 30_000 },
  )

  const send = page.locator('[data-e2e-button="gift-send"]').filter({ visible: true }).first()
  await expect(send).toBeEnabled({ timeout: 10_000 })
  await send.click()

  const response = await responsePromise
  const responseText = await readResponseText(response)
  expect(response.ok(), `send_gift HTTP 应成功，status=${response.status()} body=${responseText}`).toBeTruthy()
  expect(responseText, 'send_gift 应返回 JSON').toBeTruthy()

  const payload = JSON.parse(responseText)
  expect(payload?.result, `send_gift 业务应成功：${responseText}`).toBe('ok')
  const returnedBalance = Number(payload?.data?.balance ?? payload?.balance)
  if (Number.isFinite(returnedBalance)) {
    expect(returnedBalance, '响应余额应等于发送前余额减礼物价格').toBe(sent.balanceAfterExpected)
  }

  await expect.poll(() => state.requests.length, { timeout: 10_000 }).toBeGreaterThan(requestCountBefore)
  const request = state.requests[state.requests.length - 1]
  expect(request.url, '应捕获 send_gift 请求').toContain('/v1/dm/conversation/send_gift')
  expect(request.body.gift_id).toBe(sent.giftId)
  expect(request.body.id, 'conversation_id 应存在').toBeTruthy()
  expect(request.body.uuid, 'uuid 应存在').toBeTruthy()
  expect(request.body.live_id, 'live_id 应存在').toBeTruthy()
  expect(String(request.body.source)).toBe('2')
  expect(['1', '2']).toContain(String(request.body.location_type))

  const balance = page.locator('[data-e2e="gift-balance"]')
  await expect
    .poll(async () => {
      if (!(await balance.count())) return true
      return Number(await balance.getAttribute('data-e2e-value')) === sent.balanceAfterExpected
    }, { timeout: 15_000 })
    .toBe(true)

  return sent
}

export async function expectGiftMessage(page: Page, giftId: string, senderId: string) {
  await hideDevOverlays(page)
  const message = page.locator(
    `[data-e2e="gift-message"][data-e2e-gift-id="${giftId}"][data-e2e-sender-id="${senderId}"]`,
  )
  await expect(message.first(), '主播端应收到观众礼物消息').toBeVisible({ timeout: 20_000 })
}

export async function openContributionRanking(page: Page) {
  await hideDevOverlays(page)
  const entry = page.locator('[data-e2e="live-viewers-entry"]').filter({ visible: true }).first()
  await expect(entry, '应有 Viewers 入口').toBeVisible({ timeout: 15_000 })
  await entry.click()

  const dialog = page.locator('[data-e2e-dialog="contribution-ranking"]').filter({ visible: true }).first()
  await expect(dialog).toBeVisible({ timeout: 15_000 })
  return dialog
}

export async function closeContributionRanking(page: Page) {
  const dialog = page.locator('[data-e2e-dialog="contribution-ranking"]').filter({ visible: true }).first()
  if (!(await dialog.count())) return
  await dialog.locator('[data-e2e-button="contribution-ranking-close"]').click({ force: true })
  await expect(dialog).toBeHidden({ timeout: 10_000 })
}

export async function readMemberDiamonds(page: Page, memberUserId: string): Promise<number> {
  // 轮询读取时上一次的弹窗可能还开着，先关掉再重新打开以触发 API 刷新。
  await closeContributionRanking(page)
  const dialog = await openContributionRanking(page)
  const row = dialog.locator(`[data-e2e="viewer-row"][data-e2e-user-id="${memberUserId}"]`).first()
  await expect(row, '贡献榜应有成员行').toBeVisible({ timeout: 15_000 })
  const diamonds = row.locator('[data-e2e="viewer-diamonds"]')
  await expect(diamonds).toBeVisible({ timeout: 10_000 })
  return Number(await diamonds.getAttribute('data-e2e-value'))
}
