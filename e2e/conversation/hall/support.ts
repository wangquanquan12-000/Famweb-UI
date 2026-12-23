import type { Page, Route } from '@playwright/test'
import { expect } from '../../support/fixtures'
import {
  E2E_USER_ID,
  mockConversationApi,
  seedConversationAuth,
  sessionRow,
  type SessionFixture,
} from '../support'

/**
 * 会话大厅（/conversation/<id>）用例的公共支撑：
 * - 复用会话列表的登录态种子与有状态列表 mock，再追加详情/历史/发送三个端点。
 * - 历史消息 mock 有状态：发送成功的消息会追加进历史，静默刷新不会把它冲掉。
 * - 徽章/直播等入口依赖的详情字段按会话 fixture 返回（含 disable_rank_list）。
 * 只影响测试浏览器与网络，不改应用行为。
 */

export const HALL_DM_ID = 'e2e-dm-alice'
export const HALL_GROUP_ID = 'e2e-g-night'

/** 大厅用例的会话数据：unread 0，避免进入时插入「未读分隔线」干扰消息断言 */
export const HALL_SESSION_FIXTURES: SessionFixture[] = [
  {
    id: HALL_GROUP_ID,
    type: 2,
    group_name: 'Night Owls',
    member_count: 12,
    last_message_content: 'Good night all',
    last_message_timestamp: 1_700_000_003,
    unread_count: 0,
  },
  {
    id: HALL_DM_ID,
    type: 1,
    last_message_content: 'See you tomorrow',
    last_message_timestamp: 1_700_000_007,
    unread_count: 0,
    recipients: [{ id: 'e2e-alice', nickname: 'Alice', user_name: 'alice01', portrait: '' }],
  },
]

/** timetoken 与线上一致按 毫秒*10000（17 位）存储 */
const HALL_BASE_MS = 1_700_000_000_000

/** fixture 的 atMs 偏移换算成服务端 timetoken（分页游标断言用同一算法） */
export function hallTimetoken(atMs: number): string {
  return String((HALL_BASE_MS + atMs) * 10000)
}

export interface HallMessageFixture {
  uuid: string
  senderId: string
  senderName: string
  content: string
  /** 相对 HALL_BASE_MS 的毫秒偏移，越大越新 */
  atMs?: number
  /** 服务端反应格式（ios）：me=1 表示自己已选 */
  reactions?: Array<{ emoji_id: number; count: number; me?: number }>
  /** 富媒体消息：覆盖默认 type=1 文本（如 42 付费媒体、3 图片、44 MEDIA） */
  type?: number
  /** 富媒体消息：覆盖默认 payload（直接传对象，由调用方序列化） */
  payload?: Record<string, unknown>
  /** 覆盖 sender_user_name（默认由 senderName 推导） */
  senderUserName?: string
}

export interface MockHallApiOptions {
  sessions?: SessionFixture[]
  /** conversation_id → 历史消息（升序） */
  histories?: Record<string, HallMessageFixture[]>
  /** 初始置顶公告：conversation_id → 被置顶的消息（详情接口会带 pin_message_info，顶栏可见） */
  pins?: Record<string, HallMessageFixture>
  /** conversation_id → 群成员（@ 提及选择器的成员列表来源） */
  members?: Record<string, HallMemberFixture[]>
  /** 发送接口延迟（ms），用于断言「发送中」状态 */
  sendDelayMs?: number
  /** 配置后发送接口返回业务错误（interceptor 会 reject） */
  sendError?: string
  /** sendError 场景下只失败前 N 次，之后恢复成功；不填 = 一直失败 */
  sendFailures?: number
  /** 追加/覆盖会话详情字段（例如 rule_list: [4] 让菜单出现置顶入口） */
  detailExtra?: Record<string, unknown>
}

/** 群主群：More 菜单（Event / Goal / Poll）只对群主可见 */
export const HALL_OWNER_GROUP_ID = 'e2e-g-owner'
export const HALL_OWNER_SESSION: SessionFixture = {
  id: HALL_OWNER_GROUP_ID,
  type: 2,
  group_name: 'Owner Studio',
  member_count: 6,
  last_message_content: 'Welcome',
  last_message_timestamp: 1_700_000_004,
  unread_count: 0,
  owner_id: E2E_USER_ID,
}

/** mock 群主大厅：详情带上 owner_id，使输入框出现 More 入口 */
export async function mockOwnerHallApi(page: Page, options: MockHallApiOptions = {}) {
  return mockHallApi(page, {
    ...options,
    sessions: options.sessions ?? [HALL_OWNER_SESSION],
    detailExtra: { owner_id: E2E_USER_ID, ...(options.detailExtra ?? {}) },
  })
}

/** 仅导航到群主大厅（mock 需先注册） */
export async function openOwnerHallPage(page: Page) {
  await openConversationHall(page, HALL_OWNER_GROUP_ID)
}

/** 打开输入框上方的 More 菜单，返回菜单容器 */
export async function openMoreMenu(page: Page) {
  await page.locator('[title="More"]').click()
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  return menu
}

/** @ 提及选择器的群成员 fixture（映射 group/search 接口字段） */
export interface HallMemberFixture {
  id: string
  nickname: string
  username: string
  /** 1=Owner 2=Moderator 3=Admin 9=Member */
  role?: number
  online?: boolean
  level?: number
}

export interface HallApiHandle {
  /** 已到达的发送请求体（按到达顺序） */
  sentRequests: Array<Record<string, unknown>>
  /** 已到达的历史请求（conversation_id + pull_type + 游标） */
  historyRequests: Array<{
    conversationId: string
    pullType: string
    lastTimetoken: string
    limit: string
  }>
  /** 当前 mock 的历史消息（发送成功的消息会追加进来） */
  messagesByConversation: Record<string, Array<Record<string, unknown>>>
  /** emoji 反应请求（add / remove） */
  reactionRequests: Array<{ action: 'add' | 'remove'; body: Record<string, unknown> }>
  /** 撤回消息请求体（删自己的消息） */
  recallRequests: Array<Record<string, unknown>>
  /** 删除他人消息请求体（rule 5） */
  deleteRequests: Array<Record<string, unknown>>
  /** 置顶消息请求体 */
  pinRequests: Array<Record<string, unknown>>
  /** 移除公告（取消置顶）请求体 */
  unpinRequests: Array<Record<string, unknown>>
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
    // 签名接口会发 application/x-www-form-urlencoded，走下面的表单解析
  }
  const out: Record<string, unknown> = {}
  new URLSearchParams(raw).forEach((value, key) => {
    // ts/sign 是签名拦截器附加的字段，断言用 toMatchObject 忽略即可
    out[key] = value
  })
  return out
}

/** 供用例在自建路由里解析请求体（JSON 或签名表单） */
export { parseBody as parseRequestBody }

function toServerMessage(conversationId: string, fixture: HallMessageFixture) {
  return {
    uuid: fixture.uuid,
    conversation_id: conversationId,
    sender_id: fixture.senderId,
    sender_name: fixture.senderName,
    sender_user_name:
      fixture.senderUserName ?? fixture.senderName.toLowerCase().replace(/\s+/g, ''),
    type: fixture.type ?? 1,
    payload: JSON.stringify(fixture.payload ?? { content: fixture.content }),
    timetoken: hallTimetoken(fixture.atMs ?? 0),
    send_status: 1,
    state: 0,
    ...(fixture.reactions ? { reactions: fixture.reactions } : {}),
  }
}

/** 文本消息置顶后的 pin_message_info（iOS TRChatPinView 读 announcement_type / payload.content / user_info） */
function toPinMessageInfo(conversationId: string, fixture: HallMessageFixture) {
  return {
    announcement_type: 1,
    type: 1,
    uuid: fixture.uuid,
    conversation_id: conversationId,
    user_info: { user_id: fixture.senderId, nickname: fixture.senderName },
    payload: { content: fixture.content },
  }
}

/**
 * 依次注册：列表 mock（来自列表模块）→ 详情 → 历史 → 发送。
 * Playwright 后注册的路由优先匹配，所以大厅端点会覆盖列表 support 里的空详情。
 */
export async function mockHallApi(
  page: Page,
  options: MockHallApiOptions = {},
): Promise<HallApiHandle> {
  const {
    sessions = HALL_SESSION_FIXTURES,
    histories = {},
    pins = {},
    members = {},
    sendDelayMs,
    sendError,
    sendFailures,
    detailExtra,
  } = options
  const handle: HallApiHandle = {
    sentRequests: [],
    historyRequests: [],
    messagesByConversation: {},
    reactionRequests: [],
    recallRequests: [],
    deleteRequests: [],
    pinRequests: [],
    unpinRequests: [],
  }
  // 有状态置顶公告：pin/unpin 改写这里，详情接口随之返回/清除 pin_message_info
  const pinByConversation: Record<string, HallMessageFixture> = { ...pins }
  let remainingSendFailures = sendError ? (sendFailures ?? Number.POSITIVE_INFINITY) : 0
  for (const [conversationId, fixtures] of Object.entries(histories)) {
    handle.messagesByConversation[conversationId] = fixtures.map((f) =>
      toServerMessage(conversationId, f),
    )
  }

  await mockConversationApi(page, { sessions })

  // 大厅详情：列表 fixture 自身即可映射成会话详情；关闭排行开关让群聊显示排行入口
  await page.route('**/api/fapi/v1/dm/conversation/detail/**', (route) => {
    const conversationId = new URL(route.request().url()).searchParams.get('id') || ''
    const session = sessions.find((s) => s.id === conversationId)
    const pin = pinByConversation[conversationId]
    return route.fulfill({
      json: ok({
        ...(session ?? { id: conversationId }),
        disable_rank_list: 0,
        role: (session as Record<string, unknown>)?.user_role ?? 9,
        ...(pin ? { pin_message_info: toPinMessageInfo(conversationId, pin) } : {}),
        ...(detailExtra ?? {}),
      }),
    })
  })

  // 群成员搜索（@ 提及选择器）：interceptor 解包后 hook 读 res.data / res.meta
  await page.route('**/api/fapi/v1/dm/conversation/group/search/**', (route) => {
    const conversationId = new URL(route.request().url()).searchParams.get('id') || ''
    const list = (members[conversationId] ?? []).map((m) => ({
      user_id: m.id,
      nickname: m.nickname,
      user_name: m.username,
      portrait: '',
      user_role: m.role ?? 9,
      online: m.online ?? true,
      level: m.level ?? -1,
    }))
    return route.fulfill({
      json: ok({ data: list, meta: { has_next: false, next_offset: 0 } }),
    })
  })

  // 历史消息：pull_type=2 按游标分页（last_timetoken=0 为最新页，返回升序 + meta.has_next）；
  // pull_type=1（追新）返回空页；pull_type=3（跳转定位）返回最新一页。
  await page.route('**/api/fapi/v1/dm/chat/history/**', (route: Route) => {
    const url = new URL(route.request().url())
    const conversationId = url.searchParams.get('conversation_id') || ''
    const pullType = url.searchParams.get('pull_type') || ''
    const lastTimetoken = url.searchParams.get('last_timetoken') || '0'
    const limit = url.searchParams.get('limit') || '50'
    handle.historyRequests.push({ conversationId, pullType, lastTimetoken, limit })
    const all = handle.messagesByConversation[conversationId] ?? []
    if (pullType === '1') {
      return route.fulfill({ json: { result: 'ok', data: [], meta: { has_next: false } } })
    }
    const cursor = pullType === '2' ? Number(lastTimetoken) : 0
    const older = cursor > 0 ? all.filter((m) => Number(m.timetoken) < cursor) : all
    const page = older.slice(-Number(limit))
    return route.fulfill({
      json: { result: 'ok', data: page, meta: { has_next: older.length > page.length } },
    })
  })

  // 发送文本：有状态追加，保证静默刷新（重新拉最新页）后消息仍在
  await page.route('**/api/fapi/v1/dm/chat/send/**', async (route) => {
    const body = parseBody(route)
    handle.sentRequests.push(body)
    if (sendDelayMs) await new Promise((resolve) => setTimeout(resolve, sendDelayMs))
    if (sendError && remainingSendFailures > 0) {
      if (Number.isFinite(remainingSendFailures)) remainingSendFailures -= 1
      return route.fulfill({ json: { error: { code: 5000, message: sendError } } })
    }
    const conversationId = String(body.conversation_id || '')
    const list = (handle.messagesByConversation[conversationId] ??= [])
    list.push({
      uuid: String(body.uuid || ''),
      conversation_id: conversationId,
      sender_id: E2E_USER_ID,
      sender_name: 'E2E User',
      sender_user_name: 'e2e_user',
      type: Number(body.type) || 1,
      payload: String(body.payload || '{}'),
      timetoken: String(Date.now() * 10000),
      send_status: 1,
      state: 0,
    })
    return route.fulfill({ json: ok({}) })
  })

  // emoji 反应：只记录请求，客户端本地更新消息上的反应
  await page.route('**/api/fapi/v1/dm/chat/reaction/add/**', (route) => {
    handle.reactionRequests.push({ action: 'add', body: parseBody(route) })
    return route.fulfill({ json: ok({}) })
  })
  await page.route('**/api/fapi/v1/dm/chat/reaction/remove/**', (route) => {
    handle.reactionRequests.push({ action: 'remove', body: parseBody(route) })
    return route.fulfill({ json: ok({}) })
  })

  // 撤回自己的消息：成功后客户端本地插入 RECALL 系统消息
  await page.route('**/api/fapi/v1/dm/chat/recall/**', (route) => {
    handle.recallRequests.push(parseBody(route))
    return route.fulfill({ json: ok({}) })
  })

  // 删除他人消息（rule 5）：成功后客户端本地插入 RECALL 系统消息
  await page.route('**/api/fapi/v1/dm/chat/delete/**', (route) => {
    handle.deleteRequests.push(parseBody(route))
    return route.fulfill({ json: ok({}) })
  })

  // 置顶消息（设置公告）：从历史 fixture 找到被置顶消息，详情接口随即带回 pin_message_info
  await page.route('**/api/fapi/v1/dm/conversation/message/pin/**', (route) => {
    const body = parseBody(route)
    handle.pinRequests.push(body)
    const conversationId = String(body.id || '')
    const fixture = (histories[conversationId] ?? []).find(
      (f) => f.uuid === String(body.uuid || ''),
    )
    if (conversationId && fixture) pinByConversation[conversationId] = fixture
    return route.fulfill({ json: ok({}) })
  })

  // 移除公告（取消置顶）：清掉置顶状态，后续详情刷新不再返回 pin_message_info
  await page.route('**/api/fapi/v1/dm/conversation/message/unpin/**', (route) => {
    const body = parseBody(route)
    handle.unpinRequests.push(body)
    delete pinByConversation[String(body.id || '')]
    return route.fulfill({ json: ok({}) })
  })

  return handle
}

/* ------------------------------------------------------------------ */
/* 媒体 / GIF 发送                                                     */
/* ------------------------------------------------------------------ */

/** 1x1 透明 PNG：图片发送用例的最小合法图片 */
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
/** 1x1 透明 GIF：GIF 面板缩略图与发出的 GIF 消息 */
const TINY_GIF_BASE64 = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'

/** 上传签名返回的资源地址（同源路由出图，避免外网与 CORS） */
export const HALL_MEDIA_STUB_URL = '/e2e-fixtures/hall-photo.png'
export const HALL_GIF_STUB_URL = '/e2e-fixtures/hall-gif.gif'

/** 图片发送用的最小合法文件 */
export function hallImageFile() {
  return {
    name: 'hall-photo.png',
    mimeType: 'image/png',
    buffer: Buffer.from(TINY_PNG_BASE64, 'base64'),
  }
}

export interface HallMediaHandle {
  /** 上传签名请求体（POST /v1/core/media/upload_sign/） */
  uploadSignRequests: Array<Record<string, unknown>>
  /** 免费媒体发送请求体（POST /v1/dm/paid_media/send/free/） */
  freeMediaRequests: Array<Record<string, unknown>>
  /** 被 fetch stub 捕获的 S3 上传（第三方依赖，只记录目标 URL） */
  s3Uploads: (page: Page) => Promise<Array<{ url: string; method: string }>>
}

/**
 * 媒体/GIF 发送用例的外部依赖 mock：
 * - S3 是第三方服务：用 addInitScript 顶掉 fetch（*amazonaws.com），记录上传目标。
 *   真实的 AWS SDK 签名流程仍会执行，只跳过网络与 CORS。
 * - 上传签名 / 内容审核 / 创作者认证 / GIF 列表 / 图片资源全部走路由 mock。
 * 需在 openConversationHall 之前调用（addInitScript 要在页面脚本前注入）。
 */
export async function mockHallMedia(page: Page): Promise<HallMediaHandle> {
  const handle: HallMediaHandle = {
    uploadSignRequests: [],
    freeMediaRequests: [],
    s3Uploads: (p) =>
      p.evaluate(() => (window as any).__e2eS3Uploads ?? []) as Promise<
        Array<{ url: string; method: string }>
      >,
  }

  await page.addInitScript(() => {
    const w = window as any
    w.__e2eS3Uploads = []
    const originalFetch = window.fetch.bind(window)
    w.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.includes('.amazonaws.com/')) {
        const method = init?.method || (input instanceof Request ? input.method : 'GET')
        w.__e2eS3Uploads.push({ url, method })
        return Promise.resolve(
          new Response(null, { status: 200, headers: { etag: '"e2e-etag"' } }),
        )
      }
      return originalFetch(input as any, init)
    }
  })

  // 上传签名：返回 S3 临时凭证 + 资源地址（resource_url 同源出图）
  await page.route('**/api/fapi/v1/core/media/upload_sign/**', (route) => {
    handle.uploadSignRequests.push(parseBody(route))
    return route.fulfill({
      json: ok({
        region: 'us-east-1',
        access_key_id: 'e2e-access-key',
        secret_access_key: 'e2e-secret-key',
        session_token: 'e2e-session-token',
        bucket: 'e2e-bucket',
        key: 'e2e/media/hall-photo.png',
        resource_url: HALL_MEDIA_STUB_URL,
      }),
    })
  })

  // 图片/视频/GIF 资源（同源）：按扩展名出 1x1 图
  await page.route('**/e2e-fixtures/**', (route) => {
    const isGif = route.request().url().endsWith('.gif')
    return route.fulfill({
      status: 200,
      headers: {
        'Content-Type': isGif ? 'image/gif' : 'image/png',
        'Access-Control-Allow-Origin': '*',
      },
      body: Buffer.from(isGif ? TINY_GIF_BASE64 : TINY_PNG_BASE64, 'base64'),
    })
  })

  // 上传后的内容审核：返回已完成、无违规，避免真实后端与轮询
  await page.route('**/api/fapi/v1/dm/content_audit/check/**', (route) => {
    return route.fulfill({
      json: ok({ status: 'done', verdict: 0, categories: [], results: [] }),
    })
  })

  // 创作者认证状态：媒体发送前的 gate 检查，1 = 已认证直接放行
  await page.route('**/api/fapi/v1/core/appuser/creator_verify/status/**', (route) => {
    return route.fulfill({ json: ok({ state: 1 }) })
  })

  // GIF 面板（应用内 /api/tenor 代理）：固定返回一个 GIF
  await page.route('**/api/tenor**', (route) => {
    const gif = { url: HALL_GIF_STUB_URL, dims: [200, 200] }
    return route.fulfill({
      json: {
        results: [{ id: 'e2e-gif-1', media_formats: { gif, tinygif: gif } }],
        next: null,
      },
    })
  })

  // 免费媒体发送（图片，level 0）：成功后客户端本地把消息置为发送成功
  await page.route('**/api/fapi/v1/dm/paid_media/send/free/**', (route) => {
    handle.freeMediaRequests.push(parseBody(route))
    return route.fulfill({ json: ok({}) })
  })

  return handle
}

/**
 * 等大厅客户端接管完成。
 * chat-input 是 SSR 就输出的 textarea：DOM 可见 ≠ React 已 hydration。
 * 若此时 fill / press，输入事件会丢失（React 还没绑定 onChange），
 * 表现为「点了 Send 不发请求」「@ 选择器不弹出」等偶发失败，
 * 在并发跑全量、dev 首次编译变慢时更容易出现。
 * React commit 后会给 DOM 节点挂 __reactFiber$ / __reactProps$ / __reactEvents$，
 * 以此作为事件绑定就绪的信号；不依赖实现细节里的随机后缀。
 */
async function waitForHallReady(page: Page) {
  await page.waitForFunction(
    () => {
      const el = document.querySelector('[data-testid="chat-input"]')
      return !!el && Object.keys(el).some((key) => key.startsWith('__react'))
    },
    undefined,
    { timeout: 30_000 },
  )
}

/** 深链直接打开大厅，等输入框出现且客户端接管完成（历史页与详情都走 mock） */
export async function openConversationHall(page: Page, conversationId: string) {
  await seedConversationAuth(page)
  await page.goto(`/conversation/${conversationId}`, { waitUntil: 'domcontentloaded' })
  await expect(page.getByTestId('chat-input')).toBeVisible({ timeout: 30_000 })
  await waitForHallReady(page)
}

/** 从列表点击某一会话进入大厅 */
export async function enterHallFromList(page: Page, conversationId: string) {
  await sessionRow(page, conversationId).click()
  await expect(page).toHaveURL(new RegExp(`/conversation/${conversationId}$`))
  await expect(page.getByTestId('chat-input')).toBeVisible({ timeout: 30_000 })
  await waitForHallReady(page)
}

export function messageRows(page: Page) {
  return page.locator('[data-testid="chat-message-list"] [data-message-uuid]')
}

export function messageRow(page: Page, uuid: string) {
  return page.locator(`[data-testid="chat-message-list"] [data-message-uuid="${uuid}"]`)
}

/**
 * 消息长按/右键菜单里的操作按钮。
 * 按钮内是图标 img（alt = 文案）+ 文字，可访问名会变成 "Reply Reply"，
 * 所以按菜单容器内文本定位，而不是按可访问名精确匹配。
 */
export function messageMenuButton(page: Page, label: string) {
  return page.locator('[data-long-press-menu] button', { hasText: label })
}

/** 真实右键打开消息操作菜单（默认先等 Reply —— 成功发出的消息一定有） */
export async function openMessageMenu(page: Page, uuid: string) {
  await messageRow(page, uuid).click({ button: 'right' })
  await expect(messageMenuButton(page, 'Reply')).toBeVisible()
}

/**
 * 把消息列表滚到最顶，触发顶部 loader（IntersectionObserver → loadMoreMessages）。
 * 虚拟列表的 scroller 是 chat-message-list 根节点或它的直接子节点。
 */
export async function scrollMessageListToTop(page: Page) {
  const scrolled = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>('[data-testid="chat-message-list"]')
    if (!root) return false
    const isScrollable = (el: Element | null): el is HTMLElement =>
      el instanceof HTMLElement && el.scrollHeight > el.clientHeight + 1
    const scroller = [root, ...Array.from(root.children)].find(isScrollable)
    if (!scroller) return false
    scroller.scrollTop = 0
    return true
  })
  expect(scrolled).toBe(true)
}
