# 云梦API · 与老站共存部署（测试站 beta.yunmengapi.com）

- Codex 对话快满时先压缩（2026-12-28）：`web/lib/gateway/compact-nudge.ts`。体积超过 12MB、图片超过 80 张或输入超过 24.48 万 Token（且不超过模型上限的 90%）时，把发给 Codex 的用量报成已满，它会自动压缩（扣费、账单仍用真实用量）；压缩后仍很大或一直没压缩时，在回复前加一条「【云梦提醒】」，再发给上游前去掉；已经满了的不报错，回一条说明，下一句话前会先压缩。只对带 x-codex-turn-metadata 的请求生效。测试 `web/ops/verify-compact-nudge.ts`
- 很大的会话（2026-12-28）：`web/lib/gateway/large-body.ts` 边接收边去掉较早的图片（收到的超过 16MB 或图片超过 100 张时），保留全部文字和最近的图片，最多接收 128MB、处理后不超过 16MB；处理后仍超过 8MB 的一次只处理一个。`context-limit.ts` 估算会话长度时不算图片字节。容器内存 640M（`deploy/coexist/docker-compose.yml`）。测试 `web/ops/verify-large-body.ts`
- 接入说明（2026-12-25 按 Rachel 的使用说明改版）：`web/app/(marketing)/docs/page.tsx`，截图排版 `web/components/marketing/doc-shots.tsx`，图片在 `web/public/docs/`（site- 开头是本站页面，用假账号拍的；改了控制台「API 密钥」页的按钮后要重拍）。截图里不能有真实邮箱、密钥和下载链接。
- 全站缓存命中率（2027-01-01）：控制台概览「用量」里和「我的缓存命中率」并排显示，只有登录后能看到、没有接口；`web/lib/db/queries/site-stats.ts` 汇总 usage_daily 近 30 天，进程内缓存 10 分钟，输入不足 100 万 token 或查询失败时不显示。
- 个人中心和密码（2026-12-25，会员设计第一批）：`/dashboard/account`（会员编号、等级名称、账号与安全；概览页的改密码、补填邮箱搬到这里，`components/dashboard/account-security.tsx`）；`web/lib/auth/member-no.ts` 随机 8 位会员编号（users.member_no，迁移 0005 给老用户补齐，不能登录；后台用户页可按编号、邮箱、用户名查找）；users.session_version 登录版本：改密码、后台重置、退出其他设备时加 1，旧登录立即失效（`session.ts` 写进 JWT，`dal.ts` 比对，没有版本号的旧 cookie 按 0 算）；`/forgot-password` 目前是联系客服找回，等接好发邮件服务再改自助。等级名称在 `pricing/tiers.ts` 的 MEMBER_LABEL；升级入口、佣金和后台「会员与佣金」等价格确认后做第二批。测试 `ops/verify-ops-users-db.ts`、`verify-cny-e2e.ts`。
- 音频接口（2026-12-25）：`web/lib/gateway/audio.ts`（创建、查询结算、下载、补查）+ `audio-request.ts`（参数、预扣上限、读上游用量；纯函数）；路由 POST `/v1/audio/generations`、GET `/v1/audio/tasks/{id}`、`/content`，格式同泽西音频文档，任务 id 换成本站的。`unit_models` 新增 kind=audio、unit=kchar（千字符）：seed-audio-1.5 按秒（规格「标准」「有参考」=带参考视频），seed-tts-3.0 按千字符。提交时按上限预扣（配音 360 秒、朗读每字 0.6 秒且至少 10 秒、汉字按 2 个字符），完成后按上游计费数量结算退差；读不出数量转核对。成品存本站 24 小时（media-store 加 audio）。视频补查已排除音频，两者在同一处触发。价目表可以只含按数量计价的分节。测试 `web/ops/verify-audio-db.ts`。
- 冻结规则（2026-12-24，Rachel 同意）：上游失败分不清是否收费的当场退回，`web/lib/gateway/auto-release.ts`（按估算成本每日封顶：每账号 ¥5、全站 ¥50，超出才冻结估算金额；金额记在 reason 的 `auto_released:<微元>`）；没发到上游的直接释放（`egress.ts` 的 NotSentError）；GPT 超过计价上限但上游已处理的按实际用量收费并交付（`meter.ts` 的 inputBound）；同密钥同模型连续失败 5 次暂停 1 分钟（`breaker.ts`，进程内存）；不再按冻结笔数锁密钥，只限同时进行的请求。后台 `/ops-2f8a/reviews` 看额度和记录。Codex 导入设置带 `model_context_window`（最多 27.2 万，且不超过分组里 GPT 的最低上限；到 90% 自动压缩），见 `connect/links.ts`、`key-info.ts` 的 connectModels。测试 `ops/verify-gateway-live-db.ts` ③c、⑥、`ops/verify-freeze-rules-db.ts`。
- 后台手动改价和「省多少」（2026-12-27）：`/ops-2f8a/tiers` 列出所有模型（含没上架的，2026-12-28 起；数据来自 `lib/pricing/tier-view.ts` `siteModels`），三档价格直接在表格里改，可一次保存多个模型（`web/components/ops/price-editor.tsx` → `app/actions/member-prices.ts` `savePrices` → `lib/pricing/member-import.ts` `editMemberPrices`；核对规则在 `lib/pricing/price-edit.ts`，前后端共用），在售模型保存即生效；没上架的只改价不上架，没填进货价时不算佣金，填了以后表格会提示重算，和导入共用一份改动记录，只有最近一次能撤回；再次导入价格表会盖掉手动改的价。佣金比例由 `web/lib/partner/commission-rate.ts` 按价格表「定价规则」重算，参数在服务器环境变量 `YUNMENG_COMMISSION_RULES`（经营数据，不进仓库；没配置就不能手动改价）。「省 x%」标记：官方价、核对日期和汇率在 `web/lib/pricing/official-prices.ts`，要手工更新；便宜不超过 10%、贵不超过 5% 的标「接近官方价」，更贵或没法对比的不标；显示用 `web/components/marketing/official-badge.tsx`
- 会员三档价格与邀请返佣（2026-12-25，总开关 `YUNMENG_REFERRAL=on`，默认关）：价格不写在代码里，由后台 `/ops-2f8a/tiers` 导入 Excel 后存 `member_prices`（`web/lib/pricing/member-import.ts` 核对、换价、撤回；`member-prices.ts` 读取；没有企业价按高级价，没导入按标准价）。扣费在 `gateway/budget.ts`、`billing/unit.ts`。佣金 =（好友实付 − 进货价 − 手续费）× 该规格比例，只算好友自己充值的钱。`web/lib/partner/`：commission（记佣金）、settle（每月 8 日北京时间结算上月，`web/instrumentation.ts` 每小时检查）、refund（补退并收回佣金）、invite、apply（申请→审核→兑换码，改等级）、withdraw。表在 `db/schema-member.ts`、`db/schema-partner.ts`。页面 `/dashboard/account`、`/dashboard/referral`、`/ops-2f8a/partners`（待处理、会员、佣金明细、每月结算、补退记录）。测试 `ops/verify-partner-db.ts`、`ops/verify-member-prices-db.ts`
- 对话里直接显示图片、视频和音频播放器（2026-12-24，音频 12-25）：`web/lib/mcp/result-view.ts`，MCP Apps 小窗（ui:// 资源，挂在 generate_image、generate_video、generate_audio、get_task 上；改了 HTML 要换地址）；图片用结果自带的预览图，视频用签名链接播放。MCP 返回的图片链接改为短链接（`image-link.ts` 的 signStoredImage，仅限已存到本站的图；没存到的仍用加密长链接）。
- 生成结果存本站（2026-12-24）：`web/lib/gateway/media-store.ts`（取回、存盘、约 24 小时后清理、总量与磁盘余量上限；目录 YUNMENG_MEDIA_DIR，不设则关闭）+ `media-serve.ts`（发文件，支持拖动进度）。图片在 `images.ts` 出图后由 `image-file.ts` 的 storeImages 保存；视频在 `videos.ts` 结算后由 keepVideo 后台保存。没存到的照旧实时向上游取。`web/lib/mcp/preview.ts`：对话里直接显示的预览图（sharp 压缩，不放原图以免撑爆 16MB 请求上限）。视频链接改为浏览器直接播放，加 `?download=1` 下载。测试 `web/ops/verify-media-store.ts`、`verify-mcp-db.ts`。
- 密钥再次复制与导入：`web/lib/key-vault.ts`（新建、重新生成时用 SECRETS_KEK 加密存进 `api_keys.key_cipher`，迁移 0003；鉴权仍只用哈希；没配 KEK 或旧密钥则不能复制，提示重新生成；换 KEK 时旧值留在 SECRETS_KEK_OLD，移除后这些密钥不能再复制但照常可用）。取回：`lib/key-regenerate.ts` 的 revealUserKey + `app/actions/key-regenerate.ts` 的 revealKey（仅本人、启用中、每小时 60 次、记日志不记内容）。界面 `components/dashboard/key-reuse.tsx` + `key-dialog.tsx`。Rachel 2026-12-24 同意加密保存。
- Codex 生图、生视频工具（MCP）：`web/app/mcp/route.ts` + `web/lib/mcp/server.ts`（报价、生成、查询共 8 个工具，含音频 quote_audio / generate_audio；音频的 confirmed_cost 是先冻结的上限，完成后按实际用量结算；带上与现价一致的 confirmed_cost 才扣费，同密钥同参数 10 分钟内只提交一次；图片任务与去重记录在进程内存，只适用于单实例）。视频、音频免密钥链接 `web/lib/mcp/media-link.ts` + `web/app/v1/videos/file/[token]/route.ts`、`web/app/v1/audio/file/[token]/route.ts`（24 小时）；默认模型和音色名在 `web/lib/mcp/defaults.ts`。导入按钮和手动配置：`web/lib/connect/links.ts` 的 buildMediaConnect + `connect-panel.tsx`；CC Switch 遇到同名工具不更新密钥，换密钥要先删旧的。说明在 `/docs#codex-media`。测试 `web/ops/verify-mcp-db.ts`。
- Codex 会话超出上下文计价上限（`web/lib/gateway/context-limit.ts`）：GPT 超限但上游已处理的照常交付收费；按会话记住字节/Token 比例，之后明显超限的不再发给上游，用 context_length_exceeded 告诉 Codex 去压缩。Responses 流式的其它失败改发 response.failed（code=invalid_prompt），Codex 会显示原因且不自动重试。测试在 `web/ops/verify-gateway-live-db.ts` ③c。
- Codex 模型菜单只列导入时选的那一个模型（目录地址带 ?model=；该模型下架后改列全部可用的；分组里其余模型以 visibility=hide 返回，菜单不显示，但用它们开的旧会话能查到模型信息）：`web/app/v1/codex/models/route.ts` + `web/lib/gateway/codex-catalog.ts`（Codex 自己的目录格式；官方信息快照 `codex-models.json`，上架新 GPT 模型后用 `web/ops/update-codex-models.ts <Codex 版本>` 更新）。`web/lib/connect/links.ts` 的 Codex 导入链接暂不带 `model_catalog_url`（有用户菜单全空，查清前关闭；接口保留给已导入的用户）。带上时：CC Switch 4.0.10 起保留、Codex 0.161 起生效，更旧的版本忽略、菜单和以前一样。Codex 取目录 5 秒超时且不会退回自带列表，所以目录用大窗口 zstd 压缩并缓存（`codexCatalogResponse`）；取不到目录时 Codex 会改发 namespace 工具组，`live-request.ts` 在里面全是客户端工具时放行，对话照常。调用不可用的模型时错误里写明可用模型（`gateway.ts` 的 unavailableModel，responses 接口用 400，避免 Codex 重连 5 次）。
- 接着问订阅的 Codex 旧会话：`web/lib/gateway/foreign-history.ts`。上游拒绝（400/422，或 200 后在输出前 response.failed）旧会话里的加密思考/压缩摘要时，`gateway.ts` 的 `deliver` 先释放预占，去掉加密内容后重发一次（新请求 ID、新预占，只结算一次）；没被拒的请求原样转发。每个会话去到哪一条记在内存里（6 小时），后续请求直接去掉。官方压缩过的会话，早期摘要无法恢复，换成一句说明。
- 一键导入 CC Switch 自动启用：`web/lib/connect/links.ts` 的 ccswitch:// 链接带 enabled=true（CC Switch v3.20.2 源码 src-tauri/src/deeplink/parser.rs 读取、provider.rs 在导入后调用 ProviderService::switch），用户在确认框点「导入」后直接成为当前供应商，Claude 和 Codex 都生效。
- Codex 不适用提示：`web/lib/connect/links.ts` 的 `codexCompatible` 按模型名判断（有 gpt-*/o1…/*codex* 对话模型才算兼容），不兼容的分组（如 Gemini）给 Codex 导入链接加 `warning`，`connect-panel.tsx` 以琥珀色醒目提示显示；GPT 分组不显示。
- 一键连接选模型：`web/components/dashboard/connect-panel.tsx` 加「使用的模型」下拉框（只列对话模型；Claude 默认「Claude Code 默认（不指定）」，GPT 默认 gpt-5 系列），所选模型写进 CC Switch 导入链接和各段配置（Claude Code 环境变量 / settings.json、Codex config.toml、OpenAI SDK 示例）；`web/lib/connect/links.ts` 的 buildConnect 增加 model 参数和 chatModels。Cherry Studio 导入格式不带模型，导入后在它的设置里勾选。
- API 密钥「重新生成」：`web/lib/key-regenerate.ts`（核心：只改自己的、页面显示的旧前缀须与库里一致防连点、老站未选分组的拒绝；名称/分组/状态/日额度不变，旧密钥立即失效）+ `web/app/actions/key-regenerate.ts`（登录校验、每小时 10 次限流）+ `web/components/dashboard/regenerate-key.tsx`（确认框、新密钥只显示一次的弹窗 + 复制 + 一键连接）。`web/lib/connect/origin.ts` 接口地址共用。测试 `web/ops/verify-key-regenerate-db.ts`。
- 余额预占放宽（`web/lib/gateway/budget.ts` + `meter.ts`）：真实路由只要可用余额（余额 − 其它在途预占）> 0 就放行，按实际用量结算，可小幅透支（并发时最多约一个请求的最大费用）；模拟路由仍要求覆盖最大费用。低余额提醒 `web/components/dashboard/low-balance.tsx`：余额低于 YUNMENG_LOW_BALANCE_CNY（默认 4 元）或按近 7 天消费不够 5 天时，概览、API 密钥、账单页顶部显示提醒和「去充值 / 去购买卡密」按钮。
- `web/lib/gateway/live-request.ts` — 网关参数：会话/存储提示词/后台任务/托管容器类参数（REJECTED）明确拒绝；其余不认识的参数丢弃不转发并记日志（兼容 Claude Code 的 context_management、Codex 的 client_metadata），messages 放行 output_config。`web/lib/db/queries/keys.ts` 的 isUnpickedLegacyKey：老站迁来、未选分组的密钥调用时返回 403 和「登录 → API 密钥 → 选择分组并启用」提示（网关、生图、/v1/models、/v1/usage）。`web/lib/connect/links.ts`：一键配置的 Claude Code 档位映射排除生图/视频模型，主模型和 haiku 档优先 sonnet。
- 价格页（官网 `/pricing` 和控制台「模型价格」共用，2026-12-25 改版）：类型 → 厂商 → 模型和规格三级。分组、名称排版、规格归组和搜索都在 `web/lib/pricing/price-groups.ts`（纯函数；新厂商在 VENDORS 加一行，没认出来的归「其他」）；界面 `web/components/marketing/price-table.tsx`（分类与固定栏）、`price-search.tsx`、`price-cards.tsx`。数据来自 `catalog-store.ts`、`unit-catalog.ts`，控制台再按会员等级换价。测试 `web/ops/verify-price-groups.ts`。价格页规则：在售模型（status=active）自动公开并标「在售」，未在售的仍需后台「公开价格预览」。注册页、文档页、状态页、余额提醒的「开发环境 / 未开放」文字改为跟随 YUNMENG_PUBLIC_GATEWAY。
- `deploy/coexist/Caddyfile.maintenance` / `Caddyfile.cutover` — 正式切换用的两版 Caddy 配置（维护页、切到新站），步骤与回退见 `deploy/coexist/README.md`。
- `web/lib/migrate/newapi-cards.ts` — 迁移老站没用过的兑换码（未删、未过期），每种面额一个批次；`lib/billing/redeem.ts` 兑换时认老站 32 位十六进制原卡号。已接入 `ops/migrate-newapi.ts`，测试在 `ops/verify-newapi-db.ts`。
- `web/app/actions/password.ts` + `web/components/dashboard/change-password.tsx` + `web/components/ops/reset-password.tsx` — 密码：用户在个人中心自己改密码；后台用户详情页「重置密码」生成 12 位临时密码（只显示一次）。`web/lib/card-shop.ts` — 充值页「去购买卡密」按钮地址（环境变量 YUNMENG_CARD_SHOP_URL）。账户概览「开发环境」提示改为只在 API 未开放时显示。
- `web/lib/gateway/image-link.ts` + `image-file.ts` + `web/app/v1/images/file/[token]/route.ts` — 生图链接转发：上游图片地址改写成本站 `/v1/images/file/{加密token}`（24 小时有效），用户下载时优先发本站保存的图，没有则向上游取图转发，不暴露上游。测试 `web/ops/verify-image-link.ts`。
- `web/lib/gateway/image-resolution.ts` — 生图按 1K / 2K / 4K 计价（2026-12-24）：价目表规格全是 1K/2K/4K 时生效；没写 size 按 1K，写像素按总像素归档（≤2,097,152 / ≤4,194,304 / ≤8,294,400），超出或没定价的档位拒绝不扣费；发给上游的一律是明确像素。2K/4K 出图后读真实像素，不够就按实际档位收（只降不升，读不出按下单档位）。测试 `web/ops/verify-image-resolution.ts`、`verify-unit-db.ts`。
- `web/lib/gateway/image-task.ts` — 异步生图：上游先回 202 + task_id 时轮询 `/v1/images/tasks/{id}` 到出图再结算；明确失败退款，超时转人工核对。测试 `web/ops/verify-image-task.ts`。
- `web/ops/verify-live-meter.ts` — 真实流量用量解析测试：中转站同时给 prompt_tokens/input_tokens 两套字段时，数值一致才接受（`lib/gateway/live-meter.ts` 的 `assertMirror`），不一致仍拒绝转人工对账；另一套字段输入、输出都给且整套为 0（泽西 Gemini 的占位）时视为未提供。
- deploy/coexist/：新版本在香港服务器与老站 new-api 共存的部署文件。docker-compose.yml（只有网站一个容器 yunmeng-next，加入老站 deploy_edge / deploy_backend 两个网络，内存封顶 400M、连接池 5）；Caddyfile.snippet（追加到老站 Caddyfile 的 beta 子域名一段）；create-db.sh（在老 postgres 容器里建独立账号和库 yunmeng_next，可重复执行）；.env.example；README.md（发布、接入 Caddy、授权管理员、回退步骤）。镜像在 Mac 上用 --platform linux/amd64 构建后传到服务器。
- 老站 API 密钥迁移：web/lib/migrate/newapi-keys.ts（读 new-api tokens 表，按 "sk-"+key 的 SHA-256 入新站 api_keys，newapi_token_id 防重复；--groups 映射老分组→新产品分组，映射不到/已过期/已禁用的迁为禁用）；ops/migrate-newapi.ts 先迁用户余额再迁密钥；lib/keys.ts 的 extractKey 同时接受 sk-gr- 新密钥、老站 sk- 密钥和老站不带 sk- 的 48 位原串；ops/verify-newapi-db.ts 夹具验收。
- 老站用户名登录：users.username（drizzle-cny/0002_legacy_username.sql，唯一索引）；lib/auth/identity.ts（占位邮箱 legacy-<老站ID>@users.invalid、displayName 界面显示用户名、findUserForLogin 邮箱或用户名查人）；登录框改为"邮箱或用户名"（components/auth/credentials-form.tsx mode=login）；app/actions/account.ts + components/dashboard/bind-email.tsx 让占位邮箱的老用户在个人中心输入密码补填邮箱；lib/migrate/newapi.ts 不再跳过无邮箱用户（用户名是邮箱就用它，否则占位；邮箱被占用改用占位）。
- 老密钥分组：老站分组不映射（Rachel 2026-12-16 决定），迁来的密钥是禁用状态、分组记老站名；用户在「API 密钥」页对这类密钥选一个当前可购买分组即启用（app/actions/keys.ts chooseKeyGroup，toggleKey 启用时也要求分组可购买），密钥串不变。

- 快速连接重连在售模型（2026-12-29）：`gateway/quick-connect.ts` 对在线路由先探测，通过后由 `live-check.ts` 的 `replaceLiveRoute` 在一个事务里换线并上线，没通过则原路由不动；新 Key 不覆盖正被在线路由或按次模型使用的位置，另存为 `ROUTE_KEY_…_2`（`slotForKey`）。测试 `ops/verify-live-db.ts` 第④b步。
- 后台第三批整理（2026-12-29）：菜单按用途分组（`ops-2f8a/layout.tsx` 的 NAV），删掉空的「人民币定价」页，「快速连接 ChatGPT」并进「上游连接」（地址仍是 /connect）。`web/lib/db/queries/ops-lines.ts` 是线路汇总：`listLines` 判断每条路由客户能不能用（条件和网关一致），`groupStats` 给产品分组汇总表，`upstreamHealth` 从 request_budgets 和 unit_charges 算近 24 小时、7 天成功率和完成用时（没有首字延迟的数据）。`components/ops/drawer.tsx` 是侧边编辑面板，模型目录、路由绑定、产品分组共用，有没保存的改动时关闭前确认。卡密汇总是 `billing/redeem.ts` 的 `cardTotals`。后台时间一律用 `components/ops/ui.tsx` 的 `fmtTime`（北京时间、带年份），页面标题用 `PageHead`，和菜单名一致。产品分组表单里的上游和密钥位置是旧设置，客户请求不用。测试 `web/ops/verify-ops-lines-db.ts`。
- 后台总览与待办（2026-12-29）：`web/lib/db/queries/ops.ts` 已收现金 = 在线订单 + 已兑换卡密面额，付费用户按人去重；营收、毛利直接汇总 usage_charges 和 unit_charges（含按张、按秒），减去补退，按北京时间分天。`ops-todo.ts` 是所有待处理件数的唯一来源（总览待办、顶部菜单角标、会员与佣金标签），Token 对账条件用 `gateway/reconcile.ts` 的 `reviewQueue`；菜单换页时从 `/ops-2f8a/todo` 重取件数。两种待核对扣款都在「异常对账」页处理（按张、按秒的表单是 `components/ops/unit-review.tsx`）。管理员直接改等级：`partner-review.tsx` 的 TierButtons → `partner/apply.ts` setTier，同级未完成的申请一起结束。测试 `web/ops/verify-ops-overview-db.ts`。
- 后台防误停：web/lib/pricing/group-store.ts 负责产品分组保存与删除（改资料保留在售状态；在售分组不能改协议；还有模型、有效密钥或路由时拒绝删除）；cny-store.ts 的 saveCnyDraft 拒绝在售模型，在售改价只走会员价格页；封禁用户、作废卡密、下架模型、下线路由、覆盖在线路由、删除分组均先 window.confirm。验收见 ops/verify-live-db.ts 第⑤步。

# 云梦API · 部署到 Vercel 与老站 new-api 迁移

- Vercel：web/vercel.json（构建前执行迁移、香港区域、两个定时任务）；app/api/cron/[job]/route.ts（poll-videos 每分钟、prune-rate 每天，只认 CRON_SECRET）；lib/db/index.ts 检测到 Vercel 时每实例 2 条连接、关闭预编译语句；ops/migrate.mjs 优先用直连地址 YUNMENG_MIGRATE_DATABASE_URL。文档 docs/部署到Vercel.md。
- 老站迁移（lib/migrate/newapi.ts、ops/migrate-newapi.ts、测试 ops/verify-newapi-db.ts）：只读 new-api 的 users 表，迁邮箱、bcrypt 密码哈希、余额（500000 额度 = ¥1，无汇率）；不迁 Key 和分组；无邮箱、已删除、邮箱冲突跳过并报告；默认演练，按老站用户 ID 幂等入账。
- lib/auth/password.ts：兼容校验 bcrypt 哈希（纯 JS 的 bcryptjs），新密码仍用 scrypt。

---

# 云梦API · 3D 按张 / 按秒计费

- 价目表导入（lib/pricing/excel）：按张/按秒/按条的模型不再跳过，导入为 unit_models 草稿（规格 → 元/单位，如 {"标准":"0.2"}、{"480p":"0.4"}）；在售模型改价会被阻止。
- 计费（lib/billing/unit.ts）：上线需配置服务端授权的上游、凭据引用、每个规格成本且毛利 ≥5%；调用时用户锁内校验可用余额（扣除 Token 预占）后预扣 n 个单位，按实际返回数量结算、少出退差；上游明确拒绝全额退款；超时/异常转核对（扣款保留）由管理员按实际数量结算或退款。记录上游返回的 usage，用于核对按 Token 计费上游的成本估算。
- 接口：POST /v1/images/generations（OpenAI 格式，n ≤10，多规格按 size/quality 匹配）；视频 POST /v1/videos、GET /v1/videos/{id}、GET /v1/videos/{id}/content（OpenAI Videos / Sora 2 格式，lib/gateway/videos.ts）：创建预扣「秒数×单价」，规格按 size / 短边清晰度（720p）/「有参考」匹配；查询到 completed 按上游实际秒数结算、failed 退款；对外只暴露本站任务 ID，仅本人可查；ops/poll-video-jobs.ts 定时补查，超 24 小时转核对。在售生图与视频出现在 /v1/models。
- 视频计费规则与 Seedance：`lib/gateway/video-request.ts`（从 videos.ts 拆出的请求解析/规格选择/计费秒数）：「有参考」档只指**视频参考**（input_reference.video_url 或 Seedance content 里的 video_url），图片/音频参考按无视频价；有视频参考预扣与结算最少 5 秒；模型时长范围在 unit_models.upstream.minSeconds/maxSeconds。`lib/gateway/video-seedance.ts`：泽西 Seedance 格式（upstream.apiFormat='seedance'）——请求用 duration/resolution/ratio/content[]，结果 succeeded→completed、秒数取 usage.billing_seconds，成片地址（泽西同源）由 /v1/videos/{id}/content 转发；frames、draft/升级、callback_url、tools、return_last_frame 暂不开放；参考素材上限按模型配置在 upstream.refLimits（image/video/audio/total，缺省不限，超出在预扣前拒绝）。测试 `ops/verify-video-seedance.ts`。
- 后台 /ops-2f8a/units：配置上游与成本、上线/下架、处理待核对扣款。测试 ops/verify-unit-db.ts。

# 云梦API · 3C 卡密充值、老用户迁移、Docker 部署与压测

- 卡密（lib/billing/redeem.ts、后台 /ops-2f8a/cards、账单页兑换）：YM-XXXX-XXXX-XXXX-XXXX，80 位随机，只存哈希与尾号；批量生成（≤1000）、可设有效期、整批作废、下载 CSV；兑换在用户锁内标记并写充值流水，并发重复兑换只成功一次；每用户 10 次/10 分、每 IP 30 次/10 分防爆破。
- 老用户迁移（lib/migrate/legacy.ts、ops/migrate-legacy.ts）：只读旧库；保留用户 ID/邮箱/密码哈希与 API Key 哈希（老 Key 继续可用）；美元余额按汇率换算为人民币一次性入账（可重复执行不重复入账）；分组映射不到的 Key 禁用；邮箱冲突跳过并报告；默认演练。
- 部署：YUNMENG_DEPLOY_MODE=production 时使用 YUNMENG_DATABASE_URL；迁移文件提交在 web/drizzle-cny，容器启动时用 ops/migrate.mjs 加咨询锁执行；docker-compose（PostgreSQL + 网站 + Caddy 自动 HTTPS + tools 运维容器）、.env.example、/api/health、docs/部署与上线.md。镜像已在本机构建并启动验证（迁移建表 21 张、健康检查通过）。
- 压测：ops/load-test.ts 对已部署站点压测（产生真实费用）；ops/bench-gateway.ts 本机基准（假上游 + 真实账本）：单进程 64 并发 2000 次非流式全部 200 且全部结算，约 97 次/秒，p50 626ms / p95 921ms；8 并发流式 p50 105ms。生产实测仍需在服务器上跑。
- CI：检查迁移已提交并可重复执行；新增卡密、迁移测试。

---

# 云梦API · 3B 公开网关与用户一键连接

- 开关：YUNMENG_PUBLIC_GATEWAY=on 开放 /v1/chat/completions、/v1/messages、/v1/responses、/v1/models、/v1/usage 并允许用户建密钥；YUNMENG_LIVE_GATEWAY=on 才会真正转发到真实上游。
- live-request.ts：三种接口白名单；支持工具调用、图片、思考、流式；拒绝托管工具（联网搜索、代码执行等按次计费）、previous_response_id、优先级服务等级、n>1。未给输出上限时注入 32000。预扣输出上界 = max(客户端输出上限, 8192)（RESERVE_OUTPUT_FLOOR）：思考型模型（deepseek-v4-pro、kimi-k2.7-code）的思考 Token 不受很小的 max_tokens 约束，避免实际输出超预扣而转人工对账；转发给上游的上限不变。输入预算上界 = 请求字节 + 每消息 16 + 每图 3000 + 8192（不超过已验证上下文），不再按整个上下文预占。模型价无缓存写时剥离 cache_control。
- live-meter.ts：非流式/流式计量；工具、思考等中间帧原样转发，带用量的结束帧扣住到结算后发出；上游带日期快照名视为同一模型；缺用量转对账。
- gateway.ts：IP 限流（YUNMENG_IP_RPM，默认 600/分；YUNMENG_TRUSTED_PROXIES 指定反代层数才读 X-Forwarded-For）→ 错误密钥按 IP 限 30 次/10 分 → 密钥限流（YUNMENG_KEY_RPM，默认 120/分）→ 预占 → 派发。上游 400/401/403/404/409/413/415/422/429/503/529 视为未产生用量并释放预占，原因（密钥打码）转给客户端；500/502/504、超时、缺用量转人工对账。派发后不随客户端断开中止：继续读完上游并结算。
- /v1/models 列出密钥分组可用模型（OpenAI 与 Anthropic 字段兼容）；/v1/usage 返回人民币可用余额（CC Switch 用量卡片格式）。
- 用户一键连接（lib/connect/links.ts、控制台 API 密钥页）：新建密钥后显示「一键导入 CC Switch（Claude Code / Codex）」与「一键导入 Cherry Studio」，附带余额查询脚本；并提供 Claude Code 环境变量、settings.json、Codex config.toml、ChatGPT 式客户端地址与密钥、OpenAI SDK 示例。接口地址取 YUNMENG_API_ORIGIN，否则 APP_URL。
- verify-gateway-live-db.ts 与 CI：零外网 HTTPS 假上游覆盖上述全部路径。

---

# 云梦API · 3A 真实上游安全出口与快速连接 ChatGPT

- egress.ts：出口授权只来自代码内置（OpenAI/Anthropic 官方）与服务端环境变量 YUNMENG_EGRESS_ALLOWLIST，不读数据库；DNS 全部结果须为公网 IPv4，连接固定到已校验地址，保留 SNI 并校验证书，不跟随重定向，凭据格式校验防头注入。
- credentials.ts：路由凭据引用支持 YUNMENG_ROUTE_KEY_*（环境变量）与 secret:ROUTE_KEY_*（后台 AES-GCM 加密存储，需 SECRETS_KEK）。
- live-check.ts：真实探测（/v1/models + 一次极小对话，校验可信用量）→ 证据 30 分钟有效 → 管理员审批：路由 live、模型 active、分组 live 同事务；下线后无其它在线路由则模型下架。改价/改路由/改成本立即失效。
- route-store/budget：按路由模式校验（assertBinding）；真实路由需 YUNMENG_LIVE_GATEWAY=on 才能派发；YUNMENG_DEPLOY_MODE=production 禁止模拟路由。上游返回带日期快照名（gpt-4o-2024-08-06）视为同一模型。
- dispatch.ts：统一派发；Anthropic beta 头白名单（不放行 1M 上下文等改变计价的功能）。
- 快速连接 ChatGPT（/ops-2f8a/connect）：选出口地址 → 粘贴 OpenAI Key → 测试并列出 GPT 对话模型（标出是否已有人民币售价）→ 勾选并填写成本 → 加密保存 Key、建 openai 产品分组、保存真实路由、真实探测、可选直接上线。路由页新增真实探测/审批上线/下线。
- verify-live-db.ts 与 CI：本机 HTTPS 假上游 + 自签证书，覆盖白名单、私网/混合解析拒绝、不受信证书拒绝、Key 加密、毛利拒绝、开关关闭拒绝派发、真实派发结算、改价失效、下线。零外网。

---

# 云梦API · 2F 补充：真实价目表导入适配

- 用原始《云梦API模型价格表.xlsx》本机离线检查与隔离库预览/提交验证：16 个文本模型全部解析、新增为下架草稿，重复预览全部「不变」。文件未提交仓库。
- validate.ts：支持标题/说明/分节标题前置、分类行（Anthropic Claude 等）；Token 表之后的生图/视频分节（按张/秒/条）不写库，作为 skipped 清单在预览和离线报告中列出；同一模型跨分节报错。
- xlsx.ts：数值单元格按 15 位有效数字还原 Excel 浮点误差（8.800000000000001 → 8.8）。
- 价目表不含渠道、成本、上游分组，准备度仍全部 blocked；非 Token 计价模型需要新的计费模型。

---

# 云梦API · 2F 网关安全与模拟对账

- 2E CI Run #20 (49468416062) 全部通过；原始 Excel 与真实渠道仍未验收。
- schema-security.ts、rate-limit.ts：使用现有 PostgreSQL 原子共享窗口替换内存限流，登录/注册与两个模拟 handler 失败关闭。Redis 尚未引入，生产负载和清理策略待验证。
- review-policy.ts、reconcile.ts、meter.ts：待对账超过两分钟的请求（模拟和真实线路都算）可在 /ops-2f8a/reviews 人工裁决：按核实用量结算（真实线路可超过预占）或确认零用量释放冻结；管理员校验、证据编号、用户锁、唯一审计记录（budget_reviews），结算/释放与审计同事务。真实线路在途超过 30 分钟的请求可先转待对账。
- egress-policy.ts：纯配置和 DNS 结果校验，精确服务端授权、拒绝非公网 IPv4、固定地址计划；无真实 DNS/HTTPS/凭据读取，不是可用传输实现。
- 绑定请求新增每 Key 8 个 pending / 20 个未结清、每用户 16/50 上限（隔离默认值）；绑定请求禁止绕过审计直接释放；超时 pending 仅转 review。新增管理员异常对账页、操作接口与权限测试。
- CI 新增并发共享限流、审计及出口策略测试；仍需完整构建验收。
- 禁止生产调用。实际文件、真实渠道和账单、Responses API、工具调用、生产限流负载及正式安全传输待完成。

---

# 云梦API · 2E 本地价格及渠道测试准备

- 2C 修复后 CI Run #18 (49467926655) 与 2D CI Run #19 (49467941903) 全部通过。
- 原始 Excel 未取得、GPT 分组待确认；未执行实际导入或任何真实上游请求。
- web/lib/pricing/excel/readiness.ts：逐模型匹配本地清单，严格字段校验、待定状态、真实草稿配置、四类成本与 5% 毛利护栏、45.45% 目标提示。ready_for_manual_test 仅配置准备，不是渠道已验证。
- web/ops/check-local-prices.ts 与 package.json：本地有界 XLSX/JSON 读取、离线 SHA256 和准备度报告；无数据库、网络或密钥读取。
- web/ops/verify-price-readiness.ts 与 CI：模拟工作簿、分类表头、缺失/重复/未知模型、待定分组、成本、凭据字段及报告隔离测试。
- docs/2E本地价格与真实渠道测试清单.md：本机检查、隔离库导入、真实测试前置条件。真实凭据安全传输、真实请求和账单对账仍阻塞；公共 API 保持关闭。
- 不将真实价格与渠道清单提交仓库；不使用生产密钥、未修改线上服务。

---

# 云梦API · 2D 流式模拟网关

- 基于 2C 7e9f554，2C CI Run #16 (49467417893) 非流式真实测试库及全部前置回归通过；TS7022 测试变量推断错误已在本分支同步修复，待复验。
- stream-request.ts：基础纯文本 stream:true，OpenAI 强制 include_usage；不支持工具/多模态。
- sse.ts：有界 UTF-8 增量解析、跨分片、CRLF、多行 data，严格终止；2MB/10000 事件/64KB 帧。
- stream-usage.ts：OpenAI 单 choice、最终 usage 与 DONE；Anthropic 文本块、message_start/delta/stop，验证模型别名及累计用量。保留成功终止帧直到数据库结算。
- stream.ts：内部流式 handler，复用鉴权、路由、预算、派发；逐帧输出，失败发送 SSE error，不发成功结束信号；断线/异常保留预占待对账，30 秒模拟总超时。已输出文本无法撤回，生产流式计费策略仍需确认。
- verify-stream.ts、verify-stream-db.ts 与 CI：协议分片、错误用量、缺失终止、逐帧交付、真实测试库扣费与取消测试，待验收。
- 公开 API 仍 503；无真实渠道连接、无生产密钥、无上线。Responses API、工具、真实流式断线对账、Redis 及实际 Excel/GPT 分组待完成。

---

# 云梦API · 2C 非流式模拟网关

- 2B CI Run #15 (49466267755) 全部通过。
- nonstream-request.ts：有界 JSON 流读取，纯文本请求参数白名单，显式输出上限；不支持工具、图片、流式及任意扩展参数。
- nonstream.ts：内部请求处理器，Key 哈希鉴权、进程内限流、显式路由、全量已验证输入上限预占、固定 mock HTTP 转发、严格用量、先结算后响应；仅传递必要头，不透传用户 Key，不重试或降级，不访问真实上游。
- schema-budget.ts/budget.ts：原子派发认领 dispatchedAt，已认领不能按未派发释放；异常保留 review；meter.ts 绑定请求需先认领。
- route-types/store：冻结上下文计价上限，预算按同一绑定版本保存。
- verify-nonstream-db.ts：本机 HTTP 入口与 mock 上游、OpenAI/Anthropic、鉴权、余额、错误用量、别名、派发一次与账本检查，CI 待验证。
- 公开 /v1 路由仍 503；内部 handler 不注册公开端点。真实 Token 上界推导、真实上游地址与密钥、安全限流、异常对账、流式协议和生产环境仍待完成；不得上线。

---

# 云梦API · 2B 模型路由绑定（隔离开发）

- 2A CI Run #14 (49461924272) 全部通过。
- schema-routes.ts：model_routes 每模型/产品分组一条当前绑定，model_route_history 保留版本；schema-budget.ts 增加绑定快照。
- route-types.ts / route-store.ts：显式供应商、根地址、上游分组、模型别名、渠道、协议、鉴权及四类 CNY 成本；真实配置仅草稿，密钥只允许专用环境变量名称，不读取真实值。模拟固定本机地址，无旧默认渠道兜底。
- 模拟审批必须匹配同一管理员的模型、价格版本、产品分组、上游组、模型、渠道、成本，且目录复核有效；改路由新版本重新审批。resolveMockRoute 按 Key 分组解析，拒绝错误协议、失效价格与渠道。
- budget.ts：reserveBoundMockBudget 解析后在事务内锁定路由版本并写入请求快照；旧隔离测试入口保留，不供生产。
- app/actions/routes.ts、components/ops/route-form.tsx、ops/routes/page.tsx 与导航：管理员草稿及模拟绑定配置；真实 API 仍返回 503。
- verify-routes-db.ts 与 CI：精确别名、分组、版本、成本、渠道变化、真实草稿拒绝、预算绑定、历史记录。CI Run #15 全部通过。
- 真实地址网络安全/凭据读取、真实渠道证明、派发与流式结算、实际 Excel 和 GPT 分组、生产上线仍未完成。禁止使用真实密钥或连接线上服务。

---

# 云梦API · 2A 请求预算预占基础（独立开发分支）

- 基于 1F 权限修复 501b54b，1F 复验尚待结果。
- schema-budget.ts：request_budgets 记录请求 ID、价格成本快照、输入输出上限、预占额及审计状态；pending/review 计入冻结额度，settled/released 不再占用。
- budget-math.ts：最大输入费率（含缓存）× 输入上限 + 输出费率 × 输出上限，向上取整到 micro CNY。
- budget.ts：仅接受有效模拟审批、当前价格及匹配的启用用户/密钥；用户锁内计算可用余额与密钥日限额；并发预占、重复请求防护；未知结果保留 review，明确无用量才释放。
- meter.ts：验证预占快照和 Token 上限，结算与流水同事务；非预占旧测试路径也不能侵占其他预占额。credits.ts 与管理员额度调整共享用户锁、禁止扣减预占额度。
- verify-budget-db.ts 和 CI：真实数据库并发预占、未知保留、超额拒绝、重复结算、释放、日限额。CI Run #14 全部通过。
- 尚未实现真实请求派发和持久化执行状态、输入 Token 保守上限推导、流式及异常对账、跨日限额策略、可用余额 UI；无自动超时释放。现有非预占结算入口只供隔离测试，生产必须强制预算。未确认实际 Excel/GPT 成本、未开放 API、未修改线上。

---

# 云梦API · 1F 完整业务集成验收

- 1E CI Run #11 (49460868747) 所有自动化验收通过，包括构建。
- web/lib/gateway/strict-usage.ts：严格非流式用量解析，缺失用量、混合协议、错模型、非法数字拒绝；仅模拟验收使用，不启用真实网关。
- web/ops/verify-strict-usage.ts：协议与错误用量断言。
- web/ops/verify-cny-e2e.ts：XLSX 导入、公开版本、模拟渠道审批、HTTP 模拟用量、价格快照、幂等扣费、账单查询及构建后 HTTP 验收，独立测试库和本机端口；测试数据清理。
- CI Run #12 (49461358497)：业务闭环、严格用量、类型检查和构建通过；HTTP 验收发现普通用户响应包含运营模型数据。修复全部七个运营页面查询前鉴权，新增全页面泄漏测试，待复验。
- docs/1F验收与上线边界.md：测试方式、示例对账与未上线功能。
- 真实渠道、GPT 分组、原始 Excel、预算预占、流式完整性、卡密支付、老用户迁移、生产部署及视觉验收仍待完成；真实 API 不开放。

---

# 云梦API · 1E 国内站界面与模型目录

- 1D CI Run #8 (49460075277) 全部通过；仅模拟渠道审批，不代表真实上架。
- schema-models 新增 public_preview_version；catalog.ts/catalog-store.ts：系列分类与路由解耦，数据库只投影公开价格字段，管理员显式公开具体版本，改价自动隐藏。
- app/actions/catalog.ts、components/ops/model-catalog.tsx、ops 模型页：搜索、系列筛选、批量公开/隐藏预览；保留 Excel 导入和模拟预检。
- components/marketing/price-table.tsx、营销价格页：人民币四类费率、搜索分类、无 USD 回退；公开预览不等于上架。
- ops/verify-catalog.ts、verify-catalog-db.ts 和 CI：分类、价格版本失效、公开授权、零价与空值、实际下架状态隔离。待验收。
- 中文品牌首页、接入说明、状态、登录注册、账单/用量/密钥及导航；移除旧海外域名和支付提示。旧法务页面为待审核占位。真实调用关闭，浏览器视觉验收待执行。
- ops 分组页面、GroupForm 与 saveGroup 只保存 pending，不再提供倍率销售；createKey 服务端安全锁，运营总览标注开发账面差额。真实调用与充值保持关闭。
- 未连接生产上游、未部署、未导入实际 Excel；真实网关与充值保持关闭。

---

# 云梦API · 1D 渠道校验与模拟上架审批

- 1C 最新 CI Run #7 (49459702321) 核心及类型检查通过，构建尚待核对。
- web/lib/newapi/model-availability.ts：独立模拟渠道目录只读 GET，固定 127.0.0.1:55440，无生产凭据；精确匹配上游模型、分组、启用状态、24h 内模型测试记录；多个可路由渠道一律阻止，不能假定实际成本。
- web/lib/pricing/publish-guard.ts：确认四类人民币成本、售价版本、上下文上限；硬底线 5%，目标约 45.45% 单独提示。
- web/lib/db/schema-publish.ts 与 schema.ts：模型预检证据、管理员、版本、模拟来源、5 分钟过期、审批状态。
- web/lib/pricing/publish-store.ts：检查后再次读取渠道；审批前核对价格、模型状态、权限和版本。不把模拟审批标为真实 active。
- web/app/actions/publish.ts、components/ops/publish-check.tsx、ops/models/page.tsx：管理员预检和模拟审批界面；models action 继续阻止真实上架。
- web/ops/verify-publish.ts、verify-publish-db.ts：模拟 HTTP 服务、渠道状态与精确匹配、成本护栏、版本冲突、重复审批及生产地址拒绝；CI 待验证。
- 仍需真实上游只读目录及实际调用证据、路由绑定（含多渠道）、GPT 成本分组、真实使用前预算预占和流式完整性。未接触生产 new-api、未部署、未启用真实网关；模拟审批不代表真实可售。

---

# 云梦API · 1C Excel 批量导入（开发分支）

- 1B 基线修复 TS2367 后创建 dev/cny-excel-1c，1B CI Run #5 (49459274569) 所有验收通过，包括数据库计价、全项目类型检查和 Next.js 构建。
- web/lib/pricing/excel/{types,xlsx,validate,store}.ts：单工作表 XLSX、1MB/1000 模型上限、严格五列人民币费率、空白与 0 区分、公式/重复/额外列/宏与外链拒绝；数据库预览、30 分钟有效期、管理员绑定、版本比较、整批事务、重复确认幂等。
- web/lib/db/schema-imports.ts + schema.ts：model_import_batches 持久化预览及提交状态。新增模型默认 disabled、unassigned 待分配渠道；旧模型价格更新重新清除已验证上下文上限，不覆盖在售模型；缺失行不删除。
- web/app/actions/excel-import.ts、web/components/ops/excel-import.tsx、ops 模型页与 excel-template route：上传、预览、确认草稿及五列模板。
- web/package.json 与 package-lock.json：锁定 fflate 0.8.2 / saxes 6.0.0 / xmlchars 2.2.0，CI npm ci 验证依赖完整性。
- web/ops/verify-excel-import.ts、verify-excel-import-db.ts 与 CI：真实 XLSX 夹具、权限、原子性、版本、幂等、上架阻止测试；结果待实际运行。新增隐藏行列拒绝、数字单元格测试、确定性回滚测试；web/next.config.ts 将 action 请求上限设为 2MB，文件仍限制 1MB，模板仅表头防误导入。
- 未取得用户 Mac 原始价格表，暂按五列格式与明确别名适配；没有导入实际模型、确认 GPT 成本、开放上游、支付或部署。所有新模型暂时未上架。

---

# 云梦API · 1B 人民币独立定价（开发分支）

1A CI Run #2 (49458322781) 已通过所有测试及 Next.js 构建，保留 dev/cny-ledger-1a 作为基线。

1B 核心改动：
- web/lib/db/schema-models.ts：独立 CNY 四类价格 numeric(18,6)，priceVersion、maxPricedPromptTokens；默认下架。
- web/lib/db/schema-price-history.ts：价格历史与请求计费快照/幂等记录，schema.ts 导出。
- web/lib/pricing/cny.ts：十进制校验、整数计算、上下文范围与成本毛利检查；null 缓存不支持，与零价不同。
- web/lib/pricing/cny-store.ts：乐观版本校验、历史事务保存、改价默认下架；registry/types 增加独立价格字段。
- web/lib/gateway/usage.ts：OpenAI prompt_tokens 减去 cached_tokens，避免重复计费。
- web/lib/gateway/meter.ts：内部人民币计费，明确价格与成本快照、核对不可变价格历史、锁用户、余额检查、单请求幂等；公开网关保持 503。生产前需真实渠道、请求预算预占、流式完整性校验。
- web/app/actions/cny-pricing.ts、web/components/ops/cny-price-form.tsx、ops/models/page.tsx、ops/pricing/page.tsx：最小可用草稿管理；旧上游导入、倍率、上架操作停用；seed-models 默认禁用旧模型。旧 calculate.ts 仅为历史兼容，不参与 CNY 入账。
- web/ops/verify-cny-pricing.ts、verify-cny-pricing-db.ts 与 CI：纯计算、真实数据库价格版本/并发幂等测试。CI Run #4 (49458908105)：1A 回归、独立计价、价格版本及并发数据库计费均通过；类型检查发现 setModelStatus 的不可达分支（TS2367），已删除该冗余比较，待复验。成本快照必须由 1D 的可信渠道验证产生，测试仅使用模拟成本；真实 API 暂不开放。
- 未导入实际 Excel、未确认 GPT 成本分组、未启用真实渠道、未接支付、未部署。历史模型清单不代表实际可售模型。

---

# 云梦API · 1A 独立开发分支说明

- 金额与账本改用 micro CNY，订单单位为人民币分；旧 USD 费率仍是未启用的参考代码，1B 替换。
- 新增 web/lib/db/dev-url.ts：仅接受 YUNMENG_CNY_DEV_DATABASE_URL 指定的本机 yunmeng_cny_dev；Drizzle 同样校验，迁移输出为 drizzle-cny，不改历史 USD migration。
- 新增 web/ops/verify-cny-foundation.ts，运行 npm run verify:cny-foundation。
- 网关、旧支付发起/回调/结算及外部支付自检暂时关闭；首页及公开价格页显示开发状态。旧网关/支付测试脚本暂不运行。
- 用户余额、消费汇总、运营订单及手动调整用人民币；new-api quota 与原上游美元定价仍保留原单位，严禁混入账本。
- 新建空的本机 PostgreSQL 数据库后在 web 目录生成 CNY 基线：设置 YUNMENG_CNY_DEV_DATABASE_URL，npm run db:generate，审核 SQL 后 npm run db:push；不得指向旧库。历史 drizzle/ 仅留档。
- 新增 web/ops/verify-cny-ledger.ts：独立 PostgreSQL 验证零余额、微元扣款、并发追加、订单人民币单位、旧支付拒绝；运行 npm exec -- tsx ops/verify-cny-ledger.ts。
- 新增 .github/workflows/cny-ledger-1a.yml：仅 dev/cny-ledger-1a 分支执行独立 PostgreSQL 服务、基础断言、迁移、账本/认证测试、类型检查和构建，不部署、不使用生产密钥。
- 2026-12-15：CI Run #1（49457945700）依赖安装、基础测试、PostgreSQL 迁移、账本集成及认证回归均通过；类型检查发现 ops/balance-monitor.ts 仍引用 costMicroUsd，构建未运行。
- 修复 web/ops/balance-monitor.ts 遗留数据库字段引用，并暂时停用上游余额监控：上游余额币种与人民币成本不得直接相除，1B/1D 完成币种对齐后再恢复。待 CI 复验。
- 未接入卡密、Excel、实际渠道或线上迁移。1B 完成前禁止部署。

---

以下是继承自 Router 的历史地图，不代表国内站已上线功能。

# PROJECT_MAP · AI Gateway

> 面向英语国家的 AI API 中转站。上游从泽西同学(zexitongxue.com)进货,
> 加价零售给海外开发者,主打 Claude Code / 编码 Agent 场景。
>
> **本文件是项目地图。每次新增或改动文件,必须同步更新这里。**

## 文档索引

| 文档 | 内容 |
|---|---|
| [docs/技术方案.md](docs/技术方案.md) | 上游实测数据、技术选型、数据模型、计费定价、风险对冲 |
| [docs/架构设计.md](docs/架构设计.md) | 系统拓扑、三条关键数据流、部署方案、安全边界 |
| [docs/开发计划.md](docs/开发计划.md) | 六个阶段的依赖关系、交付物、验收标准、上线检查清单 |
| [docs/定价设计.md](docs/定价设计.md) | 价格表、缓存定价、赠送策略、抗涨价测算、定价页呈现 |
| [docs/成本与风险.md](docs/成本与风险.md) | 分规模月成本、赔本风险量化、三条保命纪律 |
| [docs/上游验证报告.md](docs/上游验证报告.md) | **实测结果**:号池模式、注入实证、各分组可用性 |

---

## 项目定案(实测确定,不再变更)

| 项目 | 结论 |
|---|---|
| **上游性质** | 号池模式(养 Claude Max 订阅账号轮询),非官方 API |
| **主力渠道** | 泽西同学 **VIP 分组** — Opus 成本 ¥2.20/M,四折下毛利 84.7% |
| **备用渠道** | 泽西同学 **默认分组** — Opus 成本 ¥4.40/M,四折下毛利 69.4% |
| **末档兜底** | **Claude 专属** — 2 倍默认价。2026-09 复查**仍在售**,需重测可用性 |
| **产品定位** | **仅编码 Agent 场景**(Claude Code/Cursor/Cline)。注入无法消除,通用 API 场景不可做 |
| **定价** | **官方 list price × 80%**(八折,两组同价,各自可用环境变量调),充值 $20/$50/$200 |
| **产品分组** | 用户建 key 时选:**Claude**(已上架) / **Codex**(待验证注入行为) |
| **毛利率** | Claude 组 **92.5%** · Codex 组 **97.8%**(主力分组均值) |
| **抗风险** | 降级到最贵兜底档仍有 **69.4%** 毛利;上游涨到 **6.5 倍**才触发涨价评估 |
| **净利率** | ⚠️ `docs/成本与风险.md` 整体待重算(基数混乱 + 支付费率未知) |
| **核心风险** | 号池会周期性被封 → 间歇性故障是日常,**故障转移是核心能力不是附加功能** |

---

## 目录结构

```
ai-gateway/
├── PROJECT_MAP.md                 本文件
├── docs/                          设计文档(见上表)
│
├── web/                           Next.js 前台 + BFF  → Vercel
│   ├── .env.example               环境变量清单               ✅
│   ├── drizzle/                   建表 SQL(自动生成)         ✅
│   ├── app/
│   │   ├── (marketing)/           ── 公开页面 ──
│   │   │   ├── page.tsx               落地页(八折定位:省心+透明) ✅
│   │   │   ├── pricing/               定价页(逐模型 ours/list 对比) ✅
│   │   │   ├── docs/page.tsx          接入文档(CC/Cursor/SDK 同一页) ✅
│   │   │   │                          内容多了再拆子页,现在没必要
│   │   │   ├── status/                状态页(真实探测+24h可用率) ✅
│   │   │   │                          无数据时诚实说"无数据",
│   │   │   │                          绝不默认显示"一切正常"
│   │   │   └── legal/                 法务页 ×4                  ✅
│   │   │       ├── terms/  privacy/  refund/  aup/
│   │   │
│   │   ├── (auth)/                ── 认证 ── ✅
│   │   │   ├── login/                 登录                      ✅
│   │   │   └── register/              注册                      ✅
│   │   │                              (邮箱验证待定:还没有邮件服务)
│   │   │
│   │   ├── v1/                    ── 网关端点(用户的请求打这里) ── ✅
│   │   │   ├── messages/              Anthropic API(Claude Code) ✅
│   │   │   └── chat/completions/      OpenAI 兼容(Cursor/SDK)    ✅
│   │   │
│   │   ├── (dashboard)/           ── 控制台(登录后) ──
│   │   │   ├── layout.tsx             鉴权唯一入口 + 导航        ✅
│   │   │   └── dashboard/
│   │   │       ├── page.tsx           概览:余额/7日花费/key数    ✅
│   │   │       ├── keys/              API Key 管理(明文只给一次) ✅
│   │   │       ├── usage/             用量看板(柱状/排序条/命中率) ✅
│   │   │       └── billing/           充值 + 交易记录            ✅
│   │   │
│   │   ├── (ops)/                 ── 运营后台(只有你能看) ── ✅
│   │   │   └── ops-2f8a/              总览/模型/定价/用户/密钥    ✅
│   │   │       │                      门禁:账号 role=admin 才进,
│   │   │       │                      授权只能命令行 ops:grant ——
│   │   │       │                      网页提权入口本身就是漏洞温床
│   │   │       ├── groups/            产品分组(自定义,新建=新开产品线) ✅
│   │   │       │                      每条产品线挂到某个上游 + 自己的 key
│   │   │       └── credentials/       密钥配置(加密存库,存完即生效) ✅
│   │   │                              槽位按分组自动生成,
│   │   │                              另含任意 key×任意模型的实测面板
│   │   │
│   │   └── api/                   ── 服务端接口(BFF) ──
│   │       │  (认证/Key/充值都用 Server Action,不走 REST,少一层)
│   │       │   app/actions/auth.ts     注册/登录/登出            ✅
│   │       │   app/actions/keys.ts     Key 增删改禁              ✅
│   │       │   app/actions/billing.ts  发起充值                  ✅
│   │       │   app/actions/ops-secrets.ts 密钥存取/轮换          ✅
│   │       │   app/actions/ops-upstream-test.ts 上游实测(不绑分组) ✅
│   │       │   app/actions/ops-groups.ts  产品分组增删改（写库在 lib/pricing/group-store.ts）          ✅
│   │       │   app/actions/ops-upstreams.ts 上游供应商增删改       ✅
│   │       └── webhook/
│   │           └── [provider]/[secret]/  支付回调(路径带密钥+回查校验) ✅
│   │
│   ├── lib/
│   │   ├── upstreams.ts           上游供应商:地址+鉴权方式      ✅
│   │   │                          ⚠️ 鉴权按家配(bearer/x-api-key/raw),
│   │   │                             写死一种就只能接一家
│   │   │                          ⚠️ 不做跨上游自动故障转移 ——
│   │   │                             那要处理重试/计费归属/成本记账
│   │   ├── secrets/               运维密钥:加密存库,保存即生效   ✅
│   │   │   ├── crypto.ts              AES-256-GCM 加解密         ✅
│   │   │   ├── keys.ts                KEK 管理,用指纹而非版本号   ✅
│   │   │   ├── slots.ts               ⚠️ 槽位 = 固定几个 + 每分组一个,
│   │   │   │                              分组加一条这里自动多一个框
│   │   │   └── store.ts               读写+60秒缓存+环境变量兜底  ✅
│   │   │                              ⚠️ KEK 放环境变量,**故意不进库**
│   │   │                                 ——钥匙进库=挂在锁上
│   │   │                              ⚠️ KEK 与 AUTH_SECRET 分家:
│   │   │                                 换登录密钥不该毁掉上游 key
│   │   ├── newapi/                new-api 管理 API 封装(基于实测,非猜测) ✅
│   │   │   ├── client.ts              JWT 登录+缓存/超时/重试     ✅
│   │   │   ├── users.ts               建用户/查余额/加额度        ✅
│   │   │   ├── tokens.ts              建/删/改 key ⚠️key 永远脱敏 ✅
│   │   │   ├── logs.ts                拉用量日志 ⚠️字段待真实流量核对
│   │   │   └── channels.ts            渠道列表/测试/余额刷新     ✅
│   │   ├── gateway/               ⭐ 代理层(A 方案核心)          ✅
│   │   │   ├── proxy.ts               鉴权→余额→限流→转发→计费   ✅
│   │   │   ├── usage.ts               从响应/SSE 提取 token 数    ✅
│   │   │   └── meter.ts               落流水 + 日汇总            ✅
│   │   ├── auth/                  认证                          ✅
│   │   │   ├── password.ts            scrypt 哈希(Node 内置)     ✅
│   │   │   ├── session.ts             jose JWT + HttpOnly cookie ✅
│   │   │   ├── ops.ts                 运营后台独立门禁            ✅
│   │   │   └── dal.ts                 当前用户(鉴权唯一入口)      ✅
│   │   ├── keys.ts                我们自己签发的 key(只存哈希)    ✅
│   │   ├── rate-limit.ts          限流 ⚠️内存版,放量前须换 Redis ✅
│   │   ├── alert.ts               告警(Telegram,自动脱敏密钥)  ✅
│   │   ├── payment/               支付通道(可插拔)
│   │   │   ├── provider.ts            抽象接口 ⭐                ✅
│   │   │   ├── nowpayments.ts         加密货币收款(主力通道)    ✅
│   │   │   │                          ⚠️ 验签和别家相反:签的是
│   │   │   │                             **按 key 排序后重序列化**的 JSON,
│   │   │   │                             不是原始字节。照搬习惯写法永远验不过
│   │   │   │                          ⚠️ 两个 ID 各司其职:订单匹配用
│   │   │   │                             invoice_id(建单时有),回查用
│   │   │   │                             payment_id(付款后才生成,从
│   │   │   │                             已验签的回调里取)。按 invoice
│   │   │   │                             查的四个端点实测全不通
│   │   │   └── index.ts               通道选择                  ✅
│   │   ├── credits.ts             ⭐ 幂等入账(三道防线)        ✅
│   │   ├── db/
│   │   │   ├── schema.ts              5 张表定义                ✅
│   │   │   ├── index.ts               连接(单例池)              ✅
│   │   │   └── queries/
│   │   │       ├── orders.ts          订单查询                  ✅
│   │   │       ├── keys.ts            Key 查询(网关热路径)      ✅
│   │   │       ├── ledger.ts          流水与订单列表            ✅
│   │   │       ├── usage.ts           用量聚合                  ✅
│   │   │       └── ops.ts             运营指标(可支配现金等)     ✅
│   │   ├── pricing/               ⭐ 产品线数量不限,每条独立倍率
│   │   │   ├── types.ts               类型(含长上下文分档)       ✅
│   │   │   ├── groups.ts              产品分组:**查库**,后台可增删改 ✅
│   │   │   │                          代码里的 SEED_GROUPS 只在表
│   │   │   │                          为空时兜底,不是配置入口。
│   │   │   │                          每组带:倍率/上架/协议/密钥槽位
│   │   │   ├── models/claude.ts       5 个 Claude               ✅
│   │   │   ├── models/codex.ts        6 个 GPT(luna 故意不上架) ✅
│   │   │   ├── models/index.ts        汇总                      ✅
│   │   │   └── calculate.ts           按组倍率+按档位(唯一入口)  ✅
│   │   ├── site.ts                站点配置(品牌/域名)          ✅
│   │   ├── auth.ts                认证配置                    [阶段3]
│   │   ├── money.ts               金额换算(micro USD)          ✅
│   │   ├── env.ts                 环境变量校验(启动即校验)      ✅
│   │   ├── errors.ts              统一友好报错                 ✅
│   │   └── logger.ts              日志(自动脱敏密钥)            ✅
│   │
│   ├── ops/                       本地校验脚本(需读 app 代码,故放 web 内)
│   │   ├── check-pricing.ts       价格漂移校验    npm run check:pricing  ✅
│   │   ├── verify-idempotency.ts  幂等入账验证    npm run verify:idem    ✅
│   │   ├── verify-auth.ts         认证逻辑验证    npm run verify:auth    ✅
│   │   ├── verify-newapi.ts       new-api 联调    npm run verify:newapi  ✅
│   │   ├── verify-gateway.ts      网关端到端验证  npm run verify:gateway ✅
│   │   ├── channel-health.ts      渠道探测⭐      npm run ops:health     ✅
│   │   ├── balance-monitor.ts     余额水位告警    npm run ops:balance    ✅
│   │   ├── mock-upstream.mjs      假上游(测代理用) npm run mock:upstream ✅
│   │   └── seed-gateway-fixture.ts 造测试用户和 key                      ✅
│   │
│   └── components/
│       ├── marketing/             ── 已完成 ──
│       │   ├── nav.tsx                导航                      ✅
│       │   ├── footer.tsx             页脚(含合规披露)          ✅
│       │   ├── code-block.tsx         代码块(可复制)            ✅
│       │   ├── straight-answers.tsx   落地页「坦白讲」板块       ✅
│       │   │                          主动披露缺点换信任 ——
│       │   │                          八折下价格优势不足以单独成立
│       │   └── legal-page.tsx         法务页排版                ✅
│       ├── ops/                   运营后台组件
│       │   ├── secret-form.tsx        密钥填写框(只显尾号,不回显明文) ✅
│       │   ├── upstream-test.tsx      上游连通性实测按钮         ✅
│       │   └── kek-panel.tsx          加密密钥状态 + 轮换向导    ✅
│       └── dashboard/             控制台组件
│
└── ops/                           (已并入 web/ops/ —— 这些脚本都要读 app 代码,
                                    单独一套依赖不划算。VPS 上 cron 直接跑
                                    npm run ops:health / ops:balance)
    └── upstream-verify/           ⬜ 仍待写,需上游 key 才能测
        ├── check-cache.ts             缓存真实性验证
        ├── check-injection.ts         prompt 注入痕迹检测
        └── stress-test.ts             并发/限流压测
```

**另有 new-api(Docker)部署在美西 VPS,不在本仓库内,只做配置管理。**

---

## 模块职责速查

| 模块 | 一句话职责 |
|---|---|
| `app/(marketing)/` | 让访客理解产品并注册;通过 MoR 审核 |
| `app/(auth)/` | 用户身份(邮箱/OAuth),不依赖 new-api |
| `app/(dashboard)/` | 用户自助:看余额、管 key、查用量、充值 |
| `app/(ops)/` | **你的运营后台**:可支配现金/备货天数/毛利/拒付。独立密钥保护 |
| `app/api/webhook/` | 收款回调 → 幂等入账 → 调 new-api 加额度 |
| `lib/newapi/` | **唯一**与 new-api 通信的地方,别处不直接调 |
| `lib/gateway/` | ⭐ 用户请求的入口。**new-api 只是渠道路由器**,身份/余额/限流/计费全在这里 |
| `lib/keys.ts` | 我们自己签发 key。明文只在创建时给一次,库里只存 SHA-256 |
| `lib/payment/` | 支付通道抽象,换支付商只改这一层。**webhook 内容一律不信,回查支付商确认** |
| `lib/credits.ts` | **幂等入账**:回查校验 + 行级锁 + 状态幂等,重复回调不会重复加钱 |
| `lib/pricing/` | 售价按**产品分组**倍率 + **长上下文档位**;成本按**上游分组**。三者别混 |
| `ops/balance-monitor/` | 防止上游余额耗尽导致全站宕机 |
| `ops/upstream-verify/` | 每周验证上游没有变质(注入/缓存/价格) |
| `ops/channel-health/` | **每5分钟探测全部分组**,号池炸了立刻告警并切渠道 |

---

## 铁律(每次改动都要遵守)

1. **单文件不超过 200 行**,超了就拆
2. **密钥走环境变量**,`.env` 必须在 `.gitignore`
3. **支付 Webhook 必须幂等** —— 靠 `orders.external_id` 唯一索引
4. **`credit_ledger` 只加不改** —— 余额 = 流水求和,不存余额字段
5. **每 key 日额度 + RPM 限流**必须开,防刷防跑费
6. **不存 prompt 内容**,只记 token 数(GDPR 友好 + 是卖点)
7. **报错对用户友好**,原始堆栈和上游信息只进日志
8. **只有 `lib/newapi/` 能调 new-api**,其他模块不许绕过

---

## 当前进度

### 已完成(本地全部验证通过)

- [x] 上游完整验证 · ⚠️ 2026-08 版,上游已从 4 个分组变成 14 个,待重跑
- [x] 定价设计(四折,进货毛利 84.9%)+ 价格漂移自动校验
- [x] **阶段0 地基** · **阶段1 落地页+法务页**(已部署 globalrouterai.com)
- [x] **阶段2 网关** — 代理层/流式 SSE/故障降级 503。**渠道配置待 VPS**
- [x] **阶段3 认证 + Key 管理** — scrypt/jose 会话/自签发 key
- [x] **阶段4 支付** — NOWPayments 加密货币通道,自检 6 项已通过 5 项
      (剩的那项是 IP 白名单挡住「查余额」,**刻意保留** —— 收款不受影响,
       而提现受 IP 保护,别人偷了 key 也提不走钱)。**待一笔真实付款验证**
- [x] **阶段5 用量看板 + 运营后台** `/ops-2f8a`
- [x] **阶段6 Status 页 + 渠道探测 + 余额监控**

### 验证脚本(改完代码跑一遍)

| 命令 | 验什么 |
|---|---|
| `npm run check:pricing` | 上游进货价 + 官方 list 价有没有漂移 |
| `npm run verify:idem` | 并发重复回调只加一次钱 |
| `npm run verify:auth` | 密码哈希 / 会话签名 / 注册约束 |
| `npm run verify:newapi` | 对真实 new-api 实例联调 |
| `npm run verify:gateway` | 网关 12 项(鉴权/降级/流式/计费精度/key 生命周期) |

### ⬜ 还没做 / 被外部条件卡住

| 事项 | 卡在哪 |
|---|---|
| 邮箱验证 + 送 $1 | 没有邮件服务;且**送不送 $1 两份文档打架,待你拍板** |
| Google OAuth | 没有 GOOGLE_CLIENT_ID |
| `ops/upstream-verify/` 三个脚本 | 需要上游 key 才能测注入/缓存 |
| 记录请求实际走的分组 | 需确认 new-api 能否在响应头透出渠道 |
| `logs.ts` 字段核对 | 需要真实流量 |
| 限流换 Redis/Postgres | 内存版在 Vercel 多实例下会被绕过 |

### 🔴 上线前你必须亲自做的

1. **买美西 VPS** + 部署 new-api + 配 3 个渠道
2. **开 Supabase/Neon**,把 `DATABASE_URL` 换掉
3. **new-api 后台确认合规条款** —— 不做的话用户付了钱加不上额度
4. **建服务令牌**填进 `NEWAPI_SERVICE_KEY`(接口拿不到明文,只能手工复制)
5. **跑一笔真实充值**($20,上游最低 18.55)—— 这笔钱不是白花,
   会变成你自己账户里的额度,正好拿来测 API
   ⚠️ nexapay 已下线:实测是 $79/月订阅制入金聚合器,不是按笔收费的网关,
      且其通道(Transak/Banxa/Ramp)要求**终端用户做 KYC**
6. **部署修复后的 sonnet-5 价格** —— 线上仍在展示作废的 $3/$15
7. 配 `TELEGRAM_BOT_TOKEN` / `CHAT_ID`,否则告警只进日志

### 本地开发环境

```bash
docker start ai-gw-pg new-api     # Postgres :55432 · new-api :3001
npm run dev                        # :3000
npm run mock:upstream              # 假上游 :3099,测代理用
```
