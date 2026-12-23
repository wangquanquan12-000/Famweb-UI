import { expect, type Page, type Route } from '@playwright/test'
import { GROUP_ID, hideDevOverlays } from '../live/live'

export const LOVENSE_TOYS = [
  {
    id: 'lush3-1',
    name: 'Lush 3',
    toyType: 'lush3',
    nickname: '',
    hVersion: '1.0.0',
    fVersion: 100,
    battery: 88,
    connected: true,
  },
]

export interface LovenseRequest {
  url: string
  method: string
  body: unknown
}

export interface LovenseMockState {
  requests: LovenseRequest[]
  failDeviceUpdate: boolean
}

export async function installFakeLovenseSdk(page: Page) {
  await page.addInitScript(() => {
    class FakeLovenseBasicSdk {
      options: any
      handlers: Record<string, Array<(...args: any[]) => void>> = {}
      appStatus = false
      toys: any[] = [
        {
          id: 'lush3-1',
          name: 'Lush 3',
          toyType: 'lush3',
          nickname: '',
          hVersion: '1.0.0',
          fVersion: 100,
          battery: 88,
          connected: true,
        },
      ]

      constructor(options: any) {
        this.options = options
        ;(window as any).__lovenseCommands = []
        ;(window as any).__lovenseFake = {
          connect: () => this.setAppStatus(true),
          commands: () => (window as any).__lovenseCommands,
        }
        // wrapper 在 new 之后才 on('ready')，必须异步 emit。
        queueMicrotask(() => this.emit('ready', this))
      }

      on(event: string, cb: (...args: any[]) => void) {
        ;(this.handlers[event] ||= []).push(cb)
        return this
      }

      off(event: string, cb?: (...args: any[]) => void) {
        this.handlers[event] = cb
          ? (this.handlers[event] || []).filter((fn) => fn !== cb)
          : []
        return this
      }

      emit(event: string, ...args: any[]) {
        for (const cb of this.handlers[event] || []) cb(...args)
      }

      setAppStatus(status: boolean) {
        this.appStatus = status
        this.emit('appStatusChange', status)
        this.emit('toyOnlineChange')
        this.emit('toyInfoChange', this.getOnlineToys())
      }

      async getQrcode() {
        return { qrcodeUrl: 'data:image/png;base64,iVBORw0KGgo=', qrcode: 'MOCK_QR' }
      }

      async getQRCode() {
        return this.getQrcode()
      }

      getAppStatus() {
        return this.appStatus
      }

      getOnlineToys() {
        return this.appStatus ? this.toys : []
      }

      getToys() {
        return this.toys
      }

      checkToyOnline() {
        return this.getOnlineToys().length > 0
      }

      getDeviceInfo() {
        return {
          deviceCode: 'mock',
          domain: 'localhost',
          httpsPort: 443,
          appVersion: 'mock',
          platform: 'web',
          appType: this.options?.appType || 'remote',
        }
      }

      connectLovenseAPP() {
        this.setAppStatus(true)
      }

      sendToyCommand(params: unknown) {
        ;(window as any).__lovenseCommands.push(params)
      }

      sendPatternCommand(params: unknown) {
        ;(window as any).__lovenseCommands.push(params)
      }

      sendPresetCommand(params: unknown) {
        ;(window as any).__lovenseCommands.push(params)
      }

      stopToyAction(params: unknown) {
        ;(window as any).__lovenseCommands.push({
          stop: true,
          ...((params && typeof params === 'object' ? params : {}) as Record<string, unknown>),
        })
      }

      destroy() {}
    }

    ;(window as any).LovenseBasicSdk = FakeLovenseBasicSdk
  })
}

function requestBody(route: Route): unknown {
  try {
    return route.request().postDataJSON()
  } catch {
    return route.request().postData()
  }
}

function record(state: LovenseMockState, route: Route) {
  state.requests.push({ url: route.request().url(), method: route.request().method(), body: requestBody(route) })
}

function ok(data: unknown = {}) {
  return JSON.stringify({ result: 'ok', data })
}

/** mock init 时保留真实响应里的其它字段，只改 Lovense 开关。 */
export async function mockInitFlag(page: Page, enabled: boolean) {
  await page.unroute('**/api/fapi/v1/dm/live/init/**').catch(() => {})
  await page.route('**/api/fapi/v1/dm/live/init/**', async (route) => {
    const original = await route.fetch()
    const json = await original.json()
    json.data = {
      ...(json.data || {}),
      live_extension_function_enable: enabled ? 1 : 0,
      extension_enable: enabled ? 1 : 0,
    }
    await route.fulfill({ response: original, body: JSON.stringify(json) })
  })
}

export async function mockLovenseApis(page: Page, state: LovenseMockState) {
  await page.route('https://api.lovense-api.com/api/basicApi/getToken', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ code: 0, message: 'Success', data: { authToken: 'fake-lovense-token' } }),
    }),
  )

  await page.route(/\/api\/fapi\/v1\/dm\/live\/extension\/(?:\?.*)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: ok([
        {
          package_id: 'starter',
          selected: 1,
          name: 'Starter Package',
          content: 'Recommended for beginners',
          gift_list: [
            {
              id: 'gift-5s',
              name: 'Vibrate 5s',
              image: 'data:image/png;base64,iVBORw0KGgo=',
              coins: 99,
              duration: 5,
            },
          ],
        },
      ]),
    }),
  )

  await page.route(/\/api\/fapi\/v1\/dm\/live\/extension\/update\/(?:\?.*)?$/, async (route) => {
    record(state, route)
    if (state.failDeviceUpdate) {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 500, message: 'Failed to update device status' } }),
      })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: ok() })
  })

  await page.route(/\/api\/fapi\/v1\/dm\/live\/extension\/status\/(?:\?.*)?$/, async (route) => {
    record(state, route)
    await route.fulfill({ status: 200, contentType: 'application/json', body: ok() })
  })

  await page.route(/\/api\/fapi\/v1\/dm\/live\/extension\/open\/(?:\?.*)?$/, async (route) => {
    record(state, route)
    await route.fulfill({ status: 200, contentType: 'application/json', body: ok() })
  })

  await page.route(/\/api\/fapi\/v1\/dm\/live\/extension\/close\/(?:\?.*)?$/, async (route) => {
    record(state, route)
    await route.fulfill({ status: 200, contentType: 'application/json', body: ok() })
  })
}

export async function openLiveCreatePreview(page: Page) {
  await page.goto(`/live/create?id=${GROUP_ID}`, { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('button', { name: 'Start Live', exact: true }).first()).toBeVisible({
    timeout: 30_000,
  })
}

export function extensionsButton(page: Page) {
  return page.getByRole('button', { name: /Extensions/ }).filter({ visible: true }).first()
}

export async function openLovenseQrDialog(page: Page) {
  await extensionsButton(page).click()
  await expect(page.getByText('Step to Connect Extension', { exact: true })).toBeVisible({ timeout: 20_000 })
}

export async function authorizeAndContinueToPrice(page: Page) {
  const next = page.getByRole('button', { name: 'Next', exact: true }).filter({ visible: true }).first()
  await expect(next).toBeDisabled()

  await page.getByRole('button', { name: 'Authorize', exact: true }).click()
  await expect(next).toBeEnabled({ timeout: 15_000 })
  await next.click()

  await expect(page.getByRole('heading', { name: 'Select Extension' })).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText('You can connect up to 3 devices.', { exact: true })).toBeVisible()
}

export async function selectToyAndContinue(page: Page, toyName = 'Lush 3') {
  await page.getByText(toyName, { exact: true }).first().click()
  const next = page.getByRole('button', { name: 'Next', exact: true }).filter({ visible: true }).first()
  await expect(next).toBeEnabled()
  await next.click()
  await expect(page.getByRole('heading', { name: 'Select Price' })).toBeVisible({ timeout: 20_000 })
}

export async function confirmPackage(page: Page) {
  await expect(page.getByText('Starter Package', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Previous package' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect(page.getByRole('heading', { name: /Live Extension \(Beta\)/ })).toBeVisible({ timeout: 20_000 })
}

export async function finishQrFlow(page: Page) {
  await openLovenseQrDialog(page)
  await authorizeAndContinueToPrice(page)
  await selectToyAndContinue(page)
  await confirmPackage(page)
}

export function deviceCard(page: Page, toyName = 'Lush 3') {
  return page.locator('div.bg-fam-card').filter({ hasText: toyName }).first()
}

const MOCK_GIFT_IMAGE = 'data:image/png;base64,iVBORw0KGgo='

export const MOCK_LOVENSE_LIVE_ID = 'mock-lovense-live'
export const MOCK_LOVENSE_HOST_ID = 'mock-lovense-host'

function mockLiveDetail() {
  return {
    id: MOCK_LOVENSE_LIVE_ID,
    live_id: MOCK_LOVENSE_LIVE_ID,
    conversation_id: GROUP_ID,
    owner: {
      user_id: MOCK_LOVENSE_HOST_ID,
      user_name: 'Mock Host',
      nickname: 'Mock Host',
      portrait: MOCK_GIFT_IMAGE,
    },
    owner_id: MOCK_LOVENSE_HOST_ID,
    status: 1,
    role: 2,
    live_user_role: 2,
    title: 'Mock Lovense Live',
    token_info: { token: 'fake-agora-token', uid: 2001 },
    lsinit: { lsplat: 1, lsaid: 'mock-lsaid' },
    live_user_infos: [{ user_id: MOCK_LOVENSE_HOST_ID, trans_uid: 1001 }],
    extension_switch: 1,
    extension_connect_status: 1,
    live_user_extension_state: {
      [MOCK_LOVENSE_HOST_ID]: {
        extension_switch: 1,
        extension_status: [
          { identifier: 'lush3-1', name: 'Lush 3', toy_type: 'lush3', is_connected: 1 },
        ],
      },
    },
    extension_progress: {
      ready: 4,
      current_play: {
        seq_num: 'mock-seq-1',
        countdown_end_ts: 0,
        user_info: {
          user_id: 'mock-sender',
          nickname: 'MockSender',
          user_name: 'MockSender',
          portrait: MOCK_GIFT_IMAGE,
        },
        extension_gift_info: {
          gift_id: 'gift-5s',
          name: 'Vibrate 5s',
          duration: 5,
          vibrate: 3,
          level_icon: MOCK_GIFT_IMAGE,
          toy_mode_levels: { vibrate: 3 },
        },
      },
      queue_list: [2, 3, 4, 5].map((index) => ({
        seq_num: `mock-seq-${index}`,
        user_info: { user_id: `mock-next-${index}`, nickname: `Next ${index}`, portrait: MOCK_GIFT_IMAGE },
        extension_gift_info: {
          gift_id: 'gift-5s',
          name: 'Vibrate 5s',
          duration: 5,
          level_icon: MOCK_GIFT_IMAGE,
        },
      })),
    },
  }
}

/** 让会话页出现一个假的直播横幅，并 mock 观众 join/live detail/check_join。 */
export async function mockAudienceLiveEntry(page: Page) {
  await page.route('**/api/fapi/v1/dm/conversation/detail/**', async (route) => {
    const original = await route.fetch()
    const json = await original.json()
    const detail =
      json.data && typeof json.data === 'object'
        ? json.data
        : { ...json }
    detail.live_list = [
      {
        live_id: MOCK_LOVENSE_LIVE_ID,
        title: 'Mock Lovense Live',
        paid_live: 0,
        extension_switch: 1,
        extension_enable: 1,
        os_type: 'web',
        start_source: 0,
        user_info: {
          user_id: MOCK_LOVENSE_HOST_ID,
          nickname: 'Mock Host',
          portrait: MOCK_GIFT_IMAGE,
        },
      },
    ]
    json.data = detail
    await route.fulfill({ response: original, body: JSON.stringify(json) })
  })

  await page.route('**/api/fapi/v1/dm/live/detail/refresh/v2/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: ok(mockLiveDetail()) }),
  )

  await page.route('**/api/fapi/v1/dm/live/paid/check_join/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ result: 1 }) }),
  )

  await page.route('**/api/fapi/v1/dm/live/join/v2/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: ok(mockLiveDetail()) }),
  )
}

export async function openMockAudienceLive(page: Page) {
  await page.goto(`/conversation/${GROUP_ID}`, { waitUntil: 'domcontentloaded' })
  await hideDevOverlays(page)
  const banner = page.locator(`[data-conversation-live-id="${MOCK_LOVENSE_LIVE_ID}"]`).first()
  await expect(banner).toBeVisible({ timeout: 20_000 })
  await banner.click()
  await hideDevOverlays(page)
}

export async function expectLovensePlaybackCountdown(page: Page) {
  await expect(
    page.getByText('Responding to', { exact: true }).filter({ visible: true }).first(),
    '应看到 Lovense 播放卡片',
  ).toBeVisible({ timeout: 20_000 })
  await expect(page.getByRole('img', { name: /level/i }).filter({ visible: true }).first()).toBeVisible({
    timeout: 3_000,
  })

  const countdown = page
    .locator('span.text-xs.font-semibold')
    .filter({ hasText: /^\d+s$/ })
    .filter({ visible: true })
    .first()
  await expect(countdown, '播放卡片应有倒计时').toBeVisible({ timeout: 3_000 })
  const first = await countdown.innerText()

  await expect(page.getByText('+1', { exact: true }).filter({ visible: true }).first()).toBeVisible({
    timeout: 3_000,
  })

  await expect
    .poll(() => countdown.innerText(), { timeout: 4_000, intervals: [250] })
    .not.toBe(first)
}
