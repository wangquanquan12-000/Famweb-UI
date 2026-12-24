import type { Page, Request } from '@playwright/test'
import { expect } from '../../support/fixtures'

/**
 * 群聊真实发送冒烟的辅助函数。
 * 会话模块其余用例全部 mock，这条是真实链路兜底：
 * 证明登录态、发送接口和消息上屏在真实后端下是通的。
 * 需要在 e2e/.env.local 配置 E2E_REAL_GROUP_ID（测试群 ID，
 * 打开群聊时网址 /conversation/ 后面那串），没配时用例跳过，
 * 避免把消息发进不该发的群。
 */
export const REAL_GROUP_ID = process.env.E2E_REAL_GROUP_ID || ''

export async function openRealGroup(page: Page) {
  await page.goto(`/conversation/${REAL_GROUP_ID}`, { waitUntil: 'domcontentloaded' })
  await expect(page.getByTestId('chat-input')).toBeVisible({ timeout: 30_000 })
}

export function realMessageRow(page: Page, uuid: string) {
  return page.locator(`[data-testid="chat-message-list"] [data-message-uuid="${uuid}"]`)
}

/**
 * 输入并发送一条真实文本消息，返回发送请求体和响应状态。
 * WebKit 下首次点击发送可能被吞（见 hall/compose.spec.ts 的说明），
 * 先挂请求监听再点击，没看到请求才重试，避免重复发送。
 */
export async function sendRealTextMessage(page: Page, content: string) {
  const input = page.getByTestId('chat-input')
  await input.fill(content)
  await expect(page.getByTestId('chat-send')).toBeVisible()

  const seen: Request[] = []
  page.on('request', (req) => {
    if (req.method() === 'POST' && req.url().includes('/v1/dm/chat/send/')) seen.push(req)
  })
  for (let attempt = 0; attempt < 3 && seen.length === 0; attempt += 1) {
    await page.getByTestId('chat-send').click()
    await expect
      .poll(() => seen.length, { timeout: 5_000 })
      .toBeGreaterThan(0)
      .catch(() => undefined)
  }
  expect(seen.length).toBeGreaterThan(0)

  // 真实发送接口会先 308 跳转到最终地址（mock 时直接 200 看不到），
  // 跳转后的 URL 与原请求不同，沿重定向链找到最终请求再取响应状态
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
  return { body: seen[0].postDataJSON(), status: response ? response.status() : 0 }
}
