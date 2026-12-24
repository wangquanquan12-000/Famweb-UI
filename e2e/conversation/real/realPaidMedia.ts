import path from 'node:path'
import type { Page, Request } from '@playwright/test'
import { expect } from '../../support/fixtures'

/**
 * 付费媒体真实发送冒烟的辅助函数。
 * hall/media 下的用例全部 mock 发送链路，这条走真实接口：
 * 选 1 张图 → Who can see 选付费礼物（礼物随机选一个）→ 发送锁定媒体。
 * 前置：登录账号是测试群群主且群已开启付费媒体，
 * 否则发送弹窗没有 Who can see 入口，调用方应跳过。
 */

/** 固定上传 1 张彩色测试图（fixtures 下的 e2e-paid-media.png） */
export const REAL_PAID_MEDIA_IMAGE = path.join(
  process.cwd(),
  'e2e/conversation/real/fixtures/e2e-paid-media.png',
)

/**
 * 在测试群发送一条付费媒体，返回发送接口最终响应状态、所选礼物名和请求 uuid。
 * 没有 Who can see 入口时返回 null，由调用方决定跳过。
 * 发送成功以新消息行上屏且状态变已发送为准（2026-12-24 实测发送不走
 * HTTP、弹窗关闭只是乐观关闭），请求监听只作辅助：匹配上时校验响应
 * 状态，没匹配上时 status 为 0。POST 路径暂时打日志确认。
 */
export async function sendRealPaidMedia(page: Page, caption: string) {
  // 选图后弹出发送预览弹窗
  await page.locator('input[type="file"]').first().setInputFiles(REAL_PAID_MEDIA_IMAGE)
  await expect(page.getByRole('heading', { name: 'Send image/video' })).toBeVisible({
    timeout: 10_000,
  })

  const captionInput = page.getByPlaceholder('Add a caption')
  if (await captionInput.isVisible().catch(() => false)) {
    await captionInput.fill(caption)
  }

  // Who can see 入口按钮显示当前选择，默认 Everyone
  const whoCanSee = page.getByRole('button', { name: 'Everyone' })
  const hasEntry = await whoCanSee
    .waitFor({ state: 'visible', timeout: 5_000 })
    .then(() => true)
    .catch(() => false)
  if (!hasEntry) return null
  await whoCanSee.click()

  // 选择付费礼物选项：真实流程里叫 By Gift（与 hall/media 的 By Level 同为文本行，
  // 不是 button），其余候选兜底，点第一个可见的
  const paidOptions = [
    page.getByText('By Gift', { exact: true }),
    page.getByRole('button', { name: /gift/i }),
    page.getByText(/coin gifters/i),
  ]
  let picked = false
  for (const option of paidOptions) {
    const first = option.first()
    if (await first.isVisible().catch(() => false)) {
      await first.click()
      picked = true
      break
    }
  }
  expect(picked, 'Who can see 里没有找到付费礼物选项，按失败截图校准文案').toBe(true)

  // 礼物选择页随机选一个礼物（按钮名形如 Dice 599 Coins / Rose <价格> Coins）
  const giftButtons = page.getByRole('button', { name: /Coins$/ })
  await expect(giftButtons.first()).toBeVisible({ timeout: 10_000 })
  const giftCount = await giftButtons.count()
  const gift = giftButtons.nth(Math.floor(Math.random() * giftCount))
  const giftName = (await gift.getAttribute('aria-label')) || (await gift.innerText()).trim()
  await gift.scrollIntoViewIfNeeded()
  await gift.click()

  // 选礼物屏底部是 Confirm（真实流程探索确认），个别版本可能是 Done；
  // Confirm 选中礼物前是禁用态，等它可点再点
  const confirm = page.getByRole('button', { name: 'Confirm', exact: true })
  const done = page.getByRole('button', { name: 'Done', exact: true })
  if (await confirm.isVisible().catch(() => false)) {
    await expect(confirm).toBeEnabled({ timeout: 10_000 })
    await confirm.click()
  } else if (await done.isVisible().catch(() => false)) {
    await done.click()
  }
  // 回到发送弹窗（Who can see 行变成 Gift <价格>-Coin gifters）
  const sendButton = page.getByRole('button', { name: 'Send', exact: true })
  await expect(sendButton).toBeVisible({ timeout: 10_000 })

  // 点 Send 前记下消息行数，发送成功以新消息行上屏且状态变已发送为准。
  // 2026-12-24 实测：点 Send 后只有 upload_sign 请求，发送本身不走 HTTP
  // （应是 socket），弹窗关闭也只是乐观关闭，都不能当发送完成信号
  const rows = page.locator('[data-testid="chat-message-list"] [data-message-uuid]')
  const rowCountBefore = await rows.count()
  const seen: Request[] = []
  page.on('request', (req) => {
    if (req.method() !== 'POST') return
    const path = new URL(req.url()).pathname
    console.log(`付费媒体真实发送 POST ${path}`)
    if (/paid_media/.test(path) || /\/dm\/chat\/send\//.test(path)) seen.push(req)
  })

  // 点 Send 后等新消息行出现；弹窗还在且没新行才重试点击，
  // 避免已发送后还去等一个不存在的 Send 按钮（2026-12-24 首跑卡满超时）
  let sent = false
  for (let attempt = 0; attempt < 3 && !sent; attempt += 1) {
    await sendButton.click({ timeout: 5_000 }).catch(() => undefined)
    sent = await expect
      .poll(async () => (await rows.count()) > rowCountBefore, { timeout: 15_000 })
      .toBe(true)
      .then(() => true)
      .catch(() => false)
    if (!sent && !(await sendButton.isVisible().catch(() => false))) break
  }
  expect(sent, '点 Send 后没有新消息上屏，看日志里的 POST 路径').toBe(true)

  // 等新消息行状态变已发送（签名+上传+服务端确认完成）
  await expect(rows.last()).toHaveAttribute('data-send-status', '1', { timeout: 60_000 })

  // HTTP 发送请求匹配上时沿重定向链取最终响应状态（真实接口会 308 跳转）；
  // 没匹配上说明发送走 socket，status 为 0，调用方以上屏状态为准
  let status = 0
  let uuid = ''
  if (seen.length > 0) {
    let finalRequest = seen[0]
    await expect
      .poll(
        async () => {
          while (finalRequest.redirectedTo()) {
            finalRequest = finalRequest.redirectedTo() as Request
          }
          const res = await finalRequest.response()
          return res !== null && (res.status() < 300 || res.status() >= 400)
        },
        { timeout: 30_000 },
      )
      .toBe(true)
    const response = await finalRequest.response()
    status = response ? response.status() : 0
    try {
      uuid = String(seen[0].postDataJSON()?.uuid || '')
    } catch {
      uuid = ''
    }
  }
  console.log(`付费媒体真实发送：1 张图，礼物 ${giftName}`)
  return { status, giftName, uuid }
}
