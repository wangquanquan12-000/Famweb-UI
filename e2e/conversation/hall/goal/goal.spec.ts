import { test, expect } from '../../../support/fixtures'
import { HALL_OWNER_GROUP_ID, openMoreMenu, openOwnerHallPage } from '../support'
import { mockHallGoalApi, openGoalDialog } from './support'

/**
 * 会话大厅 · Goal（群主功能）
 * - More 菜单点击 Goal 打开创建弹窗，默认目标金额 1,000；描述为空时 Create 禁用
 * - 金额 +/- 按钮按档位调整，手动输入超范围自动校正并提示
 * - 创建目标：请求体携带会话 ID、描述、目标金额（form 字符串）
 * - 已有目标时横幅显示进度与 Edit 按钮，More 再点 Goal 提示上限
 */
test.describe('会话大厅 - Goal', () => {
  test('创建目标弹窗：默认金额 1,000，未填描述时 Create 禁用', async ({ page }) => {
    await mockHallGoalApi(page)
    await openGoalDialog(page)

    const amount = page.locator('input[inputmode="numeric"]')
    await expect(amount).toHaveValue('1,000')
    const submit = page.getByRole('button', { name: 'Create', exact: true })
    await expect(submit).toBeDisabled()
    await page.getByPlaceholder('Example: for a new phone').fill('New phone')
    await expect(submit).toBeEnabled()
    await expect(page.getByText('It will show in the group, staying visible after being achieved.')).toBeVisible()
  })

  test('金额 +/- 按档位调整，手动输入低于下限会校正到 500', async ({ page }) => {
    await mockHallGoalApi(page)
    await openGoalDialog(page)

    const amount = page.locator('input[inputmode="numeric"]')
    await page.getByPlaceholder('Example: for a new phone').fill('New phone')
    await amount.fill('100')
    await amount.blur()
    await expect(amount).toHaveValue('500')
    await expect(page.getByText('You can customize the Coins, minimum 500 Coins.')).toBeVisible()
  })

  test('创建目标：请求体携带会话 ID、描述与目标金额', async ({ page }) => {
    const api = await mockHallGoalApi(page)
    await openGoalDialog(page)

    await page.getByPlaceholder('Example: for a new phone').fill('New phone')
    const createRequest = page.waitForRequest(
      (req) => req.method() === 'POST' && req.url().includes('/v1/dm/conversation/goal/create/'),
    )
    await page.getByRole('button', { name: 'Create', exact: true }).click()
    await createRequest

    await expect.poll(() => api.createRequests.length).toBe(1)
    expect(api.createRequests[0]).toMatchObject({
      conversation_id: HALL_OWNER_GROUP_ID,
      description: 'New phone',
      // 签名 form 请求体
      target_coin: '1000',
    })
  })

  test('已有目标：横幅显示进度，More 再点 Goal 提示上限', async ({ page }) => {
    await mockHallGoalApi(page, {
      goal: {
        goal_id: 'goal-1',
        description: 'New phone',
        current_coin: 250,
        target_coin: 1000,
      },
    })
    await openOwnerHallPage(page)

    await expect(page.getByText('New phone')).toBeVisible()
    await expect(page.getByText('250/1,000')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible()

    const menu = await openMoreMenu(page)
    await menu.getByRole('menuitem', { name: 'Goal' }).click()
    await expect(page.getByText("You've reached the limit of 1 goal.")).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Create Group Goal' })).toHaveCount(0)
  })
})
