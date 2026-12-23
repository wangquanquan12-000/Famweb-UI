import type { Page } from '@playwright/test'
import { expect } from '../../../support/fixtures'
import type { SessionFixture } from '../../support'
import {
  HALL_GROUP_ID,
  HALL_SESSION_FIXTURES,
  mockHallApi,
  mockOwnerHallApi,
  openConversationHall,
  openMoreMenu,
  openOwnerHallPage,
} from '../support'

export interface PollFixture {
  poll_id: string
  question: string
  options: string[]
  expiration_ts: number
}

export interface MockHallPollApiOptions {
  /** 会话详情里已有的投票（用于上限 / 横幅用例） */
  poll?: PollFixture | null
  /** 配置后创建接口返回业务错误 */
  createError?: { code: number; message: string }
}

export interface HallPollApiHandle {
  /** 已到达的 poll/create 请求体 */
  createRequests: Array<Record<string, unknown>>
  /** 已到达的 poll/vote 请求体 */
  voteRequests: Array<Record<string, unknown>>
}

function ok(data: unknown) {
  return { result: 'ok', data }
}

function parseBody(route: { request(): { postData(): string | null } }) {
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

/** 注册群主大厅 + 投票接口 mock；需在打开弹窗前调用 */
export async function mockHallPollApi(
  page: Page,
  options: MockHallPollApiOptions = {},
): Promise<HallPollApiHandle> {
  const { poll = null, createError } = options
  const handle: HallPollApiHandle = { createRequests: [], voteRequests: [] }

  await mockOwnerHallApi(page, { detailExtra: { poll_data: poll } })

  await page.route('**/api/fapi/v1/dm/conversation/poll/create/**', (route) => {
    handle.createRequests.push(parseBody(route))
    if (createError) return route.fulfill({ json: { error: createError } })
    return route.fulfill({ json: ok({ poll_id: 'e2e-new-poll' }) })
  })
  await page.route('**/api/fapi/v1/dm/conversation/poll/vote/**', (route) => {
    handle.voteRequests.push(parseBody(route))
    return route.fulfill({ json: ok({}) })
  })
  await page.route('**/api/fapi/v1/dm/conversation/poll/detail/**', (route) => {
    const pollId = new URL(route.request().url()).searchParams.get('poll_id') || ''
    return route.fulfill({
      json: ok({
        poll_id: pollId,
        question: poll?.question ?? 'Best day?',
        expiration_ts: poll?.expiration_ts ?? Math.floor(Date.now() / 1000) + 3600,
        current_user_option: '',
        total_vote_count: 0,
        is_delete: 0,
        option_vote_ratio: (poll?.options ?? ['A', 'B']).map((text, index) => ({
          option_id: `opt-${index + 1}`,
          option_content: text,
          ratio: 0,
          vote_user_count: 0,
          vote_user_list: [],
        })),
        // 非创建者身份，避免群主视角被识别为 creator 而不能投票
        creator_data: { user_id: 'other-owner', user_name: 'other', nickname: 'Other', portrait: '' },
      }),
    })
  })

  return handle
}

/**
 * 成员视角的投票 mock：普通群（当前用户不是群主），横幅按钮为 Vote，可进入详情投票。
 */
export async function mockHallMemberPollApi(
  page: Page,
  poll: PollFixture,
): Promise<HallPollApiHandle> {
  const handle: HallPollApiHandle = { createRequests: [], voteRequests: [] }
  const sessions: SessionFixture[] = HALL_SESSION_FIXTURES.map((s) =>
    s.id === HALL_GROUP_ID ? { ...s, owner_id: 'other-owner' } : s,
  )
  await mockHallApi(page, { sessions, detailExtra: { poll_data: poll } })

  await page.route('**/api/fapi/v1/dm/conversation/poll/vote/**', (route) => {
    handle.voteRequests.push(parseBody(route))
    return route.fulfill({ json: ok({}) })
  })
  await page.route('**/api/fapi/v1/dm/conversation/poll/detail/**', (route) =>
    route.fulfill({
      json: ok({
        poll_id: poll.poll_id,
        question: poll.question,
        expiration_ts: poll.expiration_ts,
        current_user_option: '',
        total_vote_count: 0,
        is_delete: 0,
        option_vote_ratio: poll.options.map((text, index) => ({
          option_id: `opt-${index + 1}`,
          option_content: text,
          ratio: 0,
          vote_user_count: 0,
          vote_user_list: [],
        })),
        creator_data: { user_id: 'other-owner', user_name: 'other', nickname: 'Other', portrait: '' },
      }),
    }),
  )
  return handle
}

/** 成员视角：从普通群大厅打开投票横幅详情 */
export async function openPollDetailAsMember(page: Page) {
  await openConversationHall(page, HALL_GROUP_ID)
  await page.getByRole('button', { name: 'Vote', exact: true }).click()
  await expect(page.getByText('A. Monday')).toBeVisible()
}

/** 从群主大厅的 More 菜单打开创建投票弹窗 */
export async function openPollDialog(page: Page) {
  await openOwnerHallPage(page)
  const menu = await openMoreMenu(page)
  await menu.getByRole('menuitem', { name: 'Poll' }).click()
  await expect(page.getByRole('heading', { name: 'Create Group Poll' })).toBeVisible()
}
