# 部署到 Vercel（yunmengapi.com）

和 Docker 方案二选一。Vercel 只跑网站和网关，数据库、定时任务要另外配。

## 一、准备
1. 托管 PostgreSQL：Vercel 后台 Storage → 接入 Neon（区域选新加坡/香港附近）。记下两个地址：
   - 连接池地址（pooled）→ `YUNMENG_DATABASE_URL`
   - 直连地址（unpooled）→ `YUNMENG_MIGRATE_DATABASE_URL`（建表迁移用咨询锁，不能走连接池代理）
2. Vercel 项目根目录设为 `web`。函数区域固定香港（`vercel.json` 的 `hkg1`）。
3. 视频补查每分钟一次需要 Pro 套餐（Hobby 的定时任务每天最多一次，部署会失败）。

## 二、环境变量（Vercel → Settings → Environment Variables）
与 `.env.example` 相同，另加：
- `YUNMENG_DEPLOY_MODE=production`
- `YUNMENG_DATABASE_URL`、`YUNMENG_MIGRATE_DATABASE_URL`
- `YUNMENG_TRUSTED_PROXIES=1`（Vercel 会改写 X-Forwarded-For 为真实客户端 IP）
- `CRON_SECRET`：`openssl rand -hex 24`，Vercel Cron 调用时自动带上
- `APP_URL=https://yunmengapi.com`，`YUNMENG_API_ORIGIN` 按需
- 上线前 `YUNMENG_LIVE_GATEWAY=off`、`YUNMENG_PUBLIC_GATEWAY=off`

预览环境请用单独的数据库（Neon 分支），不要指向生产库。构建时会先执行 `ops/migrate.mjs` 建表/升级。

## 三、与 Docker 方案的差别
- 连接池：检测到 Vercel 自动每实例 2 条连接、关闭预编译语句（`lib/db/index.ts`）。
- 定时任务：`/api/cron/poll-videos`（每分钟）、`/api/cron/prune-rate`（每天），只认 `CRON_SECRET`。
- 单次请求最长 300 秒。客户端中途断开后，Vercel 不保证继续读完上游，极少数请求会进入「异常对账」等人工处理，账本不会错。
- Vercel 在国内访问不如香港服务器稳定。

## 四、老站 new-api 用户迁移
只迁用户（邮箱、原密码）和余额（500000 额度 = ¥1），不迁 API Key 和分组。
1. 在老服务器导出数据库，恢复到本机一个临时库。
2. 演练：`NEWAPI_DATABASE_URL=postgres://…/临时库 YUNMENG_DEPLOY_MODE=production YUNMENG_DATABASE_URL=… npm run migrate:newapi`
3. 核对报告（人数、总余额、无邮箱用户、邮箱冲突），加 `--apply` 正式写入；重复执行不会重复入账。

## 五、切换域名
旧站暂停充值和调用 → 导出最终数据 → 正式迁移 → Vercel 项目加域名 yunmengapi.com、www、api、console，DNS 改为 Vercel 给的记录 → 观察。旧服务器保留几天，出问题把 DNS 指回去。
