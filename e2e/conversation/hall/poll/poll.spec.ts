import { test, expect } from '../../../support/fixtures'
import { HALL_OWNER_GROUP_ID, openMoreMenu, openOwnerHallPage } from '../support'
import {
  mockHallMemberPollApi,
  mockHallPollApi,
  openPollDetailAsMember,
  openPollDialog,
} from './support'

/**
 * 会话大厅 · Poll（群主功能）
 * - More 菜单点击 Poll 打开创建弹窗；问题/选项/时长未填时 Create 禁用
 * - 选项可增删（至少 2 个，最多 5 个）
 * - 创建投票：选项 JSON 序列化、valid_time 字符串，请求体字段正确
 * - 投票横幅可查看详情并投票；已有投票时 More 再点 Poll 提示上限
 */
test.describe('会话大厅 - Poll', () => {
  test('创建投票弹窗：问题/选项/时长未填时 Create 禁用', async ({ page }) => {
    await mockHallPollApi(page)
    await openPollDialog(page)

    const submit = page.getByRole('button', { name: 'Create', exact: true })
    await expect(submit).toBeDisabled()
    await page.getByPlaceholder('Up to 50 characters').fill('Best day?')
    await expect(submit).toBeDisabled()
    await page.getByPlaceholder('Up to 20 characters').nth(0).fill('Monday')
    await page.getByPlaceholder('Up to 20 characters').nth(1).fill('Friday')
    await expect(submit).toBeDisabled()
    await page.getByRole('button', { name: '1 min', exact: true }).click()
    await expect(submit).toBeEnabled()
  })

  test('选项最多五个，删除按钮仅对第三个及之后的空选项显示', async ({ page }) => {
    await mockHallPollApi(page)
    await openPollDialog(page)

    const options = page.getByPlaceholder('Up to 20 characters')
    await expect(options).toHaveCount(2)
    await page.getByRole('button', { name: 'Add Option' }).click()
    await expect(options).toHaveCount(3)
    await page.getByRole('button', { name: 'Add Option' }).click()
    await page.getByRole('button', { name: 'Add Option' }).click()
    await expect(options).toHaveCount(5)
    await expect(page.getByRole('button', { name: 'Add Option' })).toHaveCount(0)

    // 删除按钮仅在该选项为空且下标 >= 2 时出现（title="Remove option"）
    await expect(page.locator('button[title="Remove option"]')).toHaveCount(3)
    await page.locator('button[title="Remove option"]').first().click()
    await expect(options).toHaveCount(4)
    await expect(page.locator('button[title="Remove option"]')).toHaveCount(2)
  })

  test('创建投票：选项序列化为 JSON，valid_time 为字符串', async ({ page }) => {
    const api = await mockHallPollApi(page)
    await openPollDialog(page)

    await page.getByPlaceholder('Up to 50 characters').fill('Best day?')
    await page.getByPlaceholder('Up to 20 characters').nth(0).fill('Monday')
    await page.getByPlaceholder('Up to 20 characters').nth(1).fill('Friday')
    await page.getByRole('button', { name: '5 mins', exact: true }).click()
    const createRequest = page.waitForRequest(
      (req) => req.method() === 'POST' && req.url().includes('/v1/dm/conversation/poll/create/'),
    )
    await page.getByRole('button', { name: 'Create', exact: true }).click()
    await createRequest

    await expect.poll(() => api.createRequests.length).toBe(1)
    expect(api.createRequests[0]).toMatchObject({
      conversation_id: HALL_OWNER_GROUP_ID,
      question: 'Best day?',
      // 签名单请求体是 form-encoded
      options: '["Monday","Friday"]',
      valid_time: '300',
    })
    await expect(page.getByRole('heading', { name: 'Create Group Poll' })).toHaveCount(0)
  })

  test('成员在投票详情里选择选项后提交投票请求', async ({ page }) => {
    const api = await mockHallMemberPollApi(page, {
      poll_id: 'poll-1',
      question: 'Best day?',
      options: ['Monday', 'Friday'],
      expiration_ts: Math.floor(Date.now() / 1000) + 3600,
    })
    await openPollDetailAsMember(page)

    await page.getByRole('button', { name: 'A. Monday' }).click()

    await expect.poll(() => api.voteRequests.length).toBe(1)
    expect(api.voteRequests[0]).toMatchObject({
      conversation_id: 'e2e-g-night',
      poll_id: 'poll-1',
      option_id: 'opt-1',
    })
  })

  test('已有投票：群主横幅显示 View，More 再点 Poll 提示上限', async ({ page }) => {
    await mockHallPollApi(page, {
      poll: {
        poll_id: 'poll-1',
        question: 'Best day?',
        options: ['Monday', 'Friday'],
        expiration_ts: Math.floor(Date.now() / 1000) + 3600,
      },
    })
    await openOwnerHallPage(page)

    await expect(page.getByText('Best day?')).toBeVisible()
    await expect(page.getByRole('button', { name: 'View', exact: true })).toBeVisible()

    const menu = await openMoreMenu(page)
    await menu.getByRole('menuitem', { name: 'Poll' }).click()
    await expect(page.getByText("You've reached the limit of 1 group poll.")).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Create Group Poll' })).toHaveCount(0)
  })
})
