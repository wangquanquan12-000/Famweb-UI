import { test, expect } from '../../../support/fixtures'
import {
  HALL_DM_ID,
  HALL_GIF_STUB_URL,
  HALL_MEDIA_STUB_URL,
  HALL_OWNER_GROUP_ID,
  hallImageFile,
  messageRow,
  mockHallApi,
  mockHallMedia,
  openConversationHall,
  openOwnerHallPage,
} from '../support'
import { LEVEL_MEDIA_OPEN_LEVEL, mockLevelMediaSendApi } from './support'

/**
 * 会话大厅 · 媒体与 GIF 发送
 * - 图片：选图 → 发送预览弹窗 → 上传签名 → S3 上传 → 免费媒体发送 → 消息上屏
 * - GIF：打开 GIF 面板 → 选中 → 发送 type 34 消息 → 消息上屏
 * S3 是第三方服务，用 fetch stub 顶掉网络（见 mockHallMedia），签名/发送仍走应用真实代码。
 */
test.describe('会话大厅 - 媒体与 GIF 发送', () => {
  test('选择图片发送：签名、S3 上传与免费媒体发送链路完整', async ({ page }) => {
    await mockHallApi(page)
    const media = await mockHallMedia(page)
    await openConversationHall(page, HALL_DM_ID)

    // 选中本地图片后弹出发送预览弹窗
    await page.locator('input[type="file"]').first().setInputFiles(hallImageFile())
    await expect(page.getByRole('heading', { name: 'Send image/video' })).toBeVisible()

    const freeRequest = page.waitForRequest(
      (req) => req.method() === 'POST' && req.url().includes('/v1/dm/paid_media/send/free/'),
    )
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    const body = (await freeRequest).postDataJSON()

    // 上传签名：dm_image + 当前会话
    expect(media.uploadSignRequests).toHaveLength(1)
    expect(media.uploadSignRequests[0]).toMatchObject({
      sign_type: 'dm_image',
      conversation_id: HALL_DM_ID,
    })
    expect(String(media.uploadSignRequests[0].filename)).toMatch(/\.png$/)

    // S3 上传打到签名返回的 bucket/key
    const uploads = await media.s3Uploads(page)
    expect(uploads).toHaveLength(1)
    expect(uploads[0].method).toBe('PUT')
    expect(uploads[0].url).toContain('e2e-bucket')
    expect(uploads[0].url).toContain('e2e/media/hall-photo.png')

    // 免费媒体发送：升序 media_list + 会话 + uuid
    expect(body.conversation_id).toBe(HALL_DM_ID)
    const mediaList = JSON.parse(String(body.media_list))
    expect(mediaList).toEqual([
      { media_type: 1, url: HALL_MEDIA_STUB_URL, width: 1, height: 1 },
    ])

    // 乐观上屏的图片消息最终转为发送成功
    const row = messageRow(page, String(body.uuid))
    await expect(row).toHaveAttribute('data-message-type', '44')
    await expect(row).toHaveAttribute('data-send-status', '1')
    await expect(row.locator(`img[src="${HALL_MEDIA_STUB_URL}"]`)).toBeVisible()
  })

  test('GIF 面板选择后发送 type 34 GIF 消息', async ({ page }) => {
    await mockHallApi(page)
    await mockHallMedia(page)
    await openConversationHall(page, HALL_DM_ID)

    await page.getByTitle('Send GIF', { exact: true }).click()
    const gifTile = page.locator(`img[src="${HALL_GIF_STUB_URL}"]`)
    await expect(gifTile).toBeVisible()

    const sendRequest = page.waitForRequest(
      (req) => req.method() === 'POST' && req.url().includes('/v1/dm/chat/send/'),
    )
    await gifTile.click()
    const body = (await sendRequest).postDataJSON()

    expect(String(body.type)).toBe('34')
    expect(JSON.parse(String(body.payload))).toMatchObject({
      url: HALL_GIF_STUB_URL,
      width: 200,
      height: 200,
    })

    const row = messageRow(page, String(body.uuid))
    await expect(row).toHaveAttribute('data-message-type', '34')
    await expect(row).toHaveAttribute('data-send-status', '1')
    await expect(row.locator(`img[src="${HALL_GIF_STUB_URL}"]`)).toBeVisible()
    // 选中后面板自动关闭
    await expect(page.getByPlaceholder('Search GIFs...')).toHaveCount(0)
  })

  test('按等级发送 level media：选择可见等级后提交 open level，上屏 type 45', async ({ page }) => {
    const api = await mockLevelMediaSendApi(page)
    await openOwnerHallPage(page)

    await page.locator('input[type="file"]').first().setInputFiles(hallImageFile())
    await expect(page.getByRole('heading', { name: 'Send image/video' })).toBeVisible()

    // 群主群开启 show_paid_media 后才有「Who can see」入口
    await page.getByRole('button', { name: 'Everyone' }).click()
    await page.getByText('By Level', { exact: true }).click()
    await expect(
      page.getByRole('button', { name: `Level ${LEVEL_MEDIA_OPEN_LEVEL} (3)` }),
    ).toBeVisible()
    await page.getByRole('button', { name: 'Done' }).click()
    await expect(
      page.getByRole('button', { name: `Level ${LEVEL_MEDIA_OPEN_LEVEL}`, exact: true }),
    ).toBeVisible()

    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await expect.poll(() => api.levelSendRequests.length).toBe(1)

    // 等级选项按当前会话查询
    expect(api.levelOptionsRequests).toContainEqual({ conversation_id: HALL_OWNER_GROUP_ID })
    const body = api.levelSendRequests[0]
    expect(body).toMatchObject({
      conversation_id: HALL_OWNER_GROUP_ID,
      level: String(LEVEL_MEDIA_OPEN_LEVEL),
    })
    const mediaList = JSON.parse(String(body.media_list))
    expect(mediaList).toHaveLength(1)
    expect(mediaList[0]).toMatchObject({
      media_type: 1,
      url: HALL_MEDIA_STUB_URL,
      blur_hash: HALL_MEDIA_STUB_URL,
    })
    // 等级媒体额外上传模糊图，因此签名次数比免费媒体多一次
    expect(api.uploadSignRequests).toHaveLength(2)

    const row = messageRow(page, String(body.uuid))
    await expect(row).toHaveAttribute('data-message-type', '45')
    await expect(row).toHaveAttribute('data-send-status', '1')
  })
})
