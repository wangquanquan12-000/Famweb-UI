import { test, expect } from '../../support/fixtures'
import { openConversationList } from '../support'
import {
  GROUP_AVATAR_STUB,
  mockCreateGroupApi,
  openCreateGroupFromList,
} from './create-group'

/**
 * 会话列表 · 创建群
 *
 * 入口：会话列表底部 Create My Group → 选分类 → 创建群表单。
 * 覆盖：创作者认证 gate、分类列表、群名/头像必填、敏感开关、
 * group/create 请求体、头像上传签名/审核，以及建群成功后自动打开邀请弹窗。
 */

const AVATAR_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

test.describe('会话列表 - 创建群', () => {
  test('未认证创作者点击 Create My Group 时不进入建群弹窗', async ({ page }) => {
    const api = await mockCreateGroupApi(page, { creatorVerifyState: -1 })
    await openConversationList(page)

    await openCreateGroupFromList(page)

    await expect.poll(() => api.creatorVerifyRequests).toBeGreaterThan(0)
    await expect(page.getByRole('heading', { name: 'Creator Verification' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Select Category' })).toHaveCount(0)
    expect(api.categoryRequests).toBe(0)
  })

  test('选择分类后进入表单，群名自动回填且清空时不能提交', async ({ page }) => {
    const api = await mockCreateGroupApi(page)
    await openConversationList(page, { avatar: GROUP_AVATAR_STUB })
    await openCreateGroupFromList(page)

    await expect(page.getByRole('heading', { name: 'Select Category' })).toBeVisible()
    await expect.poll(() => api.categoryRequests).toBeGreaterThan(0)
    await expect(page.getByText('Public', { exact: true })).toBeVisible()
    await expect(page.getByText('Fans', { exact: true })).toBeVisible()

    await page.getByText('Public', { exact: true }).click()

    await expect(page.getByRole('heading', { name: 'Create Group' })).toBeVisible()
    const nameInput = page.locator('input[type="text"]')
    await expect(nameInput).toHaveValue("E2E User's Public")
    const submit = page.getByRole('button', { name: 'Create Group', exact: true }).last()
    await expect(submit).toBeEnabled()

    await nameInput.fill('')
    await expect(submit).toBeDisabled()
    expect(api.createRequests).toHaveLength(0)
  })

  test('创建粉丝群：敏感开关随请求提交，成功后自动打开邀请弹窗', async ({ page }) => {
    const api = await mockCreateGroupApi(page)
    await openConversationList(page, { avatar: GROUP_AVATAR_STUB })
    await openCreateGroupFromList(page)

    await page.getByText('Fans', { exact: true }).click()

    await expect(page.getByRole('heading', { name: 'Create Group' })).toBeVisible()
    const sensitiveSwitch = page.locator('button[aria-pressed]')
    await expect(sensitiveSwitch).toHaveAttribute('aria-pressed', 'false')
    await sensitiveSwitch.click()
    await expect(sensitiveSwitch).toHaveAttribute('aria-pressed', 'true')

    await page.locator('input[type="text"]').fill('E2E Group')
    await page.getByRole('button', { name: 'Create Group', exact: true }).last().click()

    await expect.poll(() => api.createRequests.length).toBe(1)
    expect(api.createRequests[0]).toMatchObject({
      group_name: 'E2E Group',
      portrait: GROUP_AVATAR_STUB,
      announcement: '',
      group_request_approval: '1',
      notify_new_followers: '1',
      category: '2',
      is_sensitive: '1',
    })
    await expect(page.getByText('Group created successfully!')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Invite Friends' })).toBeVisible()
  })

  test('选择头像走 group_portrait 签名上传与内容审核，提交时带上资源地址', async ({ page }) => {
    const api = await mockCreateGroupApi(page)
    await openConversationList(page)
    await openCreateGroupFromList(page)
    await page.getByText('Public', { exact: true }).click()

    const submit = page.getByRole('button', { name: 'Create Group', exact: true }).last()
    await expect(submit).toBeDisabled()

    await page.locator('input[type="file"]').setInputFiles({
      name: 'group-avatar.png',
      mimeType: 'image/png',
      buffer: AVATAR_PNG,
    })

    await expect
      .poll(() => api.presignRequests.length)
      .toBeGreaterThan(0)
    expect(api.presignRequests[0]).toMatchObject({ sign_type: 'group_portrait' })
    await expect.poll(() => api.auditRequests.length).toBeGreaterThan(0)
    expect(api.auditRequests[0]).toMatchObject({ scene: '4' })

    const avatar = page.locator(`img[src="${GROUP_AVATAR_STUB}"]`)
    await expect(avatar).toBeVisible()
    await expect(submit).toBeEnabled()

    await page.locator('input[type="text"]').fill('Upload Group')
    await submit.click()
    await expect.poll(() => api.createRequests.length).toBe(1)
    expect(api.createRequests[0]).toMatchObject({
      group_name: 'Upload Group',
      portrait: GROUP_AVATAR_STUB,
      category: '1',
    })
  })
})
