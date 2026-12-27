# 工作台整合会议记录功能 · 可行方案调研

- 日期：2026-12-25
- 调研档位：`deep`
- 时效窗口：官方文档以 2025–2026 年版本为主，旧资料已标注日期
- 关联上下文：`D:\ZZZproject\AI Workbench`（Electron 33 本地桌面工作台，无前端框架、无构建；数据存 `workbench-data.json`；已有日历模块 `src/modules/calendar/`，顶层 `data.meetings` 已支持手动会议记录（标题/类型 video|offline/起止/地点/参会人文本/关联项目/纪要）与全局 `data.todos`；无任何联网代码，依赖仅 electron）

## 约束更新（2026-12-26 用户确认）与方案收敛

用户已确认三个硬约束：**① 飞书管理员配合"做不到"；② 公司腾讯会议不是企业版/商业版；③ 必须拿到实际入会名单**。

### 影响

- 方案 C（飞书官方事件/妙记 API）、D（腾讯会议 API/Webhook）、E 全部出局：没有管理员就没有公司租户的自建应用，没有商业版/企业版就没有腾讯会议 API 与 Webhook。飞书个人租户建的应用也收不到公司租户会议事件。
- 结论从"官方接口补参会人"切换为：**实际入会名单只能来自会议平台自己产出的会后资料，由工作台半自动导入**；时间起止继续由本地探测自动完成。

### 仍可获得「实际入会名单」的两条真实通道（均为半自动）

| 通道 | 覆盖 | 名单内容 | 前置条件 | 证据 |
| --- | --- | --- | --- | --- |
| **飞书智能纪要文档**（会后推送给参会人，一键复制全文给工作台解析） | 飞书会议 + **飞书 1v1 视频电话**（文档推送到一对一聊天） | 会议主题、会议时间、**参会人名单**、AI 要点与待办 | 会中有人开启了「AI 总结」或「录制」（开启者可为组织者或参会人；主持人可设"仅主持人可开关"） | [在视频会议中使用智能纪要](https://www.feishu.cn/hc/zh-CN/articles/244959839578)（官方，含"会议信息…参会人"版式与"一对一通话推送至一对一聊天框"） |
| **腾讯会议参会成员导出/详情** | 腾讯会议 | Excel：用户名称（入会昵称）、首次入会、最后退会、入会次数、累计参会时长、身份；界面「已参会」名单 | 导出**仅限会议创建者**（免费版可用）；官网个人中心仅保留最近 30 天；非创建者只能看详情界面或找创建者导出（普通参会者能否看到完整"已参会"名单未核实） | [导出参会成员](https://meeting.tencent.com/support-version-detail/335/index.html)（官方，含"仅支持导出您创建的会议"）、[历史会议](https://meeting.tencent.com/support/topic/1796) |
| 飞书组织者导出（补充） | 飞书会议 | 参会人统计 Excel（姓名/部门/入离会/时长） | 仅会议组织者，且**企业管理员需在后台开启「允许组织者导出会议数据」**——按约束 ① 大概率不可用，只作旁支 | [导出参会人数据](https://www.feishu.cn/hc/zh-CN/articles/568596489194) |

### 收敛后的推荐方案

**主方案：「本地自动计时 + 会中速记/点名 + 会后名单导入」**
1. 本地探测判会议平台与起止（飞书会议 / 飞书视频电话 / 腾讯会议 通吃，零授权），结束弹收尾卡。
2. 参会人按可用性依次取：会后粘贴/导入真实名单（飞书智能纪要文本、腾讯会议导出表/详情名单）→ 会中速记浮窗随时粘贴或点选成员面板名单 → 常用参会人快选兜底；每条都标注来源（平台产物 / 手动）。
3. 会中速记与挂到会议的待办在收尾卡合并进纪要正文；日历按现有 `data.meetings` 派生展示即可。

**次方案（零会后资料依赖）：「会中一键点名 + 本地计时」**
- 全局快捷键速记浮窗内置参会人输入框，会中把成员面板名单粘贴进来或点选；所有平台与线下会议一致可用，不受"是否开录制/AI 总结"影响。

**降级视图（不满足"实际名单"，只用于没拿到资料的空档）**：先按日历邀请人/上次同会议名单生成"候选"，界面明确标注"非实际入会"，待用户导入真实名单后覆盖。

### 新增工程与实测点

- 新增纯函数模块便于单测：`lib/meeting-import.js`（解析飞书智能纪要「会议信息/参会人」文本、名单粘贴文本、腾讯会议导出表）、`lib/meeting-detect.js`（本地探测）。腾讯导出是 `.xlsx`：要么引导另存 CSV，要么内置极简 xlsx 读取（zip 中央目录 + `zlib` + XML），不引重依赖。
- 数据字段：`meetings[].attendeesSource`（`feishu-note | tencent-export | paste | manual`）、`attendeesDetail[{name,joinAt,leaveAt,duration,role}]`、`source/platform`、`meetingLog[]`；`todos[].meetingId` 沿用。
- 需真机验证：飞书智能纪要里的"参会人"是否=实际入会者（是否混入未入会的邀请人）；腾讯会议非创建者能否在会议详情看到完整"已参会"名单；飞书智能纪要未开 AI 总结/录制时是否有替代名单界面。

## 参会人截图识别可行性（2026-12-26 追加，约束再确认后）

用户补充：**① 参会较多（多为参会者，不是会议创建者）；② 会中无法自行开启飞书 AI 总结/录制**。这意味着腾讯会议"创建者导出"与飞书"智能纪要文档"两条名单通道都不可用——**会议成员面板截图 + 本地 OCR 成为拿到实际入会名单的唯一现实手段**。

### 结论：可行，定位为「截图识别 → 可编辑确认」，不能做成无人确认的自动写入

同一架构已有公开落地先例：Electron 应用用 `desktopCapturer` 按显示器全分辨率截屏 → 覆盖层框选区域 → Windows 端经 PowerShell 调 `Windows.Media.Ocr` 识别 → 去掉中日韩字符间多余空格（[openprogram 截图设计](https://openprogram.io/docs/reference/design/ui/desktop/screenshots.zh.html)，2026-12-25 更新）。

### 推荐实现链路

1. **触发**：会议被本地探测识别为进行中时，侧边浮条出现「识别参会人」按钮（或全局快捷键）；用户打开会议客户端的成员/参会人面板。
2. **截屏与框选**：`desktopCapturer.getSources({types:['screen'], thumbnailSize: 显示器像素尺寸})` 按 `display_id` 取全分辨率位图（[Electron desktopCapturer](https://www.electronjs.org/docs/latest/api/desktop-capturer)）→ 全屏覆盖层暗化 → 拖拽框选成员列表区域 → 裁剪出 PNG。Windows 无需 macOS 那种屏幕录制授权。
3. **本地 OCR（两种引擎，按可用性降级）**：
   - **首选：系统自带 `Windows.Media.Ocr`**，PowerShell 5.1 桥接调用（WinRT 类型投影 + 异步转同步 + 显式 UTF-8 输出），零依赖、离线、不增包体；中文版 Windows 通常已预装 zh-CN OCR 语言包，`OcrEngine.AvailableRecognizerLanguages` 可自检，缺失时提示去"设置→语言→中文(简体)→语言选项→光学字符识别"安装（[OcrEngine 类](https://learn.microsoft.com/zh-cn/uwp/api/windows.media.ocr.ocrengine)）。已知坑：逐字返回会在汉字间加空格需清洗；字高过小识别差，小图应先放大 2 倍再送识别（[实践记录](https://blog.csdn.net/g18003312270/article/details/167589665)）。
   - **兜底：内置 `tesseract.js`**（自托管 `worker.min.js`、`tesseract-core-simd-lstm.wasm.js`、`tessdata_best` 的 `chi_sim`≈12.5MB + `eng`≈14.7MB，fast 档 chi_sim 仅 2.4MB 但小字精度明显更低；运行时 `workerPath/corePath/langPath` 必须指本地，避免默认 CDN 请求）（[自托管脚本与体积说明](https://gitee.com/flying-with-swords/money-time-ledger/raw/main/scripts/fetch-tessdata.mjs)）。不推荐云 OCR：同事姓名属个人信息、且要外发截图。
4. **文本清洗**（纯函数可单测）：按 OCR 行切分 → 去掉标签「（我）/主持人/联席主持人/外部/未入会/访客/匿名」→ 丢掉表头「参会人/全部(N)/会议中(N)/未入会/建议参会/搜索」→ 去 CJK 间空格 → 姓名规范化去重 → 与已有名单合并，输出「新增 N 人 / 已存在 M 人」。
5. **人工确认**：弹出可编辑勾选清单（✓ 入名单 / ✗ 忽略 / 改名），确认后才写入 `meetings[].attendees`（并记 `attendeesSource: 'screenshot-ocr'`）。**绝不静默落盘**。
6. **多次抓取合并**：成员多时面板要滚动，每次抓一屏，按姓名去重追加，直到用户点「完成」。

### 准确度与关键风险

| 风险 | 说明 | 对策 |
| --- | --- | --- |
| 区域包含非名单内容 | 腾讯会议成员面板有「会议中(N) / 未入会」两个分区，误选会把未入会者 OCR 进来；飞书有「全部 / 建议参会」和"外部"标签 | 框选前提示"只框会议中/全部列表"；OCR 若检测到"未入会/建议参会"表头就警示，用户可在确认清单里剔除 |
| 生僻字/英文名误识 | UI 字体小（12–14px）、深色主题、125% 缩放都会掉准确率 | 裁剪区域 2x 放大后识别；强制人工确认；确认时可直接改名；对已有同事姓名不做模糊合并（避免把 A 识成 B 后静默替换） |
| 重复抓取重复人 | 同一人多次出现、同名不同人 | 规范化后精确匹配去重 + 同名提示手动区分；不自动跨次合并相似名 |
| 拿不到入会/离会时间 | 成员面板通常只显示姓名/角色 | 本轮目标只是"实际入会名单"；时间仍由本地探测给会议起止；若要个人入离会时间只能靠创建者导出/平台产物（当前不可用） |
| 参会人被主控限制 | 若主持人限制了参会者查看成员列表（未核实两家是否可限） | 保留速记浮窗手动粘贴/点选兜底 |
| 工程边界 | `main.js` 471/500 行；截图/覆盖层/OCR 桥/清洗都要拆文件；PowerShell 脚本随包放 asar 外资源目录（`scripts/pack.js` 白名单） | `lib/meeting-ocr.js`（桥接+超时+编码）、`lib/meeting-parse.js`（清洗/去重纯函数）、`src/modules/calendar/attendee-ocr.js`（覆盖层+确认弹窗）；临时截图仅存内存/temp 且用后即删 |

### 工作量与最小验证

- 最小验证（半天）：拿用户实际的飞书会议、腾讯会议成员面板截图各 2 张（浅色/深色、100%/125% 缩放），先用 PowerShell + `Windows.Media.Ocr` 跑一遍看人名识别率；再决定是否需要 tesseract 兜底或 2x 放大预处理。
- 预计实现：截图覆盖层 + OCR 桥 + 清洗 + 确认弹窗约 2–3 天（不含本地会议探测）；先做独立「识别参会人」按钮验证，再接会议流程。

## 顶层结论

1. **没有任何单一方案能在「不需要 IT 管理员」的条件下，对飞书会议、飞书视频电话、腾讯会议三种线上会议都自动拿到「时间 + 参会人」**。时间起止可以靠本地桌面探测通吃三端；参会人名单只存在厂商云端，只能走官方接口——飞书可行但要在公司租户建自建应用并经管理员审批，腾讯会议只对商业版/企业版/教育版组织开放。
2. 推荐**分层组合**而非押注单一平台：**本地探测负责所有平台的时间起止**（通吃三端包括飞书视频电话）+ **飞书官方事件负责参会人（可选增强）** + **全局快捷键速记负责会中记录**；腾讯会议官方 API 只作为"公司恰好有企业版且管理员配合"时的可选连接器。
3. 无论选哪条外部通道，**「会中速记 → 待办自动挂到会议 → 结束后生成纪要 → 日历可见 → 线下会议手动补录」**这一整套都是工作台内部纯本地功能，零平台授权，应作为第一阶段先落地。

## 非显而易见的发现

- **飞书 VC 事件有三套，覆盖范围完全不同，最容易踩错**：
  - `vc.meeting.meeting_started_v1 / meeting_ended_v1 / join_meeting_v1 / leave_meeting_v1` 等：文档明确写「**仅通过 Open API 预约的会议会产生此类事件**」，日常会议收不到（[会议结束事件](https://open.feishu.cn/document/server-docs/vc-v1/meeting/events/meeting_ended?lang=zh-CN)，更新 2026-07-30）。
  - `vc.meeting.all_meeting_started_v1 / all_meeting_ended_v1`：企业内**所有**会议开始/结束，字段含 topic、start_time、end_time、host_user、owner、meeting_source、calendar_event_id，权限 `vc:meeting.all_meeting:readonly`（全企业级，管理员审批阻力最大）（[企业会议结束](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/reference/vc-v1/meeting/events/all_meeting_ended)，更新 2026-03-26）。
  - `vc.meeting.participant_meeting_ended_v1`：**当前用户参与的会议结束**，需先用 user_access_token 调「订阅会议变更事件」`POST /open-apis/vc/v1/meetings/subscription` 指定该事件类型，再在应用里配置事件订阅（[订阅会议变更事件](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/reference/vc-v1/meeting/subscription)、[Participant Meeting Ended](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/reference/vc-v1/meeting/events/participant_meeting_ended)）。这是**个人参与视角、权限最小**的一条，lark-cli 源码显示 scope 为 `vc:meeting.meetingevent:read`、只支持用户身份（[lark-cli PR #1113](https://github.com/larksuite/cli/pull/1113)，2026-05）。
- **飞书事件体不带参会人**：`all_meeting_ended` / `participant_meeting_ended` 只有会议 ID、主题、起止时间。参会人要二次调 `GET /open-apis/vc/v1/meetings/:meeting_id?with_participants=true`，返回参会人 `id（open_id）+ 首次入会/最终离会/在会时长/是否主持人/是否外部`，**且「只能获取归属于自己的会议，支持最近 90 天」**；返回体里是 `open_id` 不是姓名，要显示中文名需再走通讯录/用户接口（额外权限）。另有 `GET /vc/v1/participant_list` 返回 `participant_name + 入会/离会时间`，但历史权限已不可申请、新权限只支持 user_access_token（[获取会议详情](https://open.feishu.cn/document/server-docs/vc-v1/meeting/get?lang=zh-CN)、[查询参会人明细](https://open.feishu.cn/document/server-docs/vc-v1/meeting-room-data/get-2?lang=zh-CN)）。
- **飞书长连接（WebSocket）接收事件不需要公网 IP/域名**，只需运行环境能访问公网；但**仅支持企业自建应用**、3 秒内处理完、每应用最多 50 连接、**集群模式不广播（同一应用多客户端只有随机一个收到）**，且本地客户端在线时才能在后台保存该订阅方式（[使用长连接接收事件](https://open.feishu.cn/document/server-docs/event-subscription-guide/event-subscription-configure-/request-url-configuration-case)，更新 2024-03）。桌面应用内嵌 App Secret 存在泄露面，企业安全未必放行。
- **飞书个人版自建应用可免审发布，但拿不到公司租户的会议**：2023-09-19 更新日志写明「飞书个人用户创建的自建应用均可免审发布（权限申请后即可开通）」（[更新日志](https://open.feishu.cn/changelog?abilityType=Tool&lang=zh-CN)）；公司租户内则「发布需企业管理员审核 + 可用范围生效」（[配置应用可用范围](https://open.feishu.cn/document/develop-process/test-and-release-app/availability?lang=zh-CN)），事件订阅同样要等管理员审核通过才生效（[添加事件](https://open.feishu.cn/document/server-docs/event-subscription-guide/event-subscription-configure-/subscription-event-case)）。两者是不同租户，个人应用收不到公司会议事件。
- **飞书有开放接口可以把智能纪要拉回来**：`GET /open-apis/minutes/v1/minutes/:minute_token/artifacts` 返回 `summary / minute_chapters / minute_todos（content + assignees）`，权限 `minutes:minutes.artifacts:read`；会议详情 `query_mode=1` 可拿 `note_id / note_doc_token / verbatim_doc_token`（[获取妙记 AI 产物](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/minutes-v1/minute/artifacts)、[获取会议详情](https://open.feishu.cn/document/server-docs/vc-v1/meeting/get?lang=zh-CN)）。前提是会中有人开了录制或 AI 总结，且租户版本支持（一线标准版不支持录制生成妙记）。
- **腾讯会议的 API/Webhook 门槛是版本而不是技术**：免费版（个人/组织）对 REST API 全部不支持调用；自建应用接入与消息事件订阅在购买**商业版/教育版/企业版**后自动开通，只由企业管理员在后台配置，密钥为 AK/SK；个人版、免费组织不能创建自建应用（[前提条件](https://cloud.tencent.com/document/product/1156/51253)、[腾讯会议开放平台文档 PDF](https://main.qcloudimg.com/raw/document/product/pdf/1095_42406_cn.pdf)、[使用 Webhook](https://meeting.tencent.com/support/topic/589)）。`获取参会成员明细` 能返回 `user_name（Base64）/ 入离会 / 角色`（[获取参会成员明细](https://www.cloud.tencent.com/document/product/554/42701)，更新 2026-09-18），但前提仍是过版本门槛。Webhook 配置时腾讯要先 `GET <URL>?check_str=...` 校验、事件 5 秒内响应、失败按 1/3/6 分钟重试 3 次，回调地址必须对外可达且不能带参数/重定向（[配置事件订阅](https://cloud.tencent.com/document/api/1095/51605)）。频控自建应用默认 300 次/分/应用，不是瓶颈（[接口频控说明](https://www.cloud.tencent.com/document/product/240/105276)）。
- **飞书「视频电话（1v1 通话）」大概率不属于 VC 事件域**：官方帮助中心把单人通话与即时会议列为不同入口，单人通话邀请第三人后才"自动转变为视频会议"（[发起或加入通话与视频会议](https://www.feishu.cn/hc/zh-CN/articles/360035059834)）；VC 事件文档没有任何 1v1 通话事件，事件字段 `meeting_source` 也只列日程/即时/面试/开放平台/其他。**无官方明文，必须实测**；这意味着**本地探测是覆盖飞书视频电话的必需品**。
- **本地探测的可靠主信号是音频会话占用，而不是进程常驻**：飞书/腾讯会议/企业微信均开机托盘常驻，仅判进程会永远"开会中"。Windows Core Audio（`IAudioSessionManager2 → IAudioSessionControl2::GetProcessId`）可定位"当前占用麦克风的进程"，只在 `AudioSessionStateActive` 时判定；社区实现经验是连续 2 次 active 才判开始、连续 4 次（约 10s）不活跃或进程退出才判结束、**静音不释放 capture 会话所以不能凭静音判结束**（[flit meeting-detection.md](https://github.com/motivated2die/flit/blob/main/docs/research/meeting-detection.md)，2026-11）。降级信号是注册表 `HKCU\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone\NonPackaged\<exe>` 的 `LastUsedTimeStop=0` 表示在用、`LastUsedTimeStart` 为开始时间（[Windows 取证说明](https://www.windowsforensics.app/en/artifacts/capability-access-manager)；[PowerShell 示例](https://gist.github.com/argctl/aaa45de8d462606e3ed67d525fbfca56)），零编译但每个应用只保留最近一次会话、异常退出可能残留 0。
- **腾讯会议窗口规则有开源可参考，飞书没有公开规则**：腾讯会议进程 `wemeetapp.exe` / `wwmapp.exe`，会议窗口类名含 `Meeting`/`Qt`（如 `Qt5158QWindowIcon`）+ 尺寸 ≥500×350 + 排除主界面标题；企业微信会议 `WXWork.exe` 类名 `Meeting*`/`Qt*`（[obs-meeting-guard](https://github.com/2LC16/obs-meeting-guard/)，2026）。飞书主进程 `Feishu.exe`（国内）/`Lark.exe`（海外），但会议窗口类名/标题无公开资料，需真机采样，置信度低。
- **腾讯会议本地录制默认目录** `C:\Users\<用户>\Documents\TencentMeeting\` 可作"刚结束"的辅助信号（[腾讯会议 FAQ](https://www.cloud.tencent.com/document/product/877/41253)，较旧），但文件名规则未核实、且只有开了本地录制才有，只能辅助不能当主信号。

## 方案对比

| 方案 | 覆盖范围 | 自动记时间 | 自动记参会人 | 前置条件 | 实现成本 / 主要风险 |
| --- | --- | --- | --- | --- | --- |
| **A. 半自动基准**（手动/快捷键计时 + 日历提醒 + 收尾卡） | 三端线上 + 线下 | 手动一键起止或按日程预填 | 手动/上次同会议复用 | 无任何平台授权 | 低。零误判；但依赖人记得按键 |
| **B. 本地探测 + 速记**（推荐主干） | 三端线上 + 线下兜底 | 自动（音频会话占用判起止） | 否：只能给"日历邀请人/上次同主题参会人"候选，需补全 | 无平台授权；Windows 10+ | 中。需 native helper 或 `mic_occupying` 类包；误报（语音消息/听写/微信语音）需白名单+二次确认；飞书窗口规则待采样 |
| **C. 飞书官方事件直连**（增强） | 飞书会议（日常/即时/日程预约）；视频电话大概率不覆盖 | 自动，精确 | 自动（会议详情 API + 通讯录解析姓名） | 公司飞书租户建企业自建应用；管理员审批 `vc:meeting.meetingevent:read`（`all_meeting` 更全但审批更难）+ 发布版本可用范围；本机常驻长连接客户端 | 中高。审批、OAuth token 刷新、长连接 3 秒应答/幂等/单客户端限制、App Secret 本机存放安全顾虑 |
| **D. 腾讯会议官方 API/Webhook** | 腾讯会议 | 自动 | 自动（参会成员明细） | 公司腾讯会议须为企业版/商业版/教育版；管理员配置自建应用 + 公网回调或轮询已结束会议列表 | 高，且对普通成员不可得。不建议作为默认方案，只做成"有 AK/SK 才可填"的可选连接器 |
| **E. 飞书妙记/日历增强**（依附 C 的 OAuth） | 飞书 | — | 日程参会人预填；妙记 AI 纪要待办回填 | C 的应用 + 额外 scope（`calendar:calendar:readonly`、`minutes:minutes.artifacts:read`） | 中。录制/AI 总结未开时无产物；AI 用量超免费额度需购买 |

### 推荐组合（务实排序）

1. **先做本地闭环（不依赖任何平台）**：会议工作流改造 → 全局快捷键速记浮窗 → 会中待办挂会议 → 收尾卡生成纪要 → 日历展示 → 线下会议手动记录强化。
2. **默认自动探测选 B**：先用注册表 ConsentStore 轮询做 MVP（零编译），效果可接受再上 Core Audio 音频会话 helper 提升准确率与进程定位；探测到后**只弹提示"检测到飞书会议，开始记录？"**，不静默自动创建（对齐 Granola / SeaMeet 的产品做法，避免误报与隐私争议）。
3. **能过管理员审批再上 C**：飞书会议自动参会人 + 可选 E 拉妙记 AI 待办；腾讯会议若公司恰好有企业版且管理员愿意配合，再填 AK/SK 走轮询，否则继续用 B 覆盖。

## 本地闭环设计要点（纯工作台内，随任一方案生效）

- `data.meetings[]` 在现有字段（`title/type/start/end/place/attendees/projectId/notes`）上新增：`source`（`manual|local-detect|feishu-api|tencent-api`）、`platform`（`feishu-meeting|feishu-call|tencent-meeting|offline|other`）、`status`（`active|ended`）、`externalId`（飞书 meeting_id 等，用于去重）、`meetingLog[]`（`{at, kind:'note'|'todo'|'decision', text, todoId?}`）。
- `data.todos[]` 新增可选 `meetingId`：会议 `status=active` 期间通过托盘悬停面板或速记快捷键新增的待办自动打标；不进 `validateShape`，旧数据缺省无此字段。
- 会议结束时：弹出"会议收尾卡"（预填时间、时长、平台、参会人草稿），把 `meetingLog` 按时间排序拼为纪要正文，末尾插入 `## 会议待办` 清单（来自挂 meetingId 的待办，勾选状态同步）；未写内容则置"待写纪要"，沿用日历现有 `notes/pending-notes` 状态。
- 日历：`calendar-model.js` 已从 `data.meetings` 派生事件，只需给自动记录的会议加来源徽标（飞书/腾讯/本地/手动）并按 `status=active` 显示"进行中"。
- 线下会议：日历页「+ 添加会议」选"线下会议"即现有弹窗；补一个"开始计时/结束"快捷按钮与"从上次会议复制参会人"即可。
- 工程约束：`main.js` 现 471 行（项目约定上限 500），新能力必须拆 `lib/meeting-detect.js`、`lib/feishu-bridge.js` 等并在 `preload.js` 加最小 IPC；无构建链，接入飞书官方 SDK 需评估 `node_modules` 随包与 `scripts/pack.js` 的 IGNORE/白名单；native helper 还需考虑杀软误报。

## 生产级约束、口径风险与边界

- **口径**：日程"邀请人" ≠ 实际"入会人"；只有平台 API 返回的参会明细才是真实入会名单。B 方案在会议结束前只能提供候选，无法自动得知谁真的进了会。
- **飞书参会人姓名**：会议详情返回的是用户 ID，不是名字，需通讯录读取权限并单独解析；不申请该权限时工作台只能显示"外部参会人/用户 ID"或由用户补全。
- **飞书事件重复投递**：开放平台为至少一次投递，且有 15s/5min/1h/6h 重推，必须按 `event_id` 幂等去重（[事件概述](https://feishu.apifox.cn/doc-1940218)）。
- **本地探测误报面**：语音消息、语音输入听写、微信/QQ 语音、录屏工具的麦克风占用都会触发"在用"；必须白名单进程（`Feishu.exe`、`Lark.exe`、`wemeetapp.exe`、`wwmapp.exe`）+ 连续采样去抖 + 只提示不静默记录。静音不释放会话，结束判定需 ≥10s 不活跃或进程退出。
- **合规**：本地探测只读进程/音频会话占用状态，不采集、不录制音频；不要读取飞书/腾讯会议本地缓存或私有数据库（非公开接口、升级即失效、且触碰个人数据）。
- **隐私与审批**：`all_meeting_*` 会收到全公司会议事件（仅主题/时间，无参会人），敏感度高，普通成员大概率拿不到审批；优先申请 `participant_meeting_ended_v1` 的个人参与事件。
- **桌面端密钥**：飞书 App Secret / 腾讯会议 SecretKey 存在本机，需放主进程（不进渲染层、不进 `workbench-data.json` 同步面），并在界面明确提示风险。

## 未查清缺口与置信度

- **高置信（一手已核实）**：飞书三套 VC 事件覆盖范围、`participant_meeting_ended_v1` 的订阅链路与 scope、长连接特性与限制、会议详情 `with_participants` 与 90 天限制、妙记 AI 产物接口、日历 API 需用户 OAuth；腾讯会议 API 版本门槛、Webhook 要求、频控；Windows 音频会话/注册表探测原理与腾讯会议窗口规则。
- **中置信（合理推算/单一来源）**：1v1 视频电话不触发 VC 事件（需实测）；飞书会议窗口无公开规则、需采样；腾讯会议本地录制目录可作辅助信号；`mic_occupying` 等现成包质量。
- **未查清**：飞书个人版能否进开发者后台的官方原文（有 2023-09 更新日志与第三方实操作间接证据）；`participant_meeting_ended_v1` 是否覆盖群聊发起的多人通话；腾讯会议专业版（个人）能否实际拿到 AK/SK（文档自相矛盾）；腾讯会议「获取参会成员明细」是否直接含入/退会时间戳；腾讯会议三方应用 OAuth 对个人开发者是否开放。

## 建议下一步

1. **待拍板 ①**：公司飞书租户的管理员是否愿意为你建一个仅供你使用的自建应用、开通 `vc:meeting.meetingevent:read` 并发布可用范围？——决定方案 C 是否进入一期。**待拍板 ②**：公司腾讯会议买的是企业版/商业版吗（看客户端「管理后台」入口）？——大概率答案为否，则方案 D 只留空位。
2. **待拍板 ③**：参会人是否可以接受"日程邀请人/上次会议参会人自动带出 + 手动改"，还是必须精确到实际入会名单？——决定 B 是否够用。
3. **最小验证**：建一个飞书测试租户实测「1v1 视频电话 / 群内发起视频 / 即时会议」是否触发 `participant_meeting_ended_v1`，并抓一条事件验字段；同时真机采样飞书 Windows 会议窗口标题/类名、验证注册表 `LastUsedTimeStop` 是否在开会时实时归零。
4. 若进入实现：先按"本地闭环 + B 的注册表 MVP"立一期 `oil-plan`，方案 C 单列为需要管理员前置条件的二期。

## 实测更新（2026-12-26，真实截图后修订）

- 用户确认约束：飞书管理员配合做不到、腾讯会议非企业版/商业版、**必须实际入会名单** → 官方 API/事件路线全部出局；落地为「成员面板截图识别参会人」。
- 真实飞书成员面板截图（深色主题、约 16px 紧排字体）实测：
  - `Windows.Media.Ocr`（零依赖内置）**严重误识**：「苏昞韬 (Arthur) (我)」→「巫 舀 (Arthur) （ 我 ）」，对姓名单独裁剪甚至返回 0 行；`tesseract.js`（chi_sim best）同样不可用（乱码/丢行）。此前合成文字测试的成功不能代表真实字体渲染。
  - **PaddleOCR（PP-OCRv4 ONNX，`@gutenye/ocr-node`）**：整行识别「苏韬(Arthur)(我)」+「主持人」——中间字漏识 1 个，但英文别名与其余字保留，配合「历史参会人建议名」（英文别名优先、中文编辑距离 ≤1）可还原为「苏昞韬 (Arthur)」；重复参会者是多数场景。
- 结论修订：OCR 引擎改为 **PaddleOCR 优先**（主进程子进程常驻，冷启 ~3s、复用 ~0.6s），内置 Windows OCR 仅作运行时缺失兜底；打包新增 `resources/ocr-runtime` 约 82MB（34 个依赖包 + 仅 win32-x64 CPU 模型运行库，剔除 DirectML/dxcompiler；产物约 270MB）；识别结果仍强制人工确认（可点「原文/建议」切换，不静默替换）。
