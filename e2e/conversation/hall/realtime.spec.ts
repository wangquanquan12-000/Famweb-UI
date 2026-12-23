import { test, expect } from '../../support/fixtures'
import { HALL_DM_ID, messageRow, mockHallApi, openConversationHall } from './support'

/**
 * 会话大厅 · 实时消息（socket 推送）
 * - dm 事件推送新消息：不走接口即时上屏
 * - message_relation_sync 推送反应同步：消息下出现反应与计数
 * - dm 事件推送撤回：原消息消失，出现系统撤回提示
 * 推送走 fixtures 里伪造的应用 socket（e2eSocket.push → 42["event", payload]）。
 */

const EXISTING_MSG = 'rt-existing-1'

const DM_HISTORIES = {
  [HALL_DM_ID]: [
    {
      uuid: EXISTING_MSG,
      senderId: 'e2e-alice',
      senderName: 'Alice',
      content: 'Existing line',
      atMs: 0,
    },
  ],
}

function serverMessage(overrides: Record<string, unknown>) {
  return {
    conversation_id: HALL_DM_ID,
    sender_id: 'e2e-alice',
    sender_name: 'Alice',
    sender_user_name: 'alice01',
    type: 1,
    send_status: 1,
    state: 0,
    ...overrides,
  }
}

test.describe('会话大厅 - 实时消息', () => {
  test('socket 推送新消息即时上屏', async ({ page, e2eSocket }) => {
    await mockHallApi(page, { histories: DM_HISTORIES })
    await openConversationHall(page, HALL_DM_ID)
    // 历史渲染完成 = 面板初始 effect（含 socket dm 订阅）已注册，再推事件不会丢
    await expect(messageRow(page, EXISTING_MSG)).toBeVisible()
    await expect.poll(() => e2eSocket.isConnected()).toBe(true)

    e2eSocket.push('dm', {
      messages: [
        serverMessage({
          uuid: 'rt-msg-1',
          payload: JSON.stringify({ content: 'Realtime hello' }),
          timetoken: String(Date.now() * 10000),
        }),
      ],
      ack_batch_id: null,
    })

    const row = messageRow(page, 'rt-msg-1')
    await expect(row).toBeVisible()
    await expect(row).toContainText('Realtime hello')
  })

  test('socket 推送反应同步后消息出现反应', async ({ page, e2eSocket }) => {
    await mockHallApi(page, { histories: DM_HISTORIES })
    await openConversationHall(page, HALL_DM_ID)
    await expect(messageRow(page, EXISTING_MSG)).toBeVisible()
    await expect.poll(() => e2eSocket.isConnected()).toBe(true)

    e2eSocket.push('message_relation_sync', {
      reaction_list: [
        {
          uuid: EXISTING_MSG,
          conversation_id: HALL_DM_ID,
          reactions: [{ emoji_id: '1', count: 3, me: 0 }],
          reaction_last_ts: Date.now(),
        },
      ],
    })

    const chip = messageRow(page, EXISTING_MSG).getByRole('button', { name: /❤️/ })
    await expect(chip).toBeVisible()
    await expect(chip).toContainText('3')
  })

  test('socket 推送撤回后原消息消失并出现系统提示', async ({ page, e2eSocket }) => {
    await mockHallApi(page, { histories: DM_HISTORIES })
    await openConversationHall(page, HALL_DM_ID)
    // 撤回依赖目标消息已在列表里：先等历史渲染完成，再推事件
    await expect(messageRow(page, EXISTING_MSG)).toBeVisible()
    await expect.poll(() => e2eSocket.isConnected()).toBe(true)

    e2eSocket.push('dm', {
      messages: [
        serverMessage({
          uuid: 'rt-recall-1',
          type: 31, // MessageType.RECALL
          payload: JSON.stringify({
            target_uuid: EXISTING_MSG,
            content: 'Alice recalled a message',
            content_me: 'You recalled a message',
          }),
          timetoken: String(Date.now() * 10000),
        }),
      ],
      ack_batch_id: null,
    })

    await expect(messageRow(page, EXISTING_MSG)).toHaveCount(0)
    await expect(messageRow(page, 'rt-recall-1')).toContainText('Alice recalled a message')
  })
})
