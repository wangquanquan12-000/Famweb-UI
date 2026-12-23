import type { Page } from '@playwright/test'
import { test, expect } from '../../support/fixtures'
import { E2E_USER_ID } from '../support'
import {
  HALL_DM_ID,
  HALL_GROUP_ID,
  messageMenuButton,
  mockHallApi,
  openConversationHall,
  openMessageMenu,
  type HallMessageFixture,
} from './support'

/**
 * 会话大厅 · 顶栏公告（pin_message_info）
 * - 详情带置顶 → 顶栏展示 "昵称: 内容"，点击打开公告弹窗
 * - owner（或 rule_list 含 4）长按公告条 → Remove announcement → 取消置顶、顶栏消失
 * - 无权限用户长按不挂菜单，抬手按普通点击打开弹窗
 * - 消息菜单 Set announcement → 置顶接口成功 → 详情刷新后顶栏出现
 */

const PINNED_MSG: HallMessageFixture = {
  uuid: 'hall-pin-1',
  senderId: 'e2e-alice',
  senderName: 'Alice',
  content: 'Important notice',
  atMs: 0,
}

function announcementBar(page: Page) {
  return page.getByTestId('chat-announcement-bar')
}

/** 真实按住 650ms 触发长按（LONG_PRESS_MS = 500） */
async function longPressAnnouncementBar(page: Page) {
  const banner = announcementBar(page)
  await expect(banner).toBeVisible()
  const box = await banner.boundingBox()
  expect(box).not.toBeNull()
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(650)
  await page.mouse.up()
}

test.describe('会话大厅 - 顶栏公告', () => {
  test('置顶公告在顶栏展示，点击打开公告弹窗', async ({ page }) => {
    await mockHallApi(page, {
      histories: { [HALL_DM_ID]: [PINNED_MSG] },
      pins: { [HALL_DM_ID]: PINNED_MSG },
    })
    await openConversationHall(page, HALL_DM_ID)

    const banner = announcementBar(page)
    await expect(banner).toBeVisible({ timeout: 15_000 })
    await expect(banner).toContainText('Alice: Important notice')

    await banner.click()
    const dialog = page.getByTestId('announcement-dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText('Alice: Important notice')).toBeVisible()

    await dialog.getByRole('button').click()
    await expect(dialog).toHaveCount(0)
    await expect(banner).toBeVisible()
  })

  test('公告权限用户长按公告条可移除公告', async ({ page }) => {
    const api = await mockHallApi(page, {
      histories: { [HALL_DM_ID]: [PINNED_MSG] },
      pins: { [HALL_DM_ID]: PINNED_MSG },
      detailExtra: { owner_id: E2E_USER_ID },
    })
    await openConversationHall(page, HALL_DM_ID)
    await expect(announcementBar(page)).toBeVisible({ timeout: 15_000 })

    await longPressAnnouncementBar(page)
    const removeButton = messageMenuButton(page, 'Remove announcement')
    await expect(removeButton).toBeVisible()
    await removeButton.click()

    await expect.poll(() => api.unpinRequests.length).toBe(1)
    expect(api.unpinRequests[0]).toMatchObject({ id: HALL_DM_ID })
    await expect(page.getByText('Announcement removed successfully')).toBeVisible()
    await expect(announcementBar(page)).toHaveCount(0)
  })

  test('无公告权限时长按公告条不出现移除菜单', async ({ page }) => {
    await mockHallApi(page, {
      histories: { [HALL_DM_ID]: [PINNED_MSG] },
      pins: { [HALL_DM_ID]: PINNED_MSG },
    })
    await openConversationHall(page, HALL_DM_ID)
    await expect(announcementBar(page)).toBeVisible({ timeout: 15_000 })

    // 无权限：长按处理器不挂载，抬手后的普通点击按「查看公告」处理
    await longPressAnnouncementBar(page)
    await expect(page.getByTestId('announcement-dialog')).toBeVisible()
    await expect(messageMenuButton(page, 'Remove announcement')).toHaveCount(0)
  })

  test('消息菜单设置公告后顶栏出现', async ({ page }) => {
    const pinTarget: HallMessageFixture = {
      uuid: 'hall-g-pin',
      senderId: 'e2e-alice',
      senderName: 'Alice',
      content: 'Pin me',
      atMs: 0,
    }
    const api = await mockHallApi(page, {
      histories: { [HALL_GROUP_ID]: [pinTarget] },
      detailExtra: { rule_list: [4] },
    })
    await openConversationHall(page, HALL_GROUP_ID)

    await openMessageMenu(page, pinTarget.uuid)
    await messageMenuButton(page, 'Set announcement').click()

    await expect.poll(() => api.pinRequests.length).toBe(1)
    expect(api.pinRequests[0]).toMatchObject({ id: HALL_GROUP_ID, uuid: pinTarget.uuid })
    await expect(page.getByText('Message pinned as announcement')).toBeVisible()

    const banner = announcementBar(page)
    await expect(banner).toBeVisible({ timeout: 15_000 })
    await expect(banner).toContainText('Alice: Pin me')
  })
})
