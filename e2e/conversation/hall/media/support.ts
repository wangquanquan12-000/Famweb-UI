import type { Page, Route } from '@playwright/test'
import { expect } from '../../../support/fixtures'
import { E2E_USER_ID } from '../../support'
import {
  HALL_DM_ID,
  HALL_GROUP_ID,
  HALL_MEDIA_STUB_URL,
  hallTimetoken,
  mockHallApi,
  mockHallMedia,
  mockOwnerHallApi,
  openConversationHall,
} from '../support'

/** 付费媒体消息（MEDIA_FUSION=42），发送者是 Alice，当前用户需要解锁 */
export const LOCKED_MEDIA_UUID = 'hall-locked-media-1'
export const LOCKED_MEDIA_ID = 'pm-e2e-1'

export function lockedMediaFixture() {
  return {
    uuid: LOCKED_MEDIA_UUID,
    senderId: 'e2e-alice',
    senderName: 'Alice',
    senderUserName: 'alice01',
    content: 'Locked caption',
    atMs: 0,
    type: 42,
    payload: {
      content: 'Locked caption',
      paid_media_content: 'Locked caption',
      media_list: [
        {
          media_type: 1,
          url: HALL_MEDIA_STUB_URL,
          thumbnail_url: HALL_MEDIA_STUB_URL,
          blur_hash: HALL_MEDIA_STUB_URL,
          width: 1,
          height: 1,
          is_teaser: 0,
        },
      ],
      unlock_gift_info: {
        id: 'gift-rose',
        name: 'Rose',
        image: HALL_MEDIA_STUB_URL,
        coins: 100,
      },
      paid_media_id: LOCKED_MEDIA_ID,
      unlocked: 0,
      visible: 0,
      unlocked_count: 0,
    },
  }
}

/** 普通图片消息（PHOTO=3），点击后打开大图预览 lightbox */
export const PHOTO_UUID = 'hall-photo-1'
// 走 mockHallMedia 里已注册的 /e2e-fixtures/** 路由，返回合法 1x1 PNG
export const PHOTO_URL = HALL_MEDIA_STUB_URL

export function photoMessageFixture(uuid = PHOTO_UUID, url = PHOTO_URL) {
  return {
    uuid,
    senderId: 'e2e-alice',
    senderName: 'Alice',
    senderUserName: 'alice01',
    content: '',
    atMs: 0,
    type: 3,
    payload: { url, width: 1, height: 1 },
  }
}

/** 注册预览所需接口（浏览上报 / 媒体数据），并铺一张普通图片消息 */
export async function mockMediaPreviewApi(page: Page) {
  await mockHallApi(page, {
    histories: { [HALL_DM_ID]: [photoMessageFixture()] },
  })
  // /e2e-fixtures/** 出 1x1 PNG；S3 fetch stub 不影响预览
  await mockHallMedia(page)
  await page.route('**/api/fapi/v1/dm/conversation/media/data/**', (route) =>
    route.fulfill({ json: ok({}) }),
  )
  await page.route('**/api/fapi/v1/dm/conversation/media/view/**', (route) =>
    route.fulfill({ json: ok({}) }),
  )
}

/** 进入大厅并点击图片消息，打开大图预览 */
export async function openImagePreview(page: Page) {
  await openConversationHall(page, HALL_DM_ID)
  const row = page.locator(`[data-message-uuid="${PHOTO_UUID}"]`)
  await expect(row).toBeVisible()
  await row.locator('img[alt="Photo"]').first().click()
  const dialog = page.getByRole('dialog', { name: 'Lightbox' })
  await expect(dialog).toBeVisible()
  return dialog
}

export interface MediaUnlockApiHandle {
  /** paid_media/unlock 请求体 */
  unlockRequests: Array<Record<string, unknown>>
}

function ok(data: unknown) {
  return { result: 'ok', data }
}

function parseBody(route: Route): Record<string, unknown> {
  const raw = route.request().postData() ?? ''
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>
  } catch {
    // 签名接口发 form-urlencoded
  }
  const out: Record<string, unknown> = {}
  new URLSearchParams(raw).forEach((value, key) => {
    out[key] = value
  })
  return out
}

/** 注册大厅基座 + 解锁接口；需先于 openLockedMediaHall 调用 */
export async function mockMediaUnlockApi(
  page: Page,
  options: { unlockError?: { code: number; message: string } } = {},
): Promise<MediaUnlockApiHandle> {
  const handle: MediaUnlockApiHandle = { unlockRequests: [] }
  await mockHallApi(page, {
    histories: { [HALL_DM_ID]: [lockedMediaFixture()] },
  })
  await page.route('**/api/fapi/v1/dm/paid_media/detail/**', (route) =>
    route.fulfill({
      json: ok({
        unlocked: false,
        visible: 0,
        media_list: lockedMediaFixture().payload.media_list,
        unlocked_num: 0,
      }),
    }),
  )
  await page.route('**/api/fapi/v1/dm/paid_media/get_unlocked_num/**', (route) =>
    route.fulfill({ json: ok({ unlocked_num: 0 }) }),
  )
  await page.route('**/api/fapi/v1/dm/conversation/media/data/**', (route) =>
    route.fulfill({ json: ok({}) }),
  )
  await page.route('**/api/fapi/v1/dm/conversation/media/view/**', (route) =>
    route.fulfill({ json: ok({}) }),
  )
  await page.route('**/api/fapi/v1/dm/paid_media/unlock/**', (route) => {
    handle.unlockRequests.push(parseBody(route))
    if (options.unlockError) {
      return route.fulfill({ json: { error: options.unlockError } })
    }
    return route.fulfill({
      json: ok({
        paid_media_detail: {
          unlocked: 1,
          visible: 1,
          media_list: lockedMediaFixture().payload.media_list,
          unlocked_num: 1,
        },
        balance: 1000,
      }),
    })
  })
  return handle
}

/** 进入大厅并定位到付费媒体消息行 */
export async function openLockedMediaHall(page: Page) {
  await openConversationHall(page, HALL_DM_ID)
  const row = page.locator(`[data-message-uuid="${LOCKED_MEDIA_UUID}"]`)
  await expect(row).toBeVisible()
  return row
}

export { E2E_USER_ID, hallTimetoken }

/* ------------------------------------------------------------------ */
/* Level media（LEVEL_MEDIA=45）：按等级解锁的媒体                     */
/* ------------------------------------------------------------------ */

export const LEVEL_MEDIA_UUID = 'hall-level-media-1'
export const LEVEL_MEDIA_OPEN_LEVEL = 5
/** 等级媒体解锁接口的固定差额：mock 的 valid_amount=0，升到 5 级需 450 coins */
export const LEVEL_UP_COINS = '450'

/** 等级媒体消息（type 45）：成员等级低于 open_level 时显示锁，群主/发送者始终可见 */
export function levelMediaFixture(openLevel = LEVEL_MEDIA_OPEN_LEVEL) {
  return {
    uuid: LEVEL_MEDIA_UUID,
    senderId: 'e2e-alice',
    senderName: 'Alice',
    senderUserName: 'alice01',
    content: `Level ${openLevel} only`,
    atMs: 0,
    type: 45,
    payload: {
      content: `Level ${openLevel} only`,
      paid_media_content: `Level ${openLevel} only`,
      media_list: [
        {
          media_type: 1,
          url: HALL_MEDIA_STUB_URL,
          thumbnail_url: HALL_MEDIA_STUB_URL,
          blur_hash: HALL_MEDIA_STUB_URL,
          width: 1,
          height: 1,
          is_teaser: 0,
        },
      ],
      open_level: openLevel,
      unlocked: 0,
      visible: 1,
    },
  }
}

export interface LevelMediaSendApiHandle {
  /** GET group/level_options 的查询参数 */
  levelOptionsRequests: Array<{ conversation_id: string }>
  /** POST paid_media/send/level 的表单字段 */
  levelSendRequests: Array<Record<string, unknown>>
  /** 上传签名请求（含原图与模糊图两次） */
  uploadSignRequests: Array<Record<string, unknown>>
}

/** 群主群 + 等级选项 + 等级媒体发送接口；需在 openOwnerHallPage 之前调用 */
export async function mockLevelMediaSendApi(page: Page): Promise<LevelMediaSendApiHandle> {
  await mockOwnerHallApi(page, { detailExtra: { show_paid_media: 1 } })
  const media = await mockHallMedia(page)
  const handle: LevelMediaSendApiHandle = {
    levelOptionsRequests: [],
    levelSendRequests: [],
    uploadSignRequests: media.uploadSignRequests,
  }

  await page.route('**/api/fapi/v1/dm/conversation/group/level_options/**', (route) => {
    const url = new URL(route.request().url())
    handle.levelOptionsRequests.push({
      conversation_id: url.searchParams.get('conversation_id') || '',
    })
    return route.fulfill({
      json: ok({
        level_media_options: [
          {
            value: LEVEL_MEDIA_OPEN_LEVEL,
            name: `Level ${LEVEL_MEDIA_OPEN_LEVEL}`,
            members_count: 3,
          },
        ],
      }),
    })
  })
  await page.route('**/api/fapi/v1/dm/paid_media/send/level/**', (route) => {
    handle.levelSendRequests.push(parseBody(route))
    return route.fulfill({ json: ok({ paid_media_id: 'pm-level-e2e-1' }) })
  })

  return handle
}

export interface LevelMediaUnlockApiHandle {
  /** GET my_level 的查询参数（按群主查当前等级） */
  myLevelRequests: Array<{ target_user_id: string }>
  /** POST media/unlock/paid 的表单字段 */
  unlockRequests: Array<Record<string, unknown>>
}

/** 成员视角的等级媒体：detail.level 控制锁定态，owner_id 必须不是当前用户 */
export async function mockLevelMediaUnlockApi(
  page: Page,
  options: {
    userLevel?: number
    unlockError?: { code: number; message: string }
  } = {},
): Promise<LevelMediaUnlockApiHandle> {
  const { userLevel = 0, unlockError } = options
  await mockHallApi(page, {
    histories: { [HALL_GROUP_ID]: [levelMediaFixture()] },
    detailExtra: { owner_id: 'e2e-host', level: userLevel },
  })
  await mockHallMedia(page)
  const handle: LevelMediaUnlockApiHandle = { myLevelRequests: [], unlockRequests: [] }

  await page.route('**/api/fapi/v1/core/appuser/my_level/**', (route) => {
    const url = new URL(route.request().url())
    handle.myLevelRequests.push({
      target_user_id: url.searchParams.get('target_user_id') || '',
    })
    return route.fulfill({
      // 应用会把 my_level 响应写入等级缓存（syncGiftLevelWithHost），
      // 必须与 detailExtra.level 一致，否则谁后返回谁覆盖，造成锁定态随机
      json: ok({ level: userLevel, valid_amount: 0, level_amount: 0, next_level_amount: 100 }),
    })
  })
  await page.route('**/api/fapi/v1/dm/conversation/media/data/**', (route) =>
    route.fulfill({ json: ok({}) }),
  )
  await page.route('**/api/fapi/v1/dm/conversation/media/view/**', (route) =>
    route.fulfill({ json: ok({}) }),
  )
  await page.route('**/api/fapi/v1/dm/conversation/media/unlock/paid/**', (route) => {
    handle.unlockRequests.push(parseBody(route))
    if (unlockError) return route.fulfill({ json: { error: unlockError } })
    // 返回升级后的等级数据：应用据此刷新等级缓存并提示升级成功
    return route.fulfill({
      json: ok({
        level: LEVEL_MEDIA_OPEN_LEVEL,
        level_amount: Number(LEVEL_UP_COINS),
        valid_amount: Number(LEVEL_UP_COINS),
        next_level_amount: 600,
      }),
    })
  })

  return handle
}

/** 进入成员视角大厅并定位等级媒体消息行 */
export async function openLevelMediaHall(page: Page) {
  await openConversationHall(page, HALL_GROUP_ID)
  const row = page.locator(`[data-message-uuid="${LEVEL_MEDIA_UUID}"]`)
  await expect(row).toBeVisible()
  return row
}
