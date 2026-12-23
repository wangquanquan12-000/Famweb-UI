import { expect, type Page } from '@playwright/test'
import {
  completeWaffoCashierPopup,
  deleteBoundTestCards,
  fillWaffoTestCard,
  packageButtons,
  parseCoinsBalance,
  readCoinBalance,
} from '../recharge/recharge'
import { hideDevOverlays } from './live'

export interface CustomGiftRequest {
  url: string
  method: string
  body: Record<string, unknown>
}

export interface CustomGiftState {
  requests: CustomGiftRequest[]
  gifts: Array<{ id: string; name: string; image: string; coins: number }>
  createError?: string
  deleteError?: string
}

const MOCK_IMAGE_URL = 'https://mock.local/e2e-custom-gift.png'
const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

function parseBody(raw: string): Record<string, unknown> {
  const text = raw || ''
  if (text.trim().startsWith('{')) return JSON.parse(text)
  return Object.fromEntries(new URLSearchParams(text))
}

function ok(data: unknown) {
  return JSON.stringify({ result: 'ok', data })
}

export async function mockCustomGiftApis(page: Page, state: CustomGiftState) {
  page.on('request', (request) => {
    const url = request.url()
    const tracked = ['/custom_gift/create/', '/custom_gift/delete/', '/custom_gift/open/', '/custom_gift/send']
    if (!tracked.some((suffix) => url.includes(suffix))) return
    state.requests.push({
      url,
      method: request.method(),
      body: parseBody(request.postData() || ''),
    })
  })

  await page.route('**/api/fapi/v1/core/system/init/show_settings/**', async (route) => {
    const original = await route.fetch()
    const json = await original.json()
    const data = json.data && typeof json.data === 'object' ? json.data : { ...json }
    data.LCEG = 1
    json.data = data
    await route.fulfill({ response: original, body: JSON.stringify(json) })
  })

  await page.route('**/api/fapi/v1/core/media/s3_presign/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: ok({ url: '/mock-s3-upload', fields: {}, resource_url: MOCK_IMAGE_URL }),
    }),
  )
  await page.route('**/mock-s3-upload*', (route) => route.fulfill({ status: 200, body: '' }))

  await page.route('**/api/fapi/v1/dm/live_plugin/custom_gift/create/**', async (route) => {
    const body = parseBody(route.request().postData() || '')
    const response = await route.fetch()
    const responseBody = await response.text()
    if (!response.ok() || /"result"\s*:\s*"?(?:fail|error)/i.test(responseBody)) {
      state.createError = `status=${response.status()} body=${responseBody}`
      await route.fulfill({
        status: response.status(),
        headers: response.headers(),
        body: responseBody,
      })
      return
    }
    const json = JSON.parse(responseBody)
    const data = json.data && typeof json.data === 'object' ? json.data : json
    state.gifts.push({
      id: String(data.id || data.gift_id || `e2e-gift-${Date.now()}`),
      name: String(body.name || 'E2E Gift'),
      image: String(body.image || MOCK_IMAGE_URL),
      coins: Number(body.price || 0),
    })
    await route.fulfill({
      status: response.status(),
      headers: response.headers(),
      body: responseBody,
    })
  })

  await page.route('**/api/fapi/v1/dm/live_plugin/custom_gift/delete/**', async (route) => {
    const body = parseBody(route.request().postData() || '')
    const response = await route.fetch()
    const responseBody = await response.text()
    if (!response.ok() || /"result"\s*:\s*"?(?:fail|error)/i.test(responseBody)) {
      state.deleteError = `status=${response.status()} body=${responseBody}`
      await route.fulfill({ status: response.status(), headers: response.headers(), body: responseBody })
      return
    }
    state.gifts = state.gifts.filter((gift) => gift.id !== String(body.gift_id))
    await route.fulfill({ status: response.status(), headers: response.headers(), body: responseBody })
  })
}

export async function ensureMemberBalance(page: Page, minCoins: number) {
  await hideDevOverlays(page)
  await page.goto('/recharge', { waitUntil: 'domcontentloaded' })
  await expect(packageButtons(page).first()).toBeVisible({ timeout: 30_000 })
  const before = parseCoinsBalance(await readCoinBalance(page))
  if (before >= minCoins) return

  try {
  await packageButtons(page).first().click()
  const popupPromise = page.context().waitForEvent('page', { timeout: 90_000 }).catch(() => null)
  await page.getByRole('button', { name: 'Recharge', exact: true }).click()

  const bindHeading = page.getByRole('heading', { name: 'Pay with Card', exact: true })
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline && !(await bindHeading.isVisible().catch(() => false))) {
    if (page.context().pages().some((p) => p.url().includes('cashier-sandbox.waffo.com'))) break
    await page.waitForTimeout(500)
  }
  if (await bindHeading.isVisible().catch(() => false)) {
    await fillWaffoTestCard(page)
    await page.getByRole('button', { name: 'Pay with Card', exact: true }).click()
  }

  let popup = page.context().pages().find((p) => p.url().includes('cashier-sandbox.waffo.com'))
  if (!popup) popup = (await popupPromise) ?? undefined
  if (!popup) throw new Error('充值没有打开 Waffo 收银台')
  await completeWaffoCashierPopup(popup)

  await expect
    .poll(
      async () => {
        await page.reload({ waitUntil: 'domcontentloaded' })
        return parseCoinsBalance(await readCoinBalance(page))
      },
      { timeout: 60_000, intervals: [1000, 2000, 3000] },
    )
    .toBeGreaterThan(before)
  } finally {
    // 如果充值流程临时绑定了固定测试卡，充值完成后立即删除，避免占用其他账号。
    await deleteBoundTestCards(page)
  }
}

function manageDialog(page: Page) {
  return page.locator('[data-e2e-dialog="custom-gift-manage"]').filter({ visible: true }).first()
}

/** 通过真实 UI 清理测试账号里遗留的自定义礼物，避免 create 命中数量上限。 */
export async function cleanupCustomGiftsViaUi(page: Page, state: CustomGiftState) {
  await hideDevOverlays(page)
  await page.locator('[data-e2e="preview-setting-custom-gift"]').filter({ visible: true }).first().click()
  const manage = manageDialog(page)
  await expect(manage).toBeVisible({ timeout: 15_000 })

  while ((await manage.locator('[data-e2e="custom-gift-item"]').count()) > 0) {
    const item = manage.locator('[data-e2e="custom-gift-item"]').first()
    await page.waitForTimeout(300)
    await item.locator('[data-e2e-button="custom-gift-delete"]').click()
    const confirm = page.locator('[data-confirm-dialog-root="true"]').filter({ visible: true }).first()
    await expect(confirm).toContainText(/Delete this gift|Deleting it will turn off custom gift/)
    await page.waitForTimeout(800)
    const deleteCountBefore = state.requests.filter((item) => item.url.includes('/custom_gift/delete/')).length
    await confirm.locator('[data-e2e-button="confirm-ok"]').first().click({ force: true })
    await expect
      .poll(
        () =>
          Boolean(state.deleteError) ||
          state.requests.filter((item) => item.url.includes('/custom_gift/delete/')).length > deleteCountBefore,
        { timeout: 10_000 },
      )
      .toBe(true)
    expect(state.deleteError, `真实 delete 失败：${state.deleteError}`).toBeUndefined()
  }

  await manage.locator('[data-e2e-button="custom-gift-close"]').click()
  await expect(manage).toBeHidden({ timeout: 10_000 })
}

export async function createCustomGift(page: Page, state: CustomGiftState, name: string, price: number) {
  await hideDevOverlays(page)
  await page.locator('[data-e2e="preview-setting-custom-gift"]').filter({ visible: true }).first().click()

  const manage = manageDialog(page)
  await expect(manage).toBeVisible({ timeout: 15_000 })
  await manage.locator('[data-e2e-button="custom-gift-add"]').click()

  const add = page.locator('[data-e2e-dialog="custom-gift-add"]').filter({ visible: true }).first()
  await expect(add).toBeVisible({ timeout: 10_000 })
  await add.locator('[data-e2e-input="custom-gift-image"]').setInputFiles({
    name: 'custom-gift.png',
    mimeType: 'image/png',
    buffer: Buffer.from(PNG_BASE64, 'base64'),
  })
  const cropConfirm = page.locator('[data-e2e-button="custom-gift-crop-confirm"]').filter({ visible: true }).first()
  await expect(cropConfirm).toBeVisible({ timeout: 10_000 })
  await cropConfirm.click()

  await add.locator('[data-e2e-input="custom-gift-name"]').fill(name)
  await add.locator('[data-e2e-input="custom-gift-price"]').fill(String(price))
  const save = add.locator('[data-e2e-button="custom-gift-save"]')
  await expect(save).toBeEnabled({ timeout: 15_000 })
  await save.click()
  await expect
    .poll(async () => Boolean(state.createError) || !(await add.isVisible().catch(() => false)), {
      timeout: 15_000,
    })
    .toBe(true)
  expect(state.createError, `真实 create 失败：${state.createError}`).toBeUndefined()
  await expect(add).toBeHidden({ timeout: 10_000 })

  const request = state.requests.find((item) => item.url.includes('/custom_gift/create/'))
  expect(request, '应捕获 custom_gift/create 请求').toBeTruthy()
  expect(request!.body).toMatchObject({ name, price: String(price) })
  await expect(manage.locator(`[data-e2e="custom-gift-item"][data-e2e-name="${name}"]`)).toBeVisible()
  await manage.locator('[data-e2e-button="custom-gift-close"]').click()
  await expect(manage).toBeHidden({ timeout: 10_000 })
}

export async function enableCustomGift(page: Page, state: CustomGiftState) {
  await hideDevOverlays(page)
  await page.getByTitle('More', { exact: true }).filter({ visible: true }).first().click()
  await page.locator('[data-e2e="live-more-custom-gift"]').filter({ visible: true }).first().click()

  const manage = manageDialog(page)
  await expect(manage).toBeVisible({ timeout: 15_000 })
  const toggle = manage.locator('[data-e2e-input="custom-gift-room-switch"]')
  if ((await toggle.getAttribute('aria-checked')) !== 'true') await toggle.click()
  await expect
    .poll(() => state.requests.some((item) => item.url.includes('/custom_gift/open/')), { timeout: 15_000 })
    .toBe(true)
  await manage.locator('[data-e2e-button="custom-gift-close"]').click()
  await expect(manage).toBeHidden({ timeout: 10_000 })
}

export async function sendCustomGiftAsAudience(page: Page, state: CustomGiftState, giftName: string) {
  await hideDevOverlays(page)

  const listResponses: Array<{ status: number; ok: boolean }> = []
  const collectListResponse = (response: any) => {
    if (!response.url().includes('/custom_gift/list')) return
    listResponses.push({ status: response.status(), ok: response.ok() })
  }
  page.on('response', collectListResponse)

  await page.getByTitle('Gift', { exact: true }).filter({ visible: true }).first().click()

  const tab = page.locator('[data-e2e="gift-tab"][data-e2e-tab="exclusive"]').filter({ visible: true }).first()
  await expect(tab, '观众端应出现 Exclusive tab').toBeVisible({ timeout: 20_000 })
  await tab.click()

  const gift = page
    .locator(`[data-e2e="gift-item"][data-e2e-tab="exclusive"][data-e2e-name="${giftName}"]`)
    .first()
  await expect(gift).toBeVisible({ timeout: 15_000 })
  await expect
    .poll(() => listResponses.some((item) => item.ok), { timeout: 20_000 })
    .toBe(true)
  await gift.click()

  const sendResponses: Array<{ status: number; location?: string; ok: boolean }> = []
  const collect = (response: any) => {
    if (!response.url().includes('/custom_gift/send')) return
    sendResponses.push({
      status: response.status(),
      location: response.headers()['location'],
      ok: response.ok(),
    })
  }
  page.on('response', collect)
  await page.locator('[data-e2e-button="gift-send"]').click()
  await expect.poll(() => sendResponses.length > 0, { timeout: 30_000 }).toBe(true)
  await page.waitForTimeout(1000)
  page.off('response', collect)

  const finalResponse = sendResponses.find(
    (item) => item.status < 300 || item.status >= 400,
  )
  const summary = JSON.stringify(sendResponses)
  expect(finalResponse, `真实 custom_gift/send 应有最终响应，responses=${summary}`).toBeTruthy()
  expect(
    finalResponse!.ok,
    `真实 custom_gift/send 应成功，responses=${summary}`,
  ).toBeTruthy()

  const request = state.requests.find((item) => item.url.includes('/custom_gift/send'))
  expect(request, '应捕获 custom_gift/send 请求').toBeTruthy()
  expect(request!.body.gift_id).toBeTruthy()
  expect(request!.body.live_id).toBeTruthy()
  expect(request!.body.uuid).toBeTruthy()
  page.off('response', collectListResponse)
}

export async function deleteCustomGift(page: Page, state: CustomGiftState, giftName: string) {
  await hideDevOverlays(page)
  await page.getByTitle('More', { exact: true }).filter({ visible: true }).first().click()
  await page.locator('[data-e2e="live-more-custom-gift"]').filter({ visible: true }).first().click()

  const manage = manageDialog(page)
  await expect(manage).toBeVisible({ timeout: 15_000 })
  const item = manage.locator(`[data-e2e="custom-gift-item"][data-e2e-name="${giftName}"]`)
  await expect(item).toBeVisible({ timeout: 10_000 })
  await page.waitForTimeout(500)
  await item.locator('[data-e2e-button="custom-gift-delete"]').click()

  const confirm = page.locator('[data-confirm-dialog-root="true"]').filter({ visible: true }).first()
  await expect(confirm).toContainText(/Delete this gift|Deleting it will turn off custom gift/)
  await page.waitForTimeout(800)
  const deleteCountBefore = state.requests.filter((item) => item.url.includes('/custom_gift/delete/')).length
  await confirm.locator('[data-e2e-button="confirm-ok"]').first().click({ force: true })
  await expect
    .poll(
      () =>
        state.requests.filter((item) => item.url.includes('/custom_gift/delete/')).length > deleteCountBefore,
      { timeout: 15_000 },
    )
    .toBe(true)
  await expect(item).toHaveCount(0, { timeout: 15_000 })
  await manage.locator('[data-e2e-button="custom-gift-close"]').click()
  await expect(manage).toBeHidden({ timeout: 10_000 })
}
