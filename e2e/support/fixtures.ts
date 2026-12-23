import { test as base, expect } from '@playwright/test'
import type { Page, WebSocketRoute } from '@playwright/test'
import { getE2EDeviceId } from './env'

/**
 * 默认在页面脚本执行前写入：
 * - sessionStorage `fambase-age-verified=true`：跳过 18+ 年龄确认弹窗（lib/utils/ageVerification.ts）
 * - localStorage `a2hs_prompt_last_shown_ts=now`：抑制移动端「添加到主屏幕 / 安装 App」弹窗
 * - localStorage `fambase-device-id`：固定为测试设备 ID（见 env.ts 的 getE2EDeviceId）
 * - 隐藏 dev 浮层：Next dev tools 按钮（左上 nextjs-portal）和 vConsole 浮球（右下 #__vconsole）
 *   会拦截 pointer 事件，盖住返回按钮 / 发送按钮等
 * 只影响测试浏览器的存储与 DOM，不改应用代码。
 *
 * e2eHarness（auto）：
 * - 拦截应用 socket（venus_app_socket）：客户端保持连接打开，但不连真实后端、也不下发消息。
 *   真实 socket 连上后会推送会话/消息同步，与全 mock 用例相互干扰。
 *
 * e2eSocket：通过上面伪造的 socket 向页面推送业务事件（42["event", payload]），
 * 用于实时消息 / 反应同步等用例。
 */

export interface E2ESocket {
  /** 推送一个 Socket.IO 事件帧；socket 尚未连接时抛错 */
  push: (event: string, payload?: unknown) => void
  /** 页面已发起并完成握手 */
  isConnected: () => boolean
}

const activeSockets = new WeakMap<Page, WebSocketRoute>()

export const test = base.extend<{
  skipAgeGate: boolean
  suppressInstallPrompt: boolean
  e2eHarness: undefined
  e2eSocket: E2ESocket
}>({
  skipAgeGate: [true, { option: true }],
  suppressInstallPrompt: [true, { option: true }],

  context: async ({ context, skipAgeGate, suppressInstallPrompt }, use) => {
    await context.addInitScript(
      ({ skipAgeGate, suppressInstallPrompt, deviceId }) => {
        try {
          if (skipAgeGate) sessionStorage.setItem('fambase-age-verified', 'true')
          if (suppressInstallPrompt) {
            localStorage.setItem('a2hs_prompt_last_shown_ts', String(Date.now()))
          }
          if (deviceId) localStorage.setItem('fambase-device-id', deviceId)
        } catch {
          // 存储不可用时忽略
        }

        // Next dev overlay / vConsole 会拦截点击，测试浏览器里统一隐藏。
        const hideDevOverlays = () => {
          if (!document.head || document.getElementById('__e2e-hide-dev-overlays')) return
          const style = document.createElement('style')
          style.id = '__e2e-hide-dev-overlays'
          style.textContent =
            'nextjs-portal, [data-nextjs-dialog-overlay], [data-nextjs-toast], #__vconsole { display: none !important; }'
          document.head.appendChild(style)
        }
        hideDevOverlays()
        document.addEventListener('DOMContentLoaded', hideDevOverlays, { once: true })
      },
      { skipAgeGate, suppressInstallPrompt, deviceId: getE2EDeviceId() },
    )
    await context.addInitScript(() => {
      const css =
        'nextjs-portal { display: none !important; } #__vconsole { display: none !important; }'
      const inject = () => {
        try {
          const style = document.createElement('style')
          style.textContent = css
          ;(document.head || document.documentElement).appendChild(style)
        } catch {
          // document 尚未就绪时忽略
        }
      }
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', inject, { once: true })
      } else {
        inject()
      }
    })
    await use(context)
  },

  e2eHarness: [
    async ({ page }, use) => {
      await page.routeWebSocket(/venus_app_socket/, (ws) => {
        // 只模拟 Engine.IO v4 + Socket.IO 默认命名空间的握手，让应用进入 connected；
        // 不连真实后端、不推送任何业务消息。pingInterval 设很大，测试期间不需要心跳。
        activeSockets.set(page, ws)
        ws.send(
          '0{"sid":"e2e-socket","upgrades":[],"pingInterval":3600000,"pingTimeout":20000,"maxPayload":1000000}',
        )
        ws.onMessage((message) => {
          if (typeof message !== 'string') return
          if (message === '2') {
            ws.send('3')
          } else if (message.startsWith('40')) {
            // 默认命名空间带 auth：40{...} → 40{"sid"}; 子命名空间：40/ns,{...} → 40/ns,{"sid"}
            const namespaceMatch = message.match(/^40(\/[^,]*),/)
            const namespace = namespaceMatch?.[1] || ''
            ws.send(namespace ? `40${namespace},{"sid":"e2e-socket"}` : '40{"sid":"e2e-socket"}')
          }
        })
      })
      await use(undefined)
    },
    { auto: true },
  ],

  e2eSocket: async ({ page }, use) => {
    await use({
      push: (event, payload) => {
        const ws = activeSockets.get(page)
        if (!ws) throw new Error(`e2e socket 尚未连接，无法推送事件 ${event}`)
        ws.send(`42${JSON.stringify([event, payload])}`)
      },
      isConnected: () => activeSockets.has(page),
    })
  },
})

export { expect }
