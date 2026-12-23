import type { Page, Route } from '@playwright/test'
import { mockConversationApi, type SessionFixture } from '../support'

/** 创建群模块接口 mock：创作者认证 gate、分类列表、建群、头像上传/审核 */

export const NEW_GROUP_ID = 'e2e-new-group'
export const GROUP_AVATAR_STUB = '/e2e-fixtures/group-avatar.png'

export interface CreateGroupCategoryFixture {
  value: number
  name: string
  category_icon?: string
  is_show_sensitive?: number
}

export interface MockCreateGroupApiOptions {
  /** 创作者认证状态：1=已认证（默认），-1=未认证弹性提示 */
  creatorVerifyState?: number
  categories?: CreateGroupCategoryFixture[]
  /** 会话列表里追加新建的群，建群后跳大厅用 */
  sessions?: SessionFixture[]
  /** 建群接口返回错误（模拟失败分支） */
  createError?: string
}

export interface CreateGroupApiHandle {
  creatorVerifyRequests: number
  categoryRequests: number
  createRequests: Array<Record<string, unknown>>
  presignRequests: Array<Record<string, unknown>>
  auditRequests: Array<Record<string, unknown>>
}

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

function ok(data: unknown) {
  return { result: 'ok', data }
}

export function parseGroupBody(route: Route): Record<string, unknown> {
  const raw = route.request().postData() ?? ''
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object') return parsed
  } catch {
    // 签名接口走表单
  }
  const out: Record<string, unknown> = {}
  new URLSearchParams(raw).forEach((value, key) => {
    out[key] = value
  })
  return out
}

export async function mockCreateGroupApi(
  page: Page,
  options: MockCreateGroupApiOptions = {},
): Promise<CreateGroupApiHandle> {
  const {
    creatorVerifyState = 1,
    categories = [
      { value: 1, name: 'Public', category_icon: '', is_show_sensitive: 0 },
      { value: 2, name: 'Fans', category_icon: '', is_show_sensitive: 1 },
    ],
    sessions = [
      {
        id: NEW_GROUP_ID,
        type: 2,
        group_name: "E2E User's Public",
        member_count: 1,
        last_message_timestamp: 1_700_000_010,
        unread_count: 0,
      },
    ],
    createError,
  } = options
  const handle: CreateGroupApiHandle = {
    creatorVerifyRequests: 0,
    categoryRequests: 0,
    createRequests: [],
    presignRequests: [],
    auditRequests: [],
  }

  await mockConversationApi(page, { sessions })

  // S3 直传是第三方依赖：只顶掉上传请求，保留应用真实签名/审核链路
  await page.addInitScript(() => {
    const originalFetch = window.fetch.bind(window)
    window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.includes('s3.e2e.test')) {
        return Promise.resolve(
          new Response(null, { status: 200, headers: { etag: '"e2e-etag"' } }),
        )
      }
      return originalFetch(input as any, init)
    }
  })

  await page.route('**/api/fapi/v1/core/appuser/creator_verify/status/**', (route) => {
    handle.creatorVerifyRequests += 1
    return route.fulfill({ json: ok({ state: creatorVerifyState }) })
  })
  await page.route('**/api/fapi/v1/dm/conversation/group/get_group_category_list/**', (route) => {
    handle.categoryRequests += 1
    return route.fulfill({ json: ok({ group_category_list: categories }) })
  })
  await page.route('**/api/fapi/v1/dm/conversation/group/create/**', (route) => {
    handle.createRequests.push(parseGroupBody(route))
    if (createError) {
      return route.fulfill({ json: { error: { code: 5000, message: createError } } })
    }
    return route.fulfill({ json: ok({ conversation_id: NEW_GROUP_ID }) })
  })

  // 头像上传：签名 → 模拟 S3 直传 → 内容审核（都只影响测试浏览器与网络）
  await page.route('**/api/fapi/v1/core/media/s3_presign/**', (route) => {
    handle.presignRequests.push(parseGroupBody(route))
    return route.fulfill({
      json: ok({
        url: 'https://s3.e2e.test/upload',
        fields: { key: 'e2e/group-avatar.png' },
        resource_url: GROUP_AVATAR_STUB,
      }),
    })
  })
  await page.route('**/api/fapi/v1/dm/content_audit/check/**', (route) => {
    handle.auditRequests.push(parseGroupBody(route))
    return route.fulfill({
      json: ok({
        status: 'done',
        verdict: 0,
        categories: [],
        results: [],
      }),
    })
  })
  await page.route('**/e2e-fixtures/**', (route) =>
    route.fulfill({
      status: 200,
      headers: { 'Content-Type': 'image/png' },
      body: Buffer.from(TINY_PNG_BASE64, 'base64'),
    }),
  )

  return handle
}

/** 从会话列表的「Create My Group」进入选分类弹窗 */
export async function openCreateGroupFromList(page: Page) {
  await page.getByText('Create My Group', { exact: true }).click()
}
