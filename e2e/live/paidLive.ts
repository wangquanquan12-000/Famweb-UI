import { expect, type Locator, type Page } from '@playwright/test'
import { GROUP_ID, dismissBlockingPrompts, hideDevOverlays } from './live'

export const PAID_PREVIEW_SECONDS = 10

export type PaidAudienceState = 'preview' | 'gift' | 'preview-ended' | 'free-join' | 'live' | 'none'

export interface PaidLiveGiftOption {
  coin: number
  name: string
}

function paidLiveDialog(page: Page): Locator {
  return page
    .locator('div.fixed.inset-0')
    .filter({ has: page.getByRole('heading', { name: 'Paid Live', exact: true }) })
    .first()
}

function freeAccessDialog(page: Page): Locator {
  return page
    .locator('div.fixed.inset-0')
    .filter({ has: page.getByRole('heading', { name: 'Level Access · Preview', exact: true }) })
    .first()
}

function accessButton(dialog: Locator): Locator {
  return dialog.getByRole('button').filter({ hasText: /Level Access|Preview/ }).first()
}

/** 弹窗里还有移动端 Close 按钮，滑块和 X 都从 Paid Live 标题所在的 header 里取。 */
function paidLiveHeader(dialog: Locator): Locator {
  return dialog.getByRole('heading', { name: 'Paid Live', exact: true }).locator('xpath=..')
}

function paidLiveToggle(dialog: Locator): Locator {
  return paidLiveHeader(dialog).locator('button').first()
}

export interface PaidLivePreviewOptions {
  previewSeconds?: number
  giftCoin?: number
  giftName?: string
}

async function paidGiftButtons(dialog: Locator): Promise<Locator> {
  return dialog.locator('.grid.grid-cols-4 button')
}

async function readPaidGiftOptions(dialog: Locator): Promise<Array<PaidLiveGiftOption & { button: Locator }>> {
  const buttons = await paidGiftButtons(dialog)
  const count = await buttons.count()
  const options: Array<PaidLiveGiftOption & { button: Locator }> = []
  for (let i = 0; i < count; i++) {
    const button = buttons.nth(i)
    const text = (await button.innerText()).trim()
    const match = text.match(/(\d[\d,]*)/)
    if (!match) continue
    const name = (await button.locator('img').first().getAttribute('alt').catch(() => null)) || ''
    options.push({ coin: Number(match[1].replace(/,/g, '')), name, button })
  }
  return options
}

/** 在预览页打开一次 Paid Live 弹窗读取门票礼物，关闭时不保存任何改动。 */
export async function readPaidLiveGiftOptions(page: Page): Promise<PaidLiveGiftOption[]> {
  await hideDevOverlays(page)
  const entry = page.getByRole('button', { name: /Paid Live/ }).filter({ visible: true }).first()
  await expect(entry, '预览页应有 Paid Live 入口').toBeVisible({ timeout: 20_000 })
  await entry.click()

  const dialog = paidLiveDialog(page)
  await expect(dialog).toBeVisible({ timeout: 15_000 })
  if (!(await dialog.getByRole('button', { name: 'Done', exact: true }).isVisible().catch(() => false))) {
    await paidLiveToggle(dialog).click()
  }
  await expect(
    dialog.getByText('You can set a gift as ticket for viewers to unlock your Live.', { exact: true }),
  ).toBeVisible({ timeout: 20_000 })

  const options = await readPaidGiftOptions(dialog)
  await closePaidLiveDialog(dialog)
  return options.map(({ coin, name }) => ({ coin, name }))
}

/** 开播预览页：开启 Paid Live，选一张礼物门票，并把 Preview 设为 N 秒。 */
export async function configurePaidLiveInPreview(page: Page, options: PaidLivePreviewOptions = {}) {
  const previewSeconds = options.previewSeconds ?? PAID_PREVIEW_SECONDS
  await hideDevOverlays(page)
  const entry = page.getByRole('button', { name: /Paid Live/ }).filter({ visible: true }).first()
  await expect(entry, '预览页应有 Paid Live 入口').toBeVisible({ timeout: 20_000 })
  await entry.click()

  const dialog = paidLiveDialog(page)
  await expect(dialog).toBeVisible({ timeout: 15_000 })

  const done = dialog.getByRole('button', { name: 'Done', exact: true })
  if (!(await done.isVisible().catch(() => false))) {
    // 关闭态只有规则，没有 Done；打开 header 里的滑块。
    await paidLiveToggle(dialog).click()
  }

  await expect(
    dialog.getByText('You can set a gift as ticket for viewers to unlock your Live.', { exact: true }),
  ).toBeVisible({ timeout: 20_000 })
  await expect(done).toBeVisible({ timeout: 20_000 })
  if (await dialog.getByText('No gifts available', { exact: true }).isVisible().catch(() => false)) {
    throw new Error('礼物列表为空，无法设置 Paid Live 门票')
  }

  if (options.giftCoin !== undefined || options.giftName !== undefined) {
    const gifts = await readPaidGiftOptions(dialog)
    const gift = gifts.find(
      (item) =>
        (options.giftCoin === undefined || item.coin === options.giftCoin) &&
        (options.giftName === undefined || item.name === options.giftName),
    )
    if (!gift) {
      throw new Error(`门票礼物列表里找不到 coin=${options.giftCoin ?? '-'} name=${options.giftName ?? '-'}`)
    }
    await gift.button.click()
    await expect(gift.button, '选中的门票礼物应有 border-primary').toHaveClass(/border-primary/)
  }

  const freeAccess = accessButton(dialog)
  await expect(freeAccess).toBeVisible({ timeout: 10_000 })
  await freeAccess.click()

  const accessDialog = freeAccessDialog(page)
  await expect(accessDialog).toBeVisible({ timeout: 15_000 })
  const sections = accessDialog.locator('section')
  await expect(sections).toHaveCount(2)

  // 不设置等级免费进入，普通成员必须付费；等级 chip 是 API 返回的，可能没有 Not Set。
  const notSet = sections.nth(0).getByRole('button', { name: 'Not Set', exact: true })
  if ((await notSet.count()) > 0) await notSet.click()
  await sections.nth(1).getByRole('button', { name: `${previewSeconds}s`, exact: true }).click()
  await accessDialog.getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect(accessDialog).toBeHidden({ timeout: 10_000 })

  await expect(freeAccess, 'Paid Live 弹窗应回显 Preview 设置').toContainText(`${previewSeconds}s Preview`)
  await done.click()
  await expect(dialog).toBeHidden({ timeout: 10_000 })
}

/** 预览页关闭 Paid Live，避免后续直播被付费门禁挡住。 */
export async function disablePaidLiveInPreview(page: Page) {
  await hideDevOverlays(page)
  const entry = page.getByRole('button', { name: /Paid Live/ }).filter({ visible: true }).first()
  if (!(await entry.isVisible().catch(() => false))) return

  await entry.click()
  const dialog = paidLiveDialog(page)
  await expect(dialog).toBeVisible({ timeout: 15_000 })
  const done = dialog.getByRole('button', { name: 'Done', exact: true })
  if (await done.isVisible().catch(() => false)) {
    // 预览页 toggle 关闭会直接 onConfirm('', 0, 0) 清掉门票。
    await paidLiveToggle(dialog).click()
    await expect(done).toBeHidden({ timeout: 10_000 })
  }
  await closePaidLiveDialog(dialog)
}

/** 直播中从顶栏 Paid Live 图标打开同一个配置弹窗。 */
export async function openPaidLiveDialogDuringLive(page: Page): Promise<Locator> {
  await hideDevOverlays(page)
  const icon = page.getByRole('button', { name: /Paid Live/ }).filter({ visible: true }).first()
  await expect(icon, '主播顶栏应有 Paid Live 入口').toBeVisible({ timeout: 15_000 })
  await icon.click()

  const dialog = paidLiveDialog(page)
  await expect(dialog).toBeVisible({ timeout: 15_000 })
  await expect(dialog.getByRole('button', { name: 'Done', exact: true })).toBeVisible({ timeout: 20_000 })
  return dialog
}

export async function expectPaidLivePreviewLabel(dialog: Locator, previewSeconds = PAID_PREVIEW_SECONDS) {
  await expect(accessButton(dialog)).toContainText(`${previewSeconds}s Preview`)
}

/** 用 header 里的 X 关闭弹窗，不点 Done，避免重复调用 turn_on。 */
export async function closePaidLiveDialog(dialog: Locator) {
  await paidLiveHeader(dialog).locator('button').nth(1).click()
  await expect(dialog).toBeHidden({ timeout: 10_000 })
}

/** 直播中关闭 Paid Live：toggle → Turn off Paid Live? → Confirm。 */
export async function turnOffPaidLiveDuringLive(page: Page) {
  const dialog = await openPaidLiveDialogDuringLive(page)
  await paidLiveToggle(dialog).click()

  // 确认框标题可能被服务端文案覆盖，不按标题匹配，取当前可见的确认框。
  const confirm = page.locator('[data-confirm-dialog-root="true"]').filter({ visible: true }).first()
  await expect(confirm, '关闭 Paid Live 应弹确认框').toBeVisible({ timeout: 10_000 })
  await confirm.getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect(dialog).toBeHidden({ timeout: 15_000 })
  await expect(confirm).toBeHidden({ timeout: 10_000 })
}

async function raceAudienceState(page: Page, timeout: number): Promise<PaidAudienceState> {
  const states: Array<[Locator, PaidAudienceState]> = [
    [page.getByText('Free preview', { exact: true }).first(), 'preview'],
    [page.getByText('Send a gift to unlock the Live.', { exact: true }).first(), 'gift'],
    [page.getByText('Free Preview Ended', { exact: true }).first(), 'preview-ended'],
    [page.getByText('Congrats!', { exact: true }).first(), 'free-join'],
    [page.getByTitle('Like', { exact: true }).filter({ visible: true }).first(), 'live'],
  ]
  return Promise.race(
    states.map(([locator, state]) =>
      locator.waitFor({ state: 'visible', timeout }).then(() => state).catch(() => 'none' as const),
    ),
  )
}

/** 观众进入直播间；不点 Unlock，只读门禁状态。 */
export async function enterPaidLiveAsAudience(page: Page): Promise<PaidAudienceState> {
  await page.goto(`/conversation/${GROUP_ID}`, { waitUntil: 'domcontentloaded' })
  await dismissBlockingPrompts(page)
  await hideDevOverlays(page)

  const banner = page.locator('[data-conversation-live-id]').filter({ visible: true }).first()
  let state = await Promise.race([
    raceAudienceState(page, 8_000),
    banner.waitFor({ state: 'visible', timeout: 15_000 }).then(() => 'banner' as const).catch(() => 'none' as const),
  ])

  if (state === 'banner') {
    await banner.click()
    state = await raceAudienceState(page, 20_000)
  }
  return state
}

export async function expectUnlockOffer(page: Page) {
  const unlock = page.getByRole('button', { name: /Unlock Live/ }).filter({ visible: true }).first()
  await expect(unlock, '付费门禁应提供 Unlock Live 按钮').toBeVisible({ timeout: 15_000 })
  // Preview 拦截页把金币数放在按钮里，付费拦截页放在按钮外，统一在页面级断言。
  await expect(page.getByText(/^\d+\s*Coins$/).first(), '门禁页应显示门票金币数').toBeVisible({
    timeout: 15_000,
  })
}

export async function expectPreviewExpired(page: Page) {
  const giftGate = page.getByText('Send a gift to unlock the Live.', { exact: true }).first()
  const ended = page.getByText('Free Preview Ended', { exact: true }).first()
  await expect(giftGate.or(ended).first(), 'Preview 结束后应进入付费门禁').toBeVisible({ timeout: 25_000 })
}

export async function expectAudienceEnteredLive(page: Page) {
  const like = page.getByTitle('Like', { exact: true }).filter({ visible: true }).first()
  await expect(like, '取消付费后观众应能进入直播间').toBeVisible({ timeout: 30_000 })
}

export function rechargeDialog(page: Page): Locator {
  return page.locator('[data-recharge-dialog="true"]')
}

/** 点击门禁上的 Unlock Live，等 send_ticket 返回，但不假设成功。 */
export async function clickUnlockLive(page: Page) {
  await hideDevOverlays(page)
  const unlock = page.getByRole('button', { name: /Unlock Live/ }).filter({ visible: true }).first()
  await expect(unlock, '门禁页应有 Unlock Live 按钮').toBeVisible({ timeout: 15_000 })

  const ticketCall = page
    .waitForResponse((response) => response.url().includes('/v1/dm/live/send_ticket/'), { timeout: 30_000 })
    .catch(() => null)
  await unlock.click()
  await ticketCall
}

export async function expectRechargeDialog(page: Page) {
  const dialog = rechargeDialog(page)
  await expect(dialog, '余额不足应弹出充值弹窗').toBeVisible({ timeout: 15_000 })
  return dialog
}

export async function expectTicketStillLocked(page: Page) {
  await expect(
    page.getByRole('button', { name: /Unlock Live/ }).filter({ visible: true }).first(),
    '解锁失败后应仍停在付费门禁',
  ).toBeVisible({ timeout: 15_000 })
  await expect(page.getByTitle('Like', { exact: true }).filter({ visible: true }).first()).toHaveCount(0)
}

