# H5 端到端测试（Playwright）

用 Playwright 在移动端浏览器内核里跑 venus-webapp 的端到端冒烟测试：

| 项目 | 设备 | 内核 |
| --- | --- | --- |
| `mobile-safari` | iPhone 13 | WebKit（iOS Safari） |
| `mobile-chrome` | Pixel 7 | Chromium（Android Chrome） |
| `setup` | iPhone 13 | 登录 setup：走手机验证码登录，保存登录态到 `e2e/.auth/user.json` |

## 1. 安装

本项目用 yarn（yarn.lock）。如果 shell 里没有 `yarn`，可以用 nvm 里 Node 20 自带的：

```bash
export PATH="$HOME/.nvm/versions/node/v20.20.2/bin:$PATH"
yarn install
yarn e2e:install        # 下载 WebKit 和 Chromium
```

Playwright 需要 Node >= 20。

## 2. 配置测试账号

测试环境所有手机号的验证码固定为 `2026`。用户提供的测试账号和测试设备 ID 已作为默认值写在 `e2e/support/env.ts`（测试环境专用值），不配置也能直接跑。要换账号时用环境变量覆盖：

```bash
cp e2e/.env.example e2e/.env.local
# 编辑 e2e/.env.local
```

也可以临时设置：`E2E_PHONE=xxxxxxxx yarn e2e`。`e2e/.env.local` 已被 `.gitignore` 忽略。

| 变量 | 说明 | 默认 |
| --- | --- | --- |
| `E2E_PHONE` | 测试手机号（可不含区号）。设为 `none` 则跳过登录相关用例 | `18284853161` |
| `E2E_DIAL_CODE` | 国际区号 | `+86` |
| `E2E_COUNTRY_ISO` | 国家 ISO，用于切换国家选择器 | 区号为 `+86` 时 `CN` |
| `E2E_PASSCODE` | 验证码 | `2026` |
| `E2E_DEVICE_ID` | 页面脚本执行前写入 localStorage `fambase-device-id` 的固定设备 ID | `web-04c18b65-33fb-4feb-9e71-1ef838f366cb` |
| `E2E_BASE_URL` | 指定被测地址，设置后不启动本地 dev server | 无 |

## 3. 运行

```bash
yarn e2e                 # 全部（两个移动端项目 + 登录 setup）
yarn e2e:safari          # 只跑 iOS Safari 内核
yarn e2e:chrome          # 只跑 Android Chrome 内核
yarn e2e e2e/smoke            # 只跑某个模块目录
yarn e2e e2e/smoke/smoke.spec.ts   # 只跑某个文件
yarn e2e --headed        # 有界面模式
yarn e2e:report          # 打开 HTML 报告
```

本地开发服务器：`yarn dev` 用 `.env.development`（测试 API）。Playwright 默认使用 `http://localhost:3000`；如果已经有本项目的 `next dev` 在跑就直接复用（Next 16 同一目录只允许一个 dev server），否则自动启动一个。

## 4. 目录（按模块）

用例按模块放在 `e2e/` 下的子目录里，公共能力留在 `e2e/support/`：

```
e2e/
  setup/auth.setup.ts          登录 setup，保存登录态
  smoke/smoke.spec.ts          未登录冒烟
  login/login.spec.ts          登录
  signup/                      注册
    signup.spec.ts
    signup.ts                  注册流程的辅助函数
  badge/                       徽章
    badge-*.spec.ts
    badge.ts
    twoAccountBadge.ts
  profile/                     个人卡关系操作：加好友 / 移除好友 / Block / 举报
    profile-relations.spec.ts
    profileRelations.ts
  recharge/                    充值 / 绑卡 / 支付
    recharge.spec.ts
    bind-and-pay.spec.ts
    pay-existing-card.spec.ts
    delete-card.spec.ts
    recharge.ts
  live/                        直播：开播 / 关播 / 翻转摄像头 / 收发消息 / Paid Live
    live.spec.ts
    live.ts
    paid-live.spec.ts
    paid-live-unlock.spec.ts
    moderation.spec.ts
    moderation.ts
    live-with.spec.ts
    liveWith.ts
    live-features.spec.ts
    liveFeatures.ts
    custom-gift.spec.ts
    customGift.ts
    live-gift.spec.ts
    liveGift.ts
    paidLive.ts
  lovense/                     Lovense 扩展：入口、QR、设备/套餐配置
    lovense.spec.ts
    lovense-playback.spec.ts
    lovense.ts
  wallet/                      钱包：Send / Recharge / Withdraw / Exchange
    wallet.spec.ts
    wallet.ts
  support/                     各模块共用：fixtures、env、登录辅助
  manual/                      人工辅助登录脚本
```

新增模块时在 `e2e/` 下建同名目录，把该模块的 `*.spec.ts` 和它自己的辅助函数放进去。共用的登录、登录态、fixture 继续从 `../support/` 引用。

## 5. 用例

- `e2e/smoke/smoke.spec.ts`（未登录）
  - 移动端首页能打开
  - 登录页显示手机号登录，并可切换到扫码登录（扫码入口只在 `next dev` 下渲染；扫码页上切回手机号的按钮在 main 分支里被注释掉了）
  - 未登录访问 `/conversation` 会跳到 `/login?redirect=%2Fconversation`
- `e2e/setup/auth.setup.ts`：手机验证码登录并保存登录态到 `e2e/.auth/user.json`（登录失败会删掉旧文件）
- `e2e/login/login.spec.ts`
  - 用固定验证码 2026 手机登录成功，跳到 `/conversation`
  - 已登录访问 `/conversation` 不会跳到登录页（依赖 setup 保存的登录态；没有登录态时跳过）
- `e2e/conversation/`（会话模块，按功能分目录；除 `real/` 真实链路冒烟外，登录态和接口全部由各目录的 `support.ts` 注入 / mock，不依赖真实后端）
  - `list/`（会话列表，共用 `../support.ts`）
    - `list.spec.ts`：排序（置顶 + 最近消息倒序）、未读 / @you / 直播 / 免打扰 / 置顶角标、网页访问提示、进入会话并返回、空态
    - `filter.spec.ts`：单聊/群聊快捷筛选、高级筛选（未读 / 直播 / 我的群 / 管理员群 / 版主群 / 订单会话）、标签筛选、刷新后保留、创建我的群入口规则
    - `search.spec.ts`：群聊/好友搜索、关键字高亮、空结果提示、点击结果进入会话、取消返回
    - `actions.spec.ts`：触屏长按与右键打开操作菜单、置顶/取消置顶、删除会话二次确认与取消
  - `hall/`（会话大厅：外壳 + 消息展示 + 输入发送 + 消息操作 + 顶栏公告；`support.ts` 在列表 mock 上追加详情/历史/发送/反应/撤回/置顶端点，历史、发送与置顶公告均有状态，静默刷新不会冲掉刚发的消息或刚移除的公告）
    - `hall.spec.ts`：从列表进入单聊/群聊大厅、标题与成员数、单聊无排行入口 / 群聊有排行入口、返回列表卸载大厅、深链直接打开
    - `messages.spec.ts`：历史消息按时间升序渲染、文本类型标记、群聊按发送者展示名字、空历史不崩溃
    - `compose.spec.ts`：点击/回车发送、发送请求体（conversation_id / type / payload）、乐观上屏（发送中 → 成功）、发送失败展示失败状态与服务端错误文案、失败图标重发成功（retry=1）、回复发送（type 32 + target_msg）、空输入不请求、超长文本截断提示
    - `actions.spec.ts`：右键消息菜单项随归属变化（自己的可删不可举报 / 别人的可举报不可删）、复制到剪贴板、emoji 反应、回复上下文、提及插入 @username、删除自己消息（撤回 + 系统提示）、rule 5 删他人消息（delete 接口 + 系统提示）、反应取消（remove）与切换 emoji、有公告权限时置顶、举报弹窗打开与提交（原因 + 描述）
    - `announcement.spec.ts`：置顶公告在顶栏展示并可点击打开弹窗、owner 长按公告条移除公告（unpin + 顶栏消失）、无权限长按不出移除菜单、消息菜单设置公告后顶栏出现
    - `mentions.spec.ts`：输入 @ 打开提及选择器、按关键字筛选成员、空格关闭选择器、点击成员插入 @username、键盘上下键 + 回车选择（不触发发送）、发送请求携带 mentioned_user_ids 与 rich_text
    - `realtime.spec.ts`：socket 推送 dm 新消息即时上屏、message_relation_sync 反应同步（emoji 计数）、dm 推送撤回（原消息消失 + 系统提示）
    - `history-paging.spec.ts`：首屏只拉最新一页（pull_type=2, last_timetoken=0）、滚到顶按最旧消息 timetoken 逐页加载更早消息、has_next=false 后到顶不再请求、跨页无重复
    - `media.spec.ts`：选图弹出发送预览、上传签名（dm_image）、S3 上传目标、免费媒体发送请求体（media_list）与图片消息上屏；GIF 面板选中后发送 type 34 消息并上屏。S3 是第三方依赖，用 fetch stub 顶掉网络，签名/发送链路仍走应用真实代码（`mockHallMedia`）
    - 暂不覆盖：视频发送、群详情侧栏、付费媒体解锁
  - `real/real-send.spec.ts`：群聊真实发送冒烟。用已保存登录态进真实测试群发带时间戳的文本消息，校验发送请求、服务端响应与上屏状态；需在 `e2e/.env.local` 配置 `E2E_REAL_GROUP_ID`（测试群 ID），没配或没登录态时跳过。消息会真实留在群里
  - `real/real-list.spec.ts`：会话列表真实加载冒烟。真实列表有数据、测试群在列、点击进入群聊；前置同上
  - `real/real-paid-media.spec.ts`：付费媒体真实发送冒烟。选 1 张图后 Who can see 选付费礼物（礼物随机选一个）发送锁定媒体，校验消息上屏；需群主账号且群已开启付费媒体，否则跳过。锁定媒体会真实留在群里
- `e2e/live/live.spec.ts`
  - 群主用 Web Camera 开播；预览页和直播中都能点 Flip 翻转摄像头
  - 成员和主播在直播间互发消息，双方都能看到
  - 关播弹窗 Cancel 不结束，End Now 才进入结束页
  - 只在 `mobile-chrome` 跑：需要 Chromium 假摄像头/麦克风和两个测试账号；群里已有直播时跳过
- `e2e/live/paid-live.spec.ts`
  - 主播在预览页开启 Paid Live，选礼物门票并设置 10s Preview 后开播
  - 观众进入付费直播间先走 Preview，到期后仍需要付费解锁（只验证入口，不点 Unlock，不真实扣金币）
  - 主播直播中关闭 Paid Live，观众解除门禁进入直播间
  - 成员号若达到等级免费进入门槛会跳过门禁断言
- `e2e/live/paid-live-unlock.spec.ts`
  - mock `send_ticket` 成功：点 Unlock Live 后付费门禁消失
  - mock `send_ticket` 返回 6301：点 Unlock Live 后弹出充值弹窗，门禁仍保留
  - 开播和门禁是真实链路，只有解锁接口被 mock，不扣金币、不走充值
- `e2e/live/moderation.spec.ts`
  - 消息管理：设置公告、移除公告、二次确认删除消息
  - 人员管理：从 Viewers 打开成员卡，确认后将成员踢出直播间
  - 真实开播/进房/发消息，管理接口用 mock 捕获 payload，不真实改群数据
- `e2e/profile/profile-relations.spec.ts`
  - 加好友后关系按钮变成请求已发送，校验 `friend/add` payload
  - 移除好友后关系按钮回到非好友，校验 `friend/remove` payload
  - Block/Unblock 互切并校验 `block` / `unblock` payload
  - 举报选择原因、填写描述后提交，校验 `report/user` payload 和成功页
  - 单账号 + mock API，不真实改好友/拉黑/举报数据
- `e2e/recharge/`
  - 固定使用 Waffo 测试卡 `5555 5555 5555 4444`（有效期 12/30，CVC 100）
  - 同一张卡只能绑一个账号；绑卡/支付类用例前后都清理当前账号的卡片，结束后不留卡
  - `bind-and-pay.spec.ts`：未绑卡账号真实绑卡并支付
  - `pay-existing-card.spec.ts`：先准备固定卡，再验证已有卡支付
  - `delete-card.spec.ts`：自绑卡后从 `/me/cards` 删除
  - `recharge.spec.ts`：验证充值页、绑卡表单和支付入口；只打开表单，不提交绑卡
- `e2e/wallet/wallet.spec.ts`
  - Send to Friend：选好友、填金额、提交后进入成功页并刷新金币余额
  - Recharge：选套餐后用卡支付，校验 `pay_with_card` payload
  - Withdraw：PayPal 表单提交并显示成功结果
  - Exchange Coins：选择产品兑换，校验 `balance_recharge` payload 和余额更新
  - 全部 mock mutation，不真实转账/充值/提现/兑换
- `e2e/live/live-with.spec.ts`
  - 举手 → 主播邀请 → 成员接受 → 主播把成员移回观众
  - Viewers 个人卡直邀 → 成员接受 → 成员主动下麦
  - 真实双账号 + 真实 socket；业务 DOM 新增 `data-e2e-*` 标记定位连麦控件
- `e2e/live/live-features.spec.ts`
  - 预览页设置水印并回显
  - 直播中切换钻石显隐，校验 `settings/update` payload
  - 直播中修改标题，校验 payload 和再次打开回显
  - 直播中创建并删除投票，真实调用 `poll/create` / `poll/delete`，并验证观众端 banner 同步出现/消失
  - 直播中创建、编辑、删除目标，真实调用 goal create/update/delete，并验证观众端 banner 同步更新/消失
  - 新入口/弹窗/input/button/banner 均使用业务 DOM 的 `data-e2e-*` 标记
- `e2e/live/custom-gift.spec.ts`
  - 预览页创建自定义礼物，真实调用 `custom_gift/create`，图片上传用 mock
  - 开播后开启自定义礼物，观众礼物面板通过真实 `custom_gift/list` 出现 Exclusive tab 和自定义礼物
  - 观众真实调用 `custom_gift/send`，校验成功响应和 payload，会真实扣金币
  - 成员余额不足时先走 Waffo 沙箱小额充值
  - 用例末尾真实删除创建的礼物，避免污染测试账号
- `e2e/live/live-gift.spec.ts`
  - 真实双账号开播/进房，观众真实送普通礼物，校验 `send_gift` payload、余额扣减和礼物消息
  - 送礼后重新打开贡献榜，校验成员 diamonds 增加
  - 核心 API 全真实；只新增 `data-e2e-*` 定位礼物入口、面板、余额、礼物消息和贡献榜
- `e2e/lovense/lovense.spec.ts`
  - `Extensions` 入口按 `live_extension_function_enable` 显隐
  - QR → 选择设备 → 选择套餐 → 管理弹窗的完整配置闭环，并校验 `device_list` / `package_id` payload
  - 设备开关保存失败时回滚并提示
  - 用假 `window.LovenseBasicSdk` + mock API，不连 Lovense App/真设备、不验证震动
- `e2e/lovense/lovense-playback.spec.ts`
  - mock live detail 的 `extension_progress`，验证观众端 Lovense 播放卡片、`+1` 队列和倒计时递减
  - mock 会话直播入口、join 和 live detail，不需要真实开播，不连 Lovense App/真设备

登录流程（`e2e/support/login.ts`）：先点「Send Code」；如果被 Turnstile 挡住，就不再发码，直接填验证码提交。前端「Next」按钮在发码成功前是禁用的，但提交处理函数不检查是否发过码，所以测试里会在 DOM 上去掉 disabled 再用 `form.requestSubmit` 触发提交（只改测试浏览器的 DOM）。

需要登录态的新用例可以这样复用保存的登录态：

```ts
import { AUTH_FILE, hasSavedAuthState } from '../support/env'

test.use({ storageState: AUTH_FILE })
test.beforeEach(() => {
  test.skip(!hasSavedAuthState(), '没有已保存的登录态，请先配置 E2E_PHONE 跑 setup')
})
```

注意：`storageState` 只保存 cookie 和 localStorage，不保存 sessionStorage。

## 6. 测试里的默认处理

- **年龄确认弹窗**：所有用例默认在页面脚本执行前写入 `sessionStorage['fambase-age-verified'] = 'true'` 来跳过（见 `e2e/support/fixtures.ts`），不改应用代码。要专门测年龄弹窗时加 `test.use({ skipAgeGate: false })`。
- **添加到主屏幕 / 安装 App 弹窗**：移动端打开 `/`、`/login` 约 0.8 秒后会弹出，默认写入 `localStorage['a2hs_prompt_last_shown_ts'] = 当前时间` 抑制它。可用 `test.use({ suppressInstallPrompt: false })` 关闭。
- **固定设备 ID**：所有用例默认在页面脚本执行前把 localStorage `fambase-device-id` 设为测试设备 ID。应用读取设备 ID 时 localStorage 优先于 IndexedDB（`lib/utils/device.ts`），请求头 `X-FM-DI` 会带上它。
- **登录态种子（会话模块）**：`e2e/conversation/support.ts` 在页面脚本执行前把 zustand persist blob（`fambase-auth-storage`，含 token 和 user.id）写入 localStorage，不经过登录接口；接口用 `page.route('**/api/fapi/**')` 全部 mock，固定会话/标签/好友数据。
- **dev 浮层默认隐藏**：`next dev` 在左上角渲染 `nextjs-portal`（dev tools 按钮），vConsole（`NEXT_PUBLIC_API_ENV=development`，右下角绿色浮球）也会加载，两者都会拦截 pointer 事件、盖住返回 / 发送按钮。`e2e/support/fixtures.ts` 在页面脚本执行前注入 CSS 隐藏它们，所有用例默认生效。
- **应用 socket 默认不连真实后端**：应用会连 `venus_app_socket`（真实测试环境），连上后推送 / 同步的会话数据会把全 mock 用例的数据冲掉。fixtures 用 `page.routeWebSocket` 拦截：页面侧 socket 保持 open 并完成 Socket.IO 握手（Engine.IO open + 默认命名空间 CONNECT ack），但不连服务端、不下发业务消息。
- **`e2eSocket` fixture（实时消息用例）**：`push(event, payload)` 通过伪造的 socket 向页面下发 `42["event", payload]` 帧（如 `dm`、`message_relation_sync`），`isConnected()` 用于等握手完成。推送前先 `expect.poll(() => e2eSocket.isConnected()).toBe(true)`。
- **操作菜单用真实右键打开**：`dispatchEvent('contextmenu')` 构造的是无坐标的普通 Event，菜单位置会落到 (0,0)；`openSessionActionMenu` 用 `click({ button: 'right' })` 发真实鼠标事件。
- **IP 白名单**：`lib/utils/ipAllowlist.ts` 在 `NODE_ENV=development` 时不启用，本地 `next dev` 不受影响。

## 7. 失败排查

失败时会保留截图、trace 和视频，位于 `e2e/.results/<用例名>/`：

```bash
npx playwright show-trace e2e/.results/<用例名>/trace.zip
```

## 8. 已知限制：Cloudflare Turnstile

登录页点「Send Code」时会先做 Cloudflare Turnstile 人机校验。在 Playwright 自动化浏览器里，Turnstile 会弹出「Verify you are human」人工勾选，自动化无法通过，所以 `send_passcode` 请求发不出去，「Next」按钮也就一直是禁用状态（前端要求发送成功后才能提交）。

用固定设备 ID + 测试手机号 +86 18284853161 实测（2026-12-09）：

- 点「Send Code」：两个移动端内核里 Turnstile 仍然弹出人工勾选，`send_passcode` 没有发出。固定设备 ID 不能绕过 Turnstile（Turnstile 是 Cloudflare 在浏览器端判断的，和我们后端的设备 ID 无关）。
- 不点 Send Code、直接填 2026 提交：登录接口返回 HTTP 400 `code 1119 Incorrect verification code.`，没有登录成功。看起来后端要求先成功发过验证码。

所以目前登录 setup 和登录用例无法通过。setup 会跳过并写明原因；登录用例会失败，用来标明登录链路目前还没打通。

## 9. 人工辅助登录（有界面浏览器）

Cloudflare Turnstile 在自动化浏览器里会要求人工勾选，所以提供一个有界面的流程，由人手动通过验证，脚本负责其余步骤：

```bash
yarn e2e:manual-login
# 或 node e2e/manual/manual-login.mjs
```

脚本会：
1. 打开有界面的浏览器
2. 页面脚本执行前固定 `localStorage fambase-device-id`，跳过年龄弹窗，抑制安装 App 弹窗

浏览器：用 Playwright `channel: 'chrome'` 启动用户 Mac 上安装的 Google Chrome，`ignoreDefaultArgs: ['--enable-automation']` 去掉自动化标记，并加 `--disable-blink-features=AutomationControlled`。profile 用单独的 `e2e/.manual-profile-chrome`（已 gitignore），不用用户日常 Chrome 的资料。启动后会把浏览器版本和 `navigator.webdriver` 写到 `e2e/.auth/manual-login-browser.json`。
3. 打开 `/login`，选 +86，填测试手机号，点 Send Code
4. 停下等你手动点击 Cloudflare「Verify you are human」勾选框（脚本不会自动处理 Turnstile）
5. 检测到发码成功（出现倒计时 / Resend Code，或 send_passcode 成功响应）后，自动填验证码 2026，点 Next
6. 登录成功后保存登录态到 `e2e/.auth/user.json`

状态文件：`e2e/.auth/manual-login-status.json`，日志：`e2e/.auth/manual-login.log`。

| state | 含义 |
| --- | --- |
| `starting` | 启动中 |
| `waiting_human_verification` | 已点 Send Code，等你完成人工验证 |
| `code_sent` | 发码成功，正在自动填验证码提交 |
| `logged_in_saved` | 登录成功，登录态已保存 |
| `login_failed` | 提交后没有登录成功 |
| `timeout` | 等待人工验证超时（默认 60 分钟，`E2E_MANUAL_WAIT_MINUTES` 可改） |
| `browser_closed` | 浏览器被关闭 |

完成后浏览器默认保持打开；在终端 Ctrl+C 或关闭窗口即可结束（`E2E_KEEP_OPEN=0` 则保存后自动关闭）。
