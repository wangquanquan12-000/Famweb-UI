import { expect, test } from '../support/fixtures'
import { AUTH_FILE } from '../support/env'
import { hideDevOverlays } from '../live/live'
import {
  deviceCard,
  extensionsButton,
  finishQrFlow,
  installFakeLovenseSdk,
  mockInitFlag,
  mockLovenseApis,
  openLiveCreatePreview,
  type LovenseMockState,
} from './lovense'

/**
 * Lovense P0 e2e：假 LovenseBasicSdk + mock 后端接口，真实走 /live/create 页面和四个弹窗。
 * 不连 Lovense App、不连真设备、不验证震动；只覆盖入口、QR、设备选择、套餐、设备/模式管理与 payload。
 */

test.use({
  storageState: AUTH_FILE,
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  },
  permissions: ['camera', 'microphone'],
})

test.describe('Lovense：扩展入口与配置闭环', () => {
  test.describe.configure({ mode: 'serial', timeout: 180_000 })

  let state: LovenseMockState

  test.beforeEach(async ({ page }) => {
    state = { requests: [], failDeviceUpdate: false }
    await installFakeLovenseSdk(page)
    await mockLovenseApis(page, state)
  })

  test.afterEach(async ({ page }) => {
    state.failDeviceUpdate = false
    await page.unrouteAll().catch(() => {})
  })

  test('Extensions 入口按 live_extension_function_enable 显隐', async ({ page }) => {
    await mockInitFlag(page, false)
    await openLiveCreatePreview(page)
    await hideDevOverlays(page)
    await expect(extensionsButton(page), '功能关闭时不应显示 Extensions').toHaveCount(0)

    await mockInitFlag(page, true)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('button', { name: 'Start Live', exact: true }).first()).toBeVisible({
      timeout: 30_000,
    })
    await hideDevOverlays(page)
    await expect(extensionsButton(page), '功能开启后应显示 Extensions').toBeVisible()
  })

  test('QR → 选择设备 → 选择套餐 → 管理弹窗的配置闭环', async ({ page }) => {
    await mockInitFlag(page, true)
    await openLiveCreatePreview(page)
    await hideDevOverlays(page)

    await finishQrFlow(page)

    await expect(page.getByRole('button', { name: 'Manage', exact: true })).toHaveCount(2)
    await expect(page.getByRole('button', { name: 'Done', exact: true })).toBeVisible()

    const updates = state.requests.filter((request) => request.url.includes('/live/extension/update/'))
    expect(updates.length, '应分别提交设备和套餐').toBeGreaterThanOrEqual(2)

    const deviceUpdate = updates.find((request) => (request.body as any)?.device_list)
    expect(deviceUpdate, '应提交 device_list').toBeTruthy()
    const devices = JSON.parse((deviceUpdate!.body as any).device_list)
    expect(devices[0]).toMatchObject({ identifier: 'lush3-1', toyType: 'lush3', isDisable: false })

    const packageUpdate = updates.find((request) => (request.body as any)?.package_id)
    expect(packageUpdate?.body).toMatchObject({ package_id: 'starter' })
  })

  test('设备管理开关保存 payload，失败时回滚并提示', async ({ page }) => {
    await mockInitFlag(page, true)
    await openLiveCreatePreview(page)
    await hideDevOverlays(page)
    await finishQrFlow(page)

    const toggle = deviceCard(page).locator('input[type="checkbox"]').first()
    const toggleLabel = toggle.locator('xpath=..')
    await expect(toggle).toBeChecked()

    await toggleLabel.click()
    await expect
      .poll(() => state.requests.filter((request) => (request.body as any)?.device_list).length)
      .toBeGreaterThan(0)
    await expect(toggle).not.toBeChecked()

    const deviceUpdate = state.requests.filter((request) => (request.body as any)?.device_list).at(-1)!
    const devices = JSON.parse((deviceUpdate.body as any).device_list)
    expect(devices[0]).toMatchObject({ identifier: 'lush3-1', isDisable: true })

    state.failDeviceUpdate = true
    try {
      await toggleLabel.click()
      await expect(page.getByText('Failed to update device status', { exact: true })).toBeVisible({
        timeout: 15_000,
      })
      await expect(toggle, '接口失败后设备开关应回滚').not.toBeChecked()
    } finally {
      state.failDeviceUpdate = false
    }
  })
})
