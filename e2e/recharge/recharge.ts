import fs from 'node:fs'
import path from 'node:path'
import { expect, type Locator, type Page } from '@playwright/test'
import { AUTH_DIR } from '../support/env'

/** 充值页套餐按钮：网格里每个按钮带 $ 价格 */
export function packageButtons(page: Page): Locator {
  return page.locator('.recharge-package-grid button')
}

export async function openRechargePage(page: Page) {
  await page.goto('/recharge', { waitUntil: 'domcontentloaded' })
  await expect(page.getByText('Recharge', { exact: true }).first()).toBeVisible({ timeout: 30_000 })
  await expect(packageButtons(page).first()).toBeVisible({ timeout: 30_000 })
}

export async function readTotalCoins(page: Page): Promise<string> {
  const label = page.getByText('Total Coins', { exact: true })
  await expect(label).toBeVisible({ timeout: 20_000 })
  const row = label.locator('xpath=..')
  await expect(row).not.toContainText(/^\s*$/)
  return (await row.innerText()).replace(/\s+/g, ' ').trim()
}

export async function readCoinBalance(page: Page): Promise<string> {
  const balance = page.getByText(/^Coins:\s*[\d,]+$/)
  await expect(balance.first()).toBeVisible({ timeout: 20_000 })
  return (await balance.first().innerText()).replace(/\s+/g, ' ').trim()
}

/** 付款方式行出现，说明当前账号已有可扣款的卡 */
export function paymentMethodRow(page: Page): Locator {
  return page.getByText('Payment Method', { exact: true })
}

export async function closeCardForm(page: Page, title?: string) {
  const form = page.locator('[data-e2e="card-form"]').filter({ visible: true }).first()
  await expect(form).toBeVisible({ timeout: 20_000 })
  if (title) {
    await expect(form.getByRole('heading', { name: title, exact: true })).toBeVisible({ timeout: 10_000 })
  }
  await form.locator('[data-e2e-button="card-form-close"]').click({ force: true })
  await expect(form).toBeHidden({ timeout: 10_000 })
}

/** 没有绑卡的成员测试号。用户这次写成 18283843162，仓库里已保存的成员号是 18284853162。 */
export const UNBOUND_MEMBER_AUTH_FILE = path.join(AUTH_DIR, process.env.E2E_MEMBER_AUTH_FILE || 'member-18284853162.json')

export const TEST_CARD_LAST4 = '4444'

export const WAFFO_TEST_CARD = {
  number: '5555555555554444',
  expiry: '12/30',
  cvc: '100',
  name: 'Jane Doe',
  zip: '10001',
}

export const TEST_CARD_LABEL = new RegExp(`(?:••••|\\*\\*\\*\\*)\\s*${TEST_CARD_LAST4}`)

export function hasUnboundMemberAuth(): boolean {
  return fs.existsSync(UNBOUND_MEMBER_AUTH_FILE)
}

async function hideCardsPageOverlays(page: Page) {
  await page.addStyleTag({
    content: 'nextjs-portal, [data-nextjs-dialog-overlay], [data-nextjs-toast], #__vconsole { display: none !important; }',
  }).catch(() => {})
}

async function openCardsPage(page: Page) {
  await page.goto('/me/cards', { waitUntil: 'domcontentloaded' })
  await hideCardsPageOverlays(page)
  await expect(page.getByText('My Cards', { exact: true }).first()).toBeVisible({ timeout: 30_000 })
}

async function clickConfirmOk(page: Page) {
  const confirm = page.locator('[data-confirm-dialog-root="true"]').filter({ visible: true }).first()
  await expect(confirm).toBeVisible({ timeout: 10_000 })
  await page.waitForTimeout(500)
  const ok = confirm.locator('[data-e2e-button="confirm-ok"]').first()
  if (await ok.count()) {
    await ok.click({ force: true })
    return
  }
  await confirm.getByRole('button', { name: 'Remove Card', exact: true }).last().click({ force: true })
}

/** 删除当前账号下所有测试卡；每个绑卡用例前后都调用，避免固定卡被别的账号占用。 */
export async function deleteBoundTestCards(page: Page) {
  await openCardsPage(page)

  const noCard = page.getByText('No card yet.', { exact: true })
  await expect(noCard.or(page.locator('[data-e2e="card-item"]').first())).toBeVisible({ timeout: 20_000 })
  if (await noCard.isVisible().catch(() => false)) return

  const cards = page.locator('[data-e2e="card-item"]')
  while ((await cards.count()) > 0) {
    const card = cards.first()
    await card.locator('[data-e2e-button="card-more"]').click()
    const remove = page.getByRole('button', { name: 'Remove Card', exact: true }).filter({ visible: true }).first()
    await expect(remove).toBeVisible({ timeout: 10_000 })
    await remove.click()
    await clickConfirmOk(page)
    await expect(card).toHaveCount(0, { timeout: 20_000 })
  }
  await expect(noCard).toBeVisible({ timeout: 10_000 })
}

/** 在当前账号绑定固定测试卡；已绑则直接返回。 */
export async function bindTestCard(page: Page) {
  await openCardsPage(page)
  const existing = page.locator(`[data-e2e="card-item"][data-e2e-last4="${TEST_CARD_LAST4}"]`)
  if (await existing.count()) return

  const noCard = page.getByText('No card yet.', { exact: true })
  if (await noCard.isVisible().catch(() => false)) {
    await noCard.locator('xpath=..').getByRole('button', { name: 'Link a Card', exact: true }).click()
  } else {
    await page.getByRole('button', { name: 'Link a Card', exact: true }).first().click()
  }

  const heading = page.getByRole('heading', { name: 'Link a Card', exact: true })
  await expect(heading).toBeVisible({ timeout: 20_000 })
  await fillWaffoTestCard(page)
  const submit = page.getByRole('button', { name: 'Link a Card', exact: true }).last()
  await expect(submit).toBeEnabled({ timeout: 15_000 })
  await submit.click()

  await expect(existing).toBeVisible({ timeout: 60_000 })
  await expect(heading).toBeHidden({ timeout: 10_000 })
}

export function parseCoinsBalance(text: string): number {
  const match = text.replace(/\s+/g, ' ').match(/Coins:\s*([\d,]+)/)
  if (!match) throw new Error(`无法从余额文案解析金币数: ${text}`)
  return Number(match[1].replace(/,/g, ''))
}

export async function fillWaffoTestCard(page: Page) {
  const cardNumber = page.getByPlaceholder('Card number')
  await expect(cardNumber).toBeVisible({ timeout: 30_000 })

  // Safari 下 fill() 对带自动格式化的受控输入偶尔不同步，逐字符输入后回读。
  await cardNumber.fill('')
  await cardNumber.pressSequentially(WAFFO_TEST_CARD.number, { delay: 10 })
  await expect(cardNumber).toHaveValue(/^\d{4}\s\d{4}\s\d{4}\s\d{4}$/)

  const expiry = page.getByPlaceholder('MM/YY')
  await expiry.fill('')
  await expiry.pressSequentially(WAFFO_TEST_CARD.expiry.replace('/', ''), { delay: 10 })
  await expect(expiry).toHaveValue(/^\d{2}\/\d{2}$/)

  const cvc = page.getByPlaceholder('CVC')
  await cvc.fill('')
  await cvc.pressSequentially(WAFFO_TEST_CARD.cvc, { delay: 10 })
  await expect(cvc).toHaveValue(WAFFO_TEST_CARD.cvc)

  await page.getByPlaceholder('Jane Doe').fill(WAFFO_TEST_CARD.name)
  await page.getByPlaceholder('Zip Code').fill(WAFFO_TEST_CARD.zip)
  await page.getByPlaceholder('Zip Code').press('Tab')
}

/**
 * Waffo 沙箱收银台弹窗：已绑卡支付时只要求补 CVV，再点 Pay。测试模式不会真实扣款。
 * Pay 是表单里的 submit。页面脚本还没接管提交时，点击会变成原生 GET，把卡字段写进地址栏并刷新，CVV 被清空，扣款不会发生。
 * 所以先等收银台自己的卡配置请求回来，确认脚本已加载，再填 CVV、点 Pay。
 */
export async function completeWaffoCashierPopup(popup: Page) {
  const hydrated = popup.waitForResponse(
    (response) => response.url().includes('getCardClientConfigRemote') && response.ok(),
    { timeout: 30_000 },
  ).catch(() => null)
  await popup.waitForLoadState('domcontentloaded')
  await hydrated
  await popup.waitForLoadState('networkidle').catch(() => undefined)

  const pay = popup.getByRole('button', { name: 'Pay', exact: true })
  await expect(pay).toBeVisible({ timeout: 30_000 })

  const cvv = popup.locator('input[name="payMethodProperties.card.cvv"]')
  if (await cvv.isVisible().catch(() => false)) {
    await cvv.click()
    await cvv.fill('')
    await cvv.pressSequentially(WAFFO_TEST_CARD.cvc, { delay: 50 })
    await expect(cvv).toHaveValue(WAFFO_TEST_CARD.cvc)
  }

  await expect(pay).toBeEnabled({ timeout: 15_000 })

  const paymentCall = popup.waitForResponse(
    (response) => {
      const url = response.url()
      if (!url.includes('cashier-sandbox.waffo.com')) return false
      if (url.includes('/_app/immutable/')) return false
      return response.request().method() === 'POST'
    },
    { timeout: 30_000 },
  ).catch(() => null)

  await pay.click()
  await paymentCall

  if (popup.url().includes('payMethodProperties.card.cvv=')) {
    throw new Error('收银台 Pay 触发了原生 GET 刷新，页面脚本还没接管提交')
  }

  const success = popup.getByText('Payment Successful', { exact: true })
  await expect(success).toBeVisible({ timeout: 30_000 })
  const done = popup.getByRole('button', { name: 'Done', exact: true })
  if (await done.isVisible().catch(() => false)) {
    await done.click()
  }
}
