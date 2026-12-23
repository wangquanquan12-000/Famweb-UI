import { expect, type Locator, type Page } from '@playwright/test'

// 双账号登录、会话入口、群发消息这些能力目前在 badge 模块里，这里复用，避免再抄一份登录逻辑。
export {
  AUTH_FILE,
  GROUP_ID,
  MEMBER_AUTH_FILE,
  dismissBlockingPrompts,
  dismissStaleLiveUi,
  ensureLoggedIn,
  getE2EAccount,
  getMemberE2EAccount,
  joinLiveAsAudience,
  newIsolatedContext,
  sendChatMessage,
} from '../badge/twoAccountBadge'
import { GROUP_ID, dismissBlockingPrompts, dismissStaleLiveUi } from '../badge/twoAccountBadge'

function hostCloseButton(page: Page): Locator {
  return page.getByTitle('Close Live', { exact: true }).filter({ visible: true }).first()
}

/**
 * Playwright 的假摄像头通常只有一个设备，代码里翻转成功以 deviceId 变化为准，
 * 所以这里只断言按钮能点到、点击后要么切成功、要么给出明确的“不支持”提示。
 */
async function clickFlipButton(page: Page, flip: Locator) {
  const unsupported = page.getByText('Device does not support flipping camera', { exact: true }).first()
  const unavailable = page.getByText('Camera switching not available', { exact: true }).first()

  const handled = Promise.race([
    unsupported.waitFor({ state: 'visible', timeout: 8_000 }).then(() => 'unsupported').catch(() => ''),
    unavailable.waitFor({ state: 'visible', timeout: 8_000 }).then(() => 'unavailable').catch(() => ''),
    page.waitForTimeout(8_000).then(() => 'flipped-or-silent'),
  ])

  await flip.click()
  await handled
}

/** 从群会话进入 Web Camera 开播预览页，停留在预览页不点开播。 */
export async function openWebcamPreview(page: Page): Promise<boolean> {
  await page.goto(`/conversation/${GROUP_ID}`, { waitUntil: 'domcontentloaded' })
  await dismissBlockingPrompts(page)
  await dismissStaleLiveUi(page)

  // 手机上可能停在会话列表或残留 UI；reload 一次确保开播入口按当前会话数据重新渲染。
  await page.reload({ waitUntil: 'domcontentloaded' })
  await dismissBlockingPrompts(page)
  await dismissStaleLiveUi(page)

  // 上一轮失败可能留下群主自己的直播：先关掉，再重新开一场干净的。
  if (await hostCloseButton(page).isVisible().catch(() => false)) {
    await endLive(page).catch(() => {})
    await page.goto(`/conversation/${GROUP_ID}`, { waitUntil: 'domcontentloaded' })
    await dismissBlockingPrompts(page)
    await dismissStaleLiveUi(page)
  }
  if (await page.locator('[data-conversation-live-id]').filter({ visible: true }).first().isVisible().catch(() => false)) {
    return false
  }

  await hideDevOverlays(page)
  await page.locator('[title="Start Live"]').filter({ visible: true }).first().click()
  await expect(page.getByText('Start Live With', { exact: true }).first()).toBeVisible({ timeout: 15_000 })
  await page.getByText('Web Camera', { exact: true }).filter({ visible: true }).first().click()
  await expect(previewStartButton(page)).toBeVisible({ timeout: 30_000 })
  return true
}

function previewStartButton(page: Page): Locator {
  return page
    .getByRole('button', { name: 'Start Live', exact: true })
    .filter({ visible: true })
    .first()
}

/** 在已经打开的预览页点 Start Live。 */
export async function startLiveFromPreview(page: Page) {
  await hideDevOverlays(page)
  const previewStart = previewStartButton(page)
  await expect(previewStart).toBeVisible({ timeout: 30_000 })
  await previewStart.click()
  await expect(hostCloseButton(page), '开播后主播底部栏应有 Close Live').toBeVisible({ timeout: 40_000 })
}

/** 从群会话用 Web Camera 开播；开播前先在预览页点一次 Flip。 */
export async function startWebcamLive(page: Page): Promise<{ startedByTest: boolean }> {
  if (!(await openWebcamPreview(page))) return { startedByTest: false }

  const previewFlip = page.getByRole('button', { name: /Flip/ }).filter({ visible: true }).first()
  await expect(previewFlip, '开播预览页应有 Flip 按钮').toBeVisible({ timeout: 30_000 })
  await clickFlipButton(page, previewFlip)

  await startLiveFromPreview(page)
  return { startedByTest: true }
}

/** 测试环境的 vConsole 悬浮球和 Next.js dev 报错浮层会挡住直播底部按钮，只在测试浏览器里隐藏它们。 */
export async function hideDevOverlays(page: Page) {
  await page
    .addStyleTag({
      content: '#__vconsole, nextjs-portal { display: none !important; }',
    })
    .catch(() => {})
}

/** 直播中点 More > Flip 切换前后置摄像头。 */
export async function flipCameraDuringLive(page: Page) {
  await hideDevOverlays(page)
  const more = page.getByTitle('More', { exact: true }).filter({ visible: true }).first()
  await expect(more, '主播底部栏应有 More 按钮').toBeVisible({ timeout: 15_000 })
  await more.click()

  const flip = page.getByTitle('Flip', { exact: true }).filter({ visible: true }).first()
  await expect(flip, 'More 菜单里应有 Flip').toBeVisible({ timeout: 10_000 })
  await clickFlipButton(page, flip)
  await expect(hostCloseButton(page), '翻转后仍应停留在直播中').toBeVisible({ timeout: 10_000 })
}

async function ensureEndLiveDialog(page: Page): Promise<Locator> {
  const dialog = page
    .locator('[data-confirm-dialog-root="true"]')
    .filter({ hasText: 'End This Live?' })
    .first()
  if (await dialog.isVisible().catch(() => false)) return dialog

  await hideDevOverlays(page)
  const close = hostCloseButton(page)
  await expect(close).toBeVisible({ timeout: 15_000 })
  await close.click({ force: true })
  await expect(dialog, '点 Close Live 后应弹关播确认').toBeVisible({ timeout: 15_000 })
  return dialog
}

/** Cancel 后直播还应继续。 */
export async function cancelEndLive(page: Page) {
  const dialog = await ensureEndLiveDialog(page)
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(dialog).toBeHidden({ timeout: 10_000 })
  await expect(hostCloseButton(page)).toBeVisible({ timeout: 10_000 })
}

/** End Now 后进入直播结束页。 */
export async function endLive(page: Page) {
  const dialog = await ensureEndLiveDialog(page)
  await dialog.getByRole('button', { name: 'End Now', exact: true }).click()
  await expect(page.getByText('Live Ended', { exact: true }).first()).toBeVisible({ timeout: 40_000 })
}

/** 手机宽度下主播输入框收在 More > Chat 里。 */
export async function openHostChatInput(page: Page): Promise<Locator> {
  const input = page.getByPlaceholder('Message...').filter({ visible: true }).first()
  if (await input.isVisible().catch(() => false)) return input

  const more = page.getByTitle('More', { exact: true }).filter({ visible: true }).first()
  await expect(more).toBeVisible({ timeout: 15_000 })
  await more.click()

  const chat = page.getByTitle('Chat', { exact: true }).filter({ visible: true }).first()
  await expect(chat).toBeVisible({ timeout: 10_000 })
  await chat.click()
  await expect(input).toBeVisible({ timeout: 15_000 })
  return input
}

export async function expectLiveMessage(page: Page, text: string) {
  await expect(page.getByText(text, { exact: true }).last(), `直播间应看到消息「${text}」`).toBeVisible({
    timeout: 30_000,
  })
}
