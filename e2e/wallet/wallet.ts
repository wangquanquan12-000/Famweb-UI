import { expect, type Page } from '@playwright/test'

export interface WalletRequest {
  url: string
  method: string
  body: Record<string, unknown>
}

export interface WalletState {
  coins: number
  cash: number
  requests: WalletRequest[]
}

export const E2E_FRIEND_ID = 'e2e-wallet-friend'
export const RECHARGE_PRODUCT_ID = 'e2e-recharge-product'
export const EXCHANGE_PRODUCT_ID = 'e2e-exchange-product'
export const CARD_PAYMENT_KEY_ID = 'e2e-waffo-card'

function apiRoute(path: string) {
  return new RegExp(`/api/fapi/v1/${path}/?(?:\\?.*)?$`)
}

function ok(data: unknown = {}) {
  return JSON.stringify({ result: 'ok', data })
}

function parseBody(raw: string): Record<string, unknown> {
  const text = raw || ''
  if (text.trim().startsWith('{')) return JSON.parse(text)
  return Object.fromEntries(new URLSearchParams(text))
}

function accounts(state: WalletState) {
  return { '5': { balance: state.coins }, show_send_coins: 1 }
}

function walletInfo(state: WalletState) {
  return {
    show_assets: 1,
    total_balance: state.cash,
    pending_balance: 0,
    history_earnings: 0,
  }
}

export async function mockWalletApis(page: Page, state: WalletState) {
  await page.route(apiRoute('pay/account/accounts'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: ok(accounts(state)) }),
  )
  await page.route(apiRoute('pay/account/info'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: ok(walletInfo(state)) }),
  )
  await page.route(apiRoute('core/system/init/show_settings'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: ok({ wallet_faq_switch: '0' }) }),
  )
  await page.route(apiRoute('core/appuser/setting_list'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: ok({ show_my_cards: false }) }),
  )
  await page.route(apiRoute('pay/charge/show_balance_recharge'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: ok({ show_balance_recharge: 1 }) }),
  )

  await page.route(apiRoute('core/sociallink/friends'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: ok([
        {
          id: E2E_FRIEND_ID,
          user_id: E2E_FRIEND_ID,
          nickname: 'E2E Friend',
          user_name: 'e2e_wallet_friend',
          portrait: 'https://res.joinfambase.com/media/icons/iconTier1_2026.png',
        },
      ]),
    }),
  )
  await page.route(apiRoute('core/sociallink/friend/sync'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: ok([]) }),
  )

  const record = async (route: any, data: unknown = {}, onBody?: (body: Record<string, unknown>) => void) => {
    const body = parseBody(route.request().postData() || '')
    state.requests.push({ url: route.request().url(), method: route.request().method(), body })
    onBody?.(body)
    await route.fulfill({ status: 200, contentType: 'application/json', body: ok(data) })
  }

  await page.route(apiRoute('pay/tips/send_coins'), (route) =>
    record(route, {}, () => {
      state.coins -= 100
    }),
  )

  await page.route(apiRoute('pay/product/charge-products-balance'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: ok({
        msg: 'Exchange Coins',
        products: [{ id: EXCHANGE_PRODUCT_ID, coins: 50, price: 1, bonus: 0 }],
      }),
    }),
  )
  await page.route(apiRoute('pay/charge/balance_recharge'), (route) =>
    record(route, {}, () => {
      state.coins += 50
      state.cash -= 1
    }),
  )

  await page.route(apiRoute('pay/product/charge-products'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: ok({
        data: [{ id: RECHARGE_PRODUCT_ID, coins: 100, price: 1, bonus: 0 }],
        data_ext: { title: '' },
      }),
    }),
  )
  await page.route(apiRoute('pay/charge/product_bonus'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: ok({ with_bonus_coins: 100 }) }),
  )
  await page.route(apiRoute('pay/charge/card/get_channel_detail'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: ok({ channel_name: 'waffo' }) }),
  )
  await page.route(apiRoute('pay/charge/waffo/card/list'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: ok([
        {
          payment_key_id: CARD_PAYMENT_KEY_ID,
          card_last4: '4444',
          card_brand: 'visa',
          is_default: 1,
        },
      ]),
    }),
  )
  await page.route(apiRoute('pay/charge/waffo/pay_with_card'), (route) =>
    record(route, { coins: 100 }, () => {
      state.coins += 100
    }),
  )

  await page.route(apiRoute('pay/payment/withdraw/check'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: ok({ withdraw_function_state: 1 }) }),
  )
  await page.route(apiRoute('pay/payment/withdraw_info'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: ok({
        data: {
          withdraw_country: 'United States',
          withdraw_country_code: 'US',
          has_approved_tax: 1,
          risk_data: { withdrawal_min_amount: 50 },
        },
      }),
    }),
  )
  await page.route(apiRoute('pay/account/balance'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: ok({ avail_balance: 500 }) }),
  )
  await page.route(apiRoute('pay/payment/withdraw'), (route) => record(route))
}

export function expectWalletRequest(state: WalletState, suffix: string) {
  const request = state.requests.find((item) => item.url.includes(suffix))
  expect(request, `应捕获请求 ${suffix}`).toBeTruthy()
  return request!
}
