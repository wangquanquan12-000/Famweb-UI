import { expect, type Page } from '@playwright/test'

export interface LiveSettingsRequest {
  url: string
  method: string
  body: Record<string, unknown>
}

export interface LiveSettingsState {
  requests: LiveSettingsRequest[]
  diamondsPublic?: number
}

function parseBody(raw: string): Record<string, unknown> {
  const text = raw || ''
  if (text.trim().startsWith('{')) return JSON.parse(text)
  return Object.fromEntries(new URLSearchParams(text))
}

export async function mockLiveSettingsApi(page: Page, state: LiveSettingsState) {
  await page.route('**/api/fapi/v1/dm/live/detail/refresh/v2/**', async (route) => {
    const original = await route.fetch()
    const json = await original.json()
    const detail = json.data && typeof json.data === 'object' ? json.data : { ...json }
    if (state.diamondsPublic !== undefined) {
      detail.live_diamonds_public = state.diamondsPublic
    }
    detail.poll_data = null
    detail.live_goal_data = null
    json.data = detail
    await route.fulfill({ response: original, body: JSON.stringify(json) })
  })

  await page.route('**/api/fapi/v1/dm/live/settings/update/**', async (route) => {
    const body = parseBody(route.request().postData() || '')
    state.requests.push({ url: route.request().url(), method: route.request().method(), body })
    if ('live_diamonds_public' in body) {
      state.diamondsPublic = Number(body.live_diamonds_public)
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ result: 'ok', data: {} }),
    })
  })

  // Poll / Goal 走真实 API，这里只记录请求用于 payload 断言。
  page.on('request', (request) => {
    const url = request.url()
    const isPollApi =
      url.includes('/v1/dm/live/poll/create/') || url.includes('/v1/dm/conversation/poll/delete/')
    const isGoalApi =
      url.includes('/v1/dm/live/goal/create/') ||
      url.includes('/v1/dm/conversation/goal/create/') ||
      url.includes('/v1/dm/conversation/goal/update/') ||
      url.includes('/v1/dm/conversation/goal/delete/')
    if (!isPollApi && !isGoalApi) return
    state.requests.push({
      url,
      method: request.method(),
      body: parseBody(request.postData() || ''),
    })
  })
}

export function findSettingsRequest(state: LiveSettingsState, key: string) {
  return state.requests.find((request) => key in request.body)
}

export async function expectSettingsRequest(
  state: LiveSettingsState,
  key: string,
  check: (value: unknown, request: LiveSettingsRequest) => void,
) {
  const request = findSettingsRequest(state, key)
  expect(request, `应捕获包含 ${key} 的 settings/update 请求`).toBeTruthy()
  check(request!.body[key], request!)
}

export function liveDialog(page: Page, name: string) {
  return page.locator(`[data-e2e-dialog="${name}"]`).filter({ visible: true }).first()
}

export async function setWatermark(page: Page) {
  const entry = page.locator('[data-e2e="preview-setting-watermark"]').filter({ visible: true }).first()
  await expect(entry).toBeVisible({ timeout: 15_000 })
  await entry.click()

  const dialog = liveDialog(page, 'watermark-settings')
  await expect(dialog).toBeVisible({ timeout: 10_000 })
  const toggle = dialog.locator('[data-e2e-input="watermark-switch"]')
  if ((await toggle.getAttribute('aria-checked')) !== 'true') {
    await toggle.click()
  }
  await expect(toggle).toHaveAttribute('aria-checked', 'true')

  await dialog.locator('[data-e2e="watermark-position"][data-e2e-value="center"]').click()
  await dialog.locator('[data-e2e-button="watermark-save"]').click()
  await expect(dialog).toBeHidden({ timeout: 10_000 })
  await expect(entry, '保存后水印入口应变为开启态').toHaveAttribute('data-e2e-state', 'on')

  await entry.click()
  await expect(dialog.locator('[data-e2e-input="watermark-switch"]')).toHaveAttribute('aria-checked', 'true')
  await expect(
    dialog.locator('[data-e2e="watermark-position"][data-e2e-value="center"]'),
  ).toHaveAttribute('data-e2e-state', 'on')
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(dialog).toBeHidden({ timeout: 10_000 })
}

export async function toggleDiamonds(page: Page, state: LiveSettingsState) {
  const toggle = page.locator('[data-e2e="host-diamonds-toggle"]').filter({ visible: true }).first()
  await expect(toggle).toBeVisible({ timeout: 15_000 })
  const before = await toggle.getAttribute('data-e2e-state')
  const expected = before === 'on' ? 'off' : 'on'
  const confirmText = expected === 'on' ? 'Turn On' : 'Turn Off'

  await toggle.click()
  const confirm = page.locator('[data-confirm-dialog-root="true"]').filter({ visible: true }).first()
  await expect(confirm).toContainText(expected === 'on' ? 'Show Your Diamond Balance?' : 'Hide Your Diamond Balance?')
  await confirm.getByRole('button', { name: confirmText, exact: true }).click()

  await expectSettingsRequest(state, 'live_diamonds_public', (value) => {
    expect(value).toBe(expected === 'on' ? '1' : '0')
  })
}

async function openMoreItem(page: Page, e2eName: string) {
  const moreMenu = page.getByTitle('More', { exact: true }).filter({ visible: true }).first()
  await moreMenu.click()
  const item = page.locator(`[data-e2e="${e2eName}"]`).filter({ visible: true }).first()
  await expect(item).toBeVisible({ timeout: 10_000 })
  await item.click()
}

export async function createLivePoll(page: Page, state: LiveSettingsState, question: string) {
  await openMoreItem(page, 'live-more-poll')

  const dialog = liveDialog(page, 'create-poll')
  await expect(dialog).toBeVisible({ timeout: 10_000 })
  await dialog.locator('[data-e2e-input="poll-question"]').fill(question)
  await dialog.locator('[data-e2e-input="poll-option-0"]').fill('Yes')
  await dialog.locator('[data-e2e-input="poll-option-1"]').fill('No')
  await dialog.locator('[data-e2e-button="poll-duration-300"]').click()
  await dialog.locator('[data-e2e-button="poll-start"]').click()
  await expect(dialog).toBeHidden({ timeout: 10_000 })

  const banner = page.locator('[data-e2e="live-poll-banner"]').filter({ visible: true }).first()
  await expect(banner, '创建后直播页应显示投票 banner').toContainText(question, { timeout: 15_000 })

  const request = state.requests.find((item) => item.url.includes('/v1/dm/live/poll/create/'))
  expect(request, '应捕获 poll/create 请求').toBeTruthy()
  expect(request!.body.question).toBe(question)
  expect(String(request!.body.valid_time)).toBe('300')
  const options = typeof request!.body.options === 'string' ? JSON.parse(request!.body.options) : request!.body.options
  expect(options).toEqual(['Yes', 'No'])
}

export async function deleteLivePoll(page: Page, state: LiveSettingsState) {
  const banner = page.locator('[data-e2e="live-poll-banner"]').filter({ visible: true }).first()
  await expect(banner).toBeVisible({ timeout: 15_000 })
  await banner.click()

  const detail = liveDialog(page, 'poll-detail')
  await expect(detail).toBeVisible({ timeout: 15_000 })
  await page.waitForTimeout(500)
  await detail.locator('[data-e2e-button="poll-delete"]').click()

  const confirm = page.locator('[data-confirm-dialog-root="true"]').filter({ visible: true }).first()
  await expect(confirm).toContainText(/Remove this Poll/)
  await page.waitForTimeout(500)
  await confirm.getByText('Remove', { exact: true }).click({ force: true })

  await expect
    .poll(
      () => state.requests.some((item) => item.url.includes('/v1/dm/conversation/poll/delete/')),
      { timeout: 10_000 },
    )
    .toBe(true)
  await expect(banner, '删除后投票 banner 应消失').toHaveCount(0, { timeout: 15_000 })
}

export async function createLiveGoal(page: Page, state: LiveSettingsState, description: string) {
  await openMoreItem(page, 'live-more-goal')

  const dialog = liveDialog(page, 'create-goal')
  await expect(dialog, '首次打开应是 Create Live Goal').toContainText('Create Live Goal')
  await dialog.locator('[data-e2e-input="goal-description"]').fill(description)
  await dialog.locator('[data-e2e-input="goal-target-coin"]').fill('1500')
  await dialog.locator('[data-e2e-input="goal-target-coin"]').press('Tab')
  await dialog.locator('[data-e2e-button="goal-submit"]').click()
  await expect(dialog).toBeHidden({ timeout: 10_000 })

  const createRequest = state.requests.find(
    (item) => item.url.includes('/v1/dm/live/goal/create/') || item.url.includes('/v1/dm/conversation/goal/create/'),
  )
  expect(createRequest, '应捕获 goal/create 请求').toBeTruthy()
  expect(createRequest!.body.description).toBe(description)
  expect(String(createRequest!.body.target_coin).replace(/,/g, '')).toBe('1500')

  const banner = page.locator('[data-e2e="live-goal-banner"]').filter({ visible: true }).first()
  await expect(banner, '创建后主播端应显示目标 banner').toContainText(description, { timeout: 15_000 })
}

export async function editLiveGoal(page: Page, state: LiveSettingsState, description: string) {
  const banner = page.locator('[data-e2e="live-goal-banner"]').filter({ visible: true }).first()
  await expect(banner).toBeVisible({ timeout: 15_000 })
  await banner.click()

  const dialog = liveDialog(page, 'create-goal')
  await expect(dialog, '再次打开应是 Edit Live Goal').toContainText('Edit Live Goal')
  await dialog.locator('[data-e2e-input="goal-description"]').fill(description)
  await dialog.locator('[data-e2e-button="goal-submit"]').click()
  await expect(dialog).toBeHidden({ timeout: 10_000 })

  await expect
    .poll(
      () => state.requests.some((item) => item.url.includes('/v1/dm/conversation/goal/update/')),
      { timeout: 10_000 },
    )
    .toBe(true)
  await expect(banner, '编辑后主播端 banner 应更新').toContainText(description, { timeout: 15_000 })
}

export async function deleteLiveGoal(page: Page, state: LiveSettingsState) {
  const banner = page.locator('[data-e2e="live-goal-banner"]').filter({ visible: true }).first()
  await expect(banner).toBeVisible({ timeout: 15_000 })
  await banner.click()

  const dialog = liveDialog(page, 'create-goal')
  await expect(dialog).toContainText('Edit Live Goal')
  await dialog.locator('[data-e2e-button="goal-delete"]').click()
  const confirm = page.locator('[data-confirm-dialog-root="true"]').filter({ visible: true }).first()
  await expect(confirm).toContainText('Remove this Goal?')
  await page.waitForTimeout(500)
  await confirm.getByText('Remove', { exact: true }).click({ force: true })
  await expect
    .poll(
      () => state.requests.some((item) => item.url.includes('/v1/dm/conversation/goal/delete/')),
      { timeout: 10_000 },
    )
    .toBe(true)
  await expect(banner, '删除后主播端目标 banner 应消失').toHaveCount(0, { timeout: 15_000 })
}

export async function updateLiveTitle(page: Page, state: LiveSettingsState, title: string) {
  const moreTitle = page.locator('[data-e2e="live-more-title"]').filter({ visible: true }).first()
  const moreMenu = page.getByTitle('More', { exact: true }).filter({ visible: true }).first()
  await moreMenu.click()
  await expect(moreTitle).toBeVisible({ timeout: 10_000 })
  await moreTitle.click()

  const dialog = liveDialog(page, 'set-title')
  await expect(dialog).toBeVisible({ timeout: 10_000 })
  await dialog.locator('[data-e2e-input="live-title"]').fill(title)
  await dialog.locator('[data-e2e-button="set-title-confirm"]').click()
  await expect(dialog).toBeHidden({ timeout: 10_000 })

  await expectSettingsRequest(state, 'title', (value) => {
    expect(value).toBe(title)
  })

  await moreMenu.click()
  await expect(moreTitle).toBeVisible({ timeout: 10_000 })
  await moreTitle.click()
  await expect(dialog.locator('[data-e2e-input="live-title"]')).toHaveValue(title)
  await dialog.locator('button').first().click()
  await expect(dialog).toBeHidden({ timeout: 10_000 })
}
