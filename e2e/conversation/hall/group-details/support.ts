import type { Page, Route } from '@playwright/test'
import { expect } from '../../../support/fixtures'
import { E2E_USER_ID, type SessionFixture } from '../../support'
import {
  HALL_GROUP_ID,
  mockHallApi,
  openConversationHall,
  type HallMemberFixture,
} from '../support'

/** 群详情 fixture（映射 GET group/detail 返回） */
export interface GroupDetailFixture {
  group_name: string
  announcement?: string
  /** 1=群主 */
  user_role?: number
  member_count?: number
  mute?: number
  show_invite?: number
}

/** 成员资料弹窗 fixture（映射 GET core/appuser/user_detail 返回） */
export interface GroupProfileFixture {
  /** 1=群主 2=版主 3=管理员 9=成员 */
  user_role?: number
  /** 目标用户在本群的角色 */
  target_user_role?: number
  /** 0 陌生人 1 群友 2 已申请 3 好友 -2/-4 已拉黑 */
  relationship?: number
  rule_list?: number[]
  live_rule_list?: number[]
  badges?: { level: number; name?: string; icon_url?: string; expire_ts?: number; grant_days?: number }
  performer_list?: Array<{ user_id: string }>
  target_is_performer?: boolean
  target_live_user_role?: number
  in_conversation?: number
  show_invite?: boolean
}

export interface MockGroupDetailsApiOptions {
  /** 会话详情字段（owner_id / announcement 等） */
  sessionExtra?: Record<string, unknown>
  /** GET group/detail 的返回；不传则按群主、Night Owls 返回 */
  groupDetail?: GroupDetailFixture
  /** 群成员（@ 搜索与详情列表共用） */
  members?: HallMemberFixture[]
  /** GET group/info 的返回（资料编辑面板） */
  groupInfo?: { group_name: string; announcement?: string }
  /** GET group/setting 的返回（权限面板） */
  groupSetting?: Record<string, unknown>
  /** 允许使用成员搜索的角色列表；不传默认全部角色可用 */
  searchRoles?: number[] | null
  /** GET user_detail 的返回（点成员打开资料弹窗）；函数可按 userId 生成，不传按群主看普通成员 */
  profileDetail?: GroupProfileFixture | ((userId: string) => GroupProfileFixture)
  /** GET badge/group 的返回（Set Top Fans Badge 弹窗的档位） */
  badgeGroup?: Record<string, unknown>
  /** Invite Friends 弹窗的好友列表 */
  inviteFriends?: Array<{
    user_id: string
    nickname: string
    user_name: string
    portrait?: string
  }>
  /** Invite Friends 弹窗中已在群里的好友 user_id */
  existingInviteUserIds?: string[]
  /** Invite Friends 弹窗返回的邀请链接；null 用于失败分支 */
  inviteLink?: string | null
  /** 二维码邀请链接的过期时间文案 */
  inviteExpireText?: string
}

/** 资料弹窗 More 菜单各项操作请求（按接口记录，断言请求体/查询参数） */
export interface ProfileActionRequests {
  userDetail: Array<Record<string, string>>
  makeAdmin: Array<Record<string, unknown>>
  removeAdmin: Array<Record<string, unknown>>
  makeModerator: Array<Record<string, unknown>>
  removeModerator: Array<Record<string, unknown>>
  makePerformer: Array<Record<string, unknown>>
  removePerformer: Array<Record<string, unknown>>
  makePerformMod: Array<Record<string, unknown>>
  removePerformMod: Array<Record<string, unknown>>
  removeFromGroup: Array<Record<string, unknown>>
  block: Array<Record<string, unknown>>
  unblock: Array<Record<string, unknown>>
  unfriend: Array<Record<string, unknown>>
  badgeGrantCheck: Array<Record<string, string>>
  badgeGroup: Array<Record<string, string>>
  badgeRevoke: Array<Record<string, unknown>>
  /** 个人禁言（数据/个人静音）set / update / unmute */
  personalMute: Array<{ action: 'set' | 'update' | 'unmute'; body: Record<string, unknown> }>
  reportReasons: Array<Record<string, string>>
  performerCheck: Array<Record<string, string>>
}

export interface GroupDetailsApiHandle {
  /** group/update 请求体 */
  updateRequests: Array<Record<string, unknown>>
  /** mute / un_mute 请求体 */
  muteRequests: Array<{ action: 'mute' | 'unmute'; body: Record<string, unknown> }>
  /** group/leave 请求体 */
  leaveRequests: Array<Record<string, unknown>>
  /** group/setting/update 请求体 */
  settingUpdateRequests: Array<Record<string, unknown>>
  /** 资料弹窗 More 菜单各项操作请求 */
  profile: ProfileActionRequests
  /** Invite Friends 弹窗请求 */
  invite: {
    friends: Array<Record<string, string>>
    relationship: Array<Record<string, unknown>>
    createInvite: Array<Record<string, unknown>>
    sendInvite: Array<Record<string, unknown>>
  }
}

function ok(data: unknown) {
  return { result: 'ok', data }
}

export function parseBody(route: Route): Record<string, unknown> {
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

export const DEFAULT_MEMBERS: HallMemberFixture[] = [
  { id: E2E_USER_ID, nickname: 'E2E User', username: 'e2e_user', role: 1 },
  { id: 'e2e-alice', nickname: 'Alice', username: 'alice01', role: 9 },
  { id: 'e2e-bob', nickname: 'Bob', username: 'bob01', role: 2, online: true },
]

/** 注册群详情相关接口 mock；需在 openGroupDetails 前调用 */
export async function mockGroupDetailsApi(
  page: Page,
  options: MockGroupDetailsApiOptions = {},
): Promise<GroupDetailsApiHandle> {
  const {
    sessionExtra = {},
    groupDetail = {
      group_name: 'Night Owls',
      announcement: 'A friendly group for night owls',
      user_role: 1,
      member_count: 12,
      mute: 0,
      show_invite: 1,
    },
    members = DEFAULT_MEMBERS,
    groupInfo = { group_name: 'Night Owls', announcement: 'A friendly group for night owls' },
    groupSetting = {},
    searchRoles = [1, 2, 3, 9],
    profileDetail,
    badgeGroup = {
      badge_list: [
        { level: 1, name: 'Gold', icon_url: '', member_limit: 3, granted_count: 0 },
      ],
      max_grant_limit: 5,
    },
    inviteFriends = [
      { user_id: 'e2e-frank', nickname: 'Frank Friend', user_name: 'frank01', portrait: '' },
      { user_id: 'e2e-grace', nickname: 'Grace Guest', user_name: 'grace01', portrait: '' },
    ],
    existingInviteUserIds = ['e2e-frank'],
    inviteLink = 'https://fambase.test/invite/e2e-g-night',
    inviteExpireText = '2026-12-12 18:00',
  } = options
  const handle: GroupDetailsApiHandle = {
    updateRequests: [],
    muteRequests: [],
    leaveRequests: [],
    settingUpdateRequests: [],
    profile: {
      userDetail: [],
      makeAdmin: [],
      removeAdmin: [],
      makeModerator: [],
      removeModerator: [],
      makePerformer: [],
      removePerformer: [],
      makePerformMod: [],
      removePerformMod: [],
      removeFromGroup: [],
      block: [],
      unblock: [],
      unfriend: [],
      badgeGrantCheck: [],
      badgeGroup: [],
      badgeRevoke: [],
      personalMute: [],
      reportReasons: [],
      performerCheck: [],
    },
    invite: {
      friends: [],
      relationship: [],
      createInvite: [],
      sendInvite: [],
    },
  }

  const session: SessionFixture = {
    id: HALL_GROUP_ID,
    type: 2,
    group_name: 'Night Owls',
    member_count: 12,
    last_message_content: 'Good night all',
    last_message_timestamp: 1_700_000_003,
    unread_count: 0,
    announcement: 'A friendly group for night owls',
    owner_id: E2E_USER_ID,
    ...sessionExtra,
  }
  // 基础大厅 mock（catch-all + 详情 + 成员搜索），再注册群详情专属端点
  await mockHallApi(page, {
    sessions: [session],
    detailExtra: { ...sessionExtra },
    members: { [HALL_GROUP_ID]: members },
  })

  // 成员搜索入口由 system init 的 feature_information 控制
  await page.route('**/api/fapi/v1/core/system/init/**', (route) =>
    route.fulfill({
      json: ok({
        feature_information: {
          group_search_role_list: searchRoles,
          group_filter_role_list: searchRoles,
        },
      }),
    }),
  )
  // 覆盖大厅公共 mock：按 keyword 过滤成员，支持搜索用例
  await page.route('**/api/fapi/v1/dm/conversation/group/search/**', (route) => {
    const url = new URL(route.request().url())
    const keyword = (url.searchParams.get('keyword') ?? '').trim().toLowerCase()
    const list = members
      .filter((m) =>
        !keyword ||
        m.nickname.toLowerCase().includes(keyword) ||
        m.username.toLowerCase().includes(keyword),
      )
      .map((m) => ({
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
  await page.route('**/api/fapi/v1/dm/conversation/group/detail/**', (route) =>
    route.fulfill({ json: ok(groupDetail) }),
  )
  await page.route('**/api/fapi/v1/dm/conversation/group/info/**', (route) =>
    route.fulfill({ json: ok(groupInfo) }),
  )
  await page.route('**/api/fapi/v1/dm/conversation/group/setting/**', (route) =>
    route.fulfill({ json: ok(groupSetting) }),
  )
  await page.route('**/api/fapi/v1/dm/conversation/group/update/**', (route) => {
    handle.updateRequests.push(parseBody(route))
    return route.fulfill({ json: ok({}) })
  })
  await page.route('**/api/fapi/v1/dm/conversation/mute/**', (route) => {
    handle.muteRequests.push({ action: 'mute', body: parseBody(route) })
    return route.fulfill({ json: ok({}) })
  })
  await page.route('**/api/fapi/v1/dm/conversation/un_mute/**', (route) => {
    handle.muteRequests.push({ action: 'unmute', body: parseBody(route) })
    return route.fulfill({ json: ok({}) })
  })
  await page.route('**/api/fapi/v1/dm/conversation/group/setting/update/**', (route) => {
    handle.settingUpdateRequests.push(parseBody(route))
    return route.fulfill({ json: ok({}) })
  })
  await page.route('**/api/fapi/v1/dm/conversation/group/leave/**', (route) => {
    handle.leaveRequests.push(parseBody(route))
    return route.fulfill({ json: ok({}) })
  })

  /* ---------------- 成员资料弹窗（More 菜单） ---------------- */

  const queryOf = (route: Route) =>
    Object.fromEntries(new URL(route.request().url()).searchParams) as Record<string, string>

  // user_detail：成员资料弹窗的按钮/角色数据来源（角色、relationship、rule_list 都读这里）
  await page.route('**/api/fapi/v1/core/appuser/user_detail/**', (route) => {
    const query = queryOf(route)
    handle.profile.userDetail.push(query)
    const uid = String(query.user_id ?? '')
    const member = members.find((m) => m.id === uid)
    const override = typeof profileDetail === 'function' ? profileDetail(uid) : profileDetail
    return route.fulfill({
      json: ok({
        id: uid,
        user_id: uid,
        nickname: member?.nickname ?? 'Alice',
        user_name: member?.username ?? 'alice01',
        portrait: '',
        level: member?.level ?? -1,
        relationship: 0,
        user_role: groupDetail.user_role ?? 1,
        target_user_role: member?.role ?? 9,
        rule_list: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
        live_rule_list: [21, 22, 23, 24],
        in_conversation: 1,
        performer_list: [],
        target_is_performer: false,
        target_live_user_role: 0,
        show_invite: false,
        ...(override ?? {}),
      }),
    })
  })

  const postAction = (
    pattern: string,
    bucket: Array<Record<string, unknown>>,
  ) =>
    page.route(pattern, (route) => {
      bucket.push(parseBody(route))
      return route.fulfill({ json: ok({}) })
    })

  await postAction(
    '**/api/fapi/v1/dm/conversation/group/make_admin/**',
    handle.profile.makeAdmin,
  )
  await postAction(
    '**/api/fapi/v1/dm/conversation/group/remove_admin/**',
    handle.profile.removeAdmin,
  )
  await postAction(
    '**/api/fapi/v1/dm/conversation/group/add_moderator/**',
    handle.profile.makeModerator,
  )
  await postAction(
    '**/api/fapi/v1/dm/conversation/group/remove_moderator/**',
    handle.profile.removeModerator,
  )
  await postAction(
    '**/api/fapi/v1/dm/conversation/make_performer/**',
    handle.profile.makePerformer,
  )
  await postAction(
    '**/api/fapi/v1/dm/conversation/remove_performer/**',
    handle.profile.removePerformer,
  )
  await postAction(
    '**/api/fapi/v1/dm/conversation/make_perform_mod/**',
    handle.profile.makePerformMod,
  )
  await postAction(
    '**/api/fapi/v1/dm/conversation/remove_perform_mod/**',
    handle.profile.removePerformMod,
  )
  await postAction(
    '**/api/fapi/v1/dm/conversation/group/remove/**',
    handle.profile.removeFromGroup,
  )
  await postAction('**/api/fapi/v1/core/sociallink/block/', handle.profile.block)
  await postAction('**/api/fapi/v1/core/sociallink/unblock/**', handle.profile.unblock)
  await postAction('**/api/fapi/v1/core/sociallink/friend/remove/**', handle.profile.unfriend)
  await postAction('**/api/fapi/v1/dm/conversation/badge/revoke/**', handle.profile.badgeRevoke)

  await page.route('**/api/fapi/v1/dm/conversation/badge/grant/check/**', (route) => {
    handle.profile.badgeGrantCheck.push(queryOf(route))
    return route.fulfill({ json: ok({}) })
  })
  await page.route('**/api/fapi/v1/dm/conversation/badge/group/**', (route) => {
    handle.profile.badgeGroup.push(queryOf(route))
    return route.fulfill({ json: ok(badgeGroup) })
  })
  await page.route('**/api/fapi/v1/dm/conversation/performer/check/**', (route) => {
    handle.profile.performerCheck.push(queryOf(route))
    return route.fulfill({ json: ok({ max_limit: 3, set_live_mod_max_count: 3 }) })
  })

  // 个人禁言：iOS 协议码（非分钟），set / update / unmute 三个入口
  for (const action of ['set', 'update', 'unmute'] as const) {
    await page.route(`**/api/fapi/v1/dm/conversation/group/mute/${action}/**`, (route) => {
      handle.profile.personalMute.push({ action, body: parseBody(route) })
      return route.fulfill({ json: ok({}) })
    })
  }

  // 举报弹窗：原因列表（report_type=3 举报用户）
  await page.route('**/api/fapi/v1/core/sociallink/report/reasons/**', (route) => {
    handle.profile.reportReasons.push(queryOf(route))
    return route.fulfill({ json: ok([{ id: 1, title: 'Spam' }]) })
  })

  /* ---------------- Invite Friends 弹窗 ---------------- */

  // 好友列表：覆盖 conversationApi 的空列表 mock，带上分页信息
  await page.route('**/api/fapi/v1/core/sociallink/friends/**', (route) => {
    handle.invite.friends.push(queryOf(route))
    return route.fulfill({
      json: ok({
        data: inviteFriends,
        meta: { has_next: false, next_offset: 0 },
      }),
    })
  })
  // 邀请好友进群（先注册宽匹配，再注册 relationship 窄匹配）
  await postAction(
    '**/api/fapi/v1/dm/conversation/group/invite/**',
    handle.invite.sendInvite,
  )
  await page.route('**/api/fapi/v1/dm/conversation/group/invite/relationship/**', (route) => {
    handle.invite.relationship.push(parseBody(route))
    return route.fulfill({ json: ok({ exist_user_ids: existingInviteUserIds }) })
  })
  // 群邀请链接 / 二维码共用的创建接口
  await page.route('**/api/fapi/v1/core/invite/create/**', (route) => {
    handle.invite.createInvite.push(parseBody(route))
    return route.fulfill({
      json: ok({
        invite_link: inviteLink,
        expire_text: inviteExpireText,
      }),
    })
  })

  return handle
}

/** 进入大厅并打开群详情面板 */
export async function openGroupDetails(page: Page) {
  await openConversationHall(page, HALL_GROUP_ID)
  await page.getByRole('button', { name: 'Members' }).click()
  await expect(page.getByRole('heading', { name: 'Group Details' })).toBeVisible()
}

/** 在群详情面板里打开设置菜单 */
export async function openGroupSettings(page: Page) {
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.getByRole('heading', { name: 'Group Settings' })).toBeVisible()
}

/** 打开权限与隐私面板 */
export async function openPermissions(page: Page) {
  await openGroupSettings(page)
  await page.getByText('Permission & Privacy', { exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Permission & Privacy' })).toBeVisible()
}

/** 群详情 Members 标题右侧的 Invite 按钮打开 Invite Friends 弹窗 */
export async function openInviteDialog(page: Page) {
  await page.getByRole('button', { name: 'Invite', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Invite Friends' })).toBeVisible()
}

/** 资料弹窗 More 菜单里的按钮（群详情头部也有 Report，取最后一个即菜单项） */
export function profileMenuItem(page: Page, label: string) {
  return page.getByRole('button', { name: label, exact: true }).last()
}

/** 确认弹窗（ConfirmDialog / 禁言弹窗 / 徽章弹窗都带这个标记），取最新打开的那个 */
export function confirmDialog(page: Page) {
  return page.locator('[data-confirm-dialog-root="true"]').last()
}

/**
 * 群详情里点成员昵称打开资料弹窗，等 user_detail 返回后打开 More 菜单。
 * 角色 / rule_list 都由 user_detail 决定，未返回前菜单项不全，所以先等接口。
 */
export async function openMemberProfileMore(
  page: Page,
  api: GroupDetailsApiHandle,
  nickname = 'Alice',
) {
  const before = api.profile.userDetail.length
  await page.getByText(nickname, { exact: true }).click()
  await expect.poll(() => api.profile.userDetail.length).toBeGreaterThan(before)

  const more = page.getByRole('button', { name: 'More', exact: true })
  await expect(more).toBeEnabled()
  await more.click()
  await expect(profileMenuItem(page, 'Report')).toBeVisible()
}
