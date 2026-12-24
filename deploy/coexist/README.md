# 新版本与老站共存部署（测试地址 beta.yunmengapi.com）

老站（new-api）在 `/opt/yunmeng/deploy`，占着 80/443。新版本放在 `/opt/yunmeng-next`，
不另起 Caddy 和 Postgres，只往老站里"加"东西，老站的路由、容器、库都不动。

## 一次性准备
1. DNS：加一条 A 记录 `beta` → 服务器 IP。
2. 建库（老 postgres 容器里新建独立账号和库）：
   `YUNMENG_NEXT_DB_PASSWORD=$(openssl rand -hex 24) bash create-db.sh`，把这个密码写进 `.env` 的 YUNMENG_DATABASE_URL。
3. `cp .env.example .env` 按注释填写。

## 发布一个版本（在 Mac 上）
```bash
TAG=$(git rev-parse --short HEAD)
docker build --platform linux/amd64 -t yunmeng-next:$TAG web
docker save yunmeng-next:$TAG | gzip | ssh 服务器 'gunzip | sudo docker load'
# 服务器上：改 .env 的 YUNMENG_NEXT_TAG=$TAG，然后
cd /opt/yunmeng-next && sudo docker compose up -d   # 启动时自动建表/迁移
```

## 生成的图片、视频存在哪里
存在 Docker 卷 `yunmeng-next_media`（容器内 `/data/media`），约 24 小时后自动删除，不用备份。
首次发布这个功能前先看磁盘：`df -h /`，至少要有 2 GB 空闲再加上打算留给它的空间；不够就在 `.env` 调小 `YUNMENG_MEDIA_MAX_MB`。
单个视频按最大 500 MB 预留，所以总量要设在 600 以上，否则视频不会保存。查看占用：`sudo docker exec yunmeng-next du -sh /data/media`。

## 接入老 Caddy（只第一次）
1. 备份：`cp /opt/yunmeng/deploy/Caddyfile /opt/yunmeng/deploy/Caddyfile.bak-日期`
2. 把 `Caddyfile.snippet` 追加到老 Caddyfile 末尾。注意要原地追加（`cat >>`），
   不能用会替换文件的编辑器保存，否则容器里挂载的还是旧文件。
3. 先校验再热加载（不重启容器，老站不断线）：
   `sudo docker exec caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile`
   `sudo docker exec caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile`

## 授权管理员
先在测试站注册，然后：
`sudo docker exec postgres psql -U yunmeng_next -d yunmeng_next -c "update users set role='admin' where email='你的邮箱'"`

## 回退
删掉 Caddyfile 里 beta 那一段并 reload；`cd /opt/yunmeng-next && sudo docker compose down`。
彻底删除测试数据：`DROP DATABASE yunmeng_next; DROP ROLE yunmeng_next;`

## 迁移老站用户、余额和密钥（在服务器上跑，别经隧道，跨境连接会卡住）
1. Mac 上打包：`cd web && npx esbuild ops/migrate-newapi.ts --bundle --platform=node --format=cjs --target=node22 --external:postgres --external:drizzle-orm --external:bcryptjs --outfile=migrate-newapi.cjs`，传到 `/opt/yunmeng-next/`。
2. 服务器上把老库拷一份成 `newapi_snapshot`（属主 yunmeng_next，pg_dump --no-owner），然后
   `bash run-migrate-newapi.sh --groups=老分组:新分组,…`（演练），确认后加 `--apply`。可重复执行，不会重复导入。
3. 用完 `DROP DATABASE newapi_snapshot`。

## 正式切换（2026-12-16 已执行）

1. `Caddyfile.maintenance`：营销站照常，console / api 返回 503 维护页；先备份现有 Caddyfile（`Caddyfile.bak-cutover-时间`）。
2. 备份两个库到 `/opt/yunmeng/backups/`（pg_dump -Fc，root 600）。
3. 停 yunmeng-next，清掉演练迁移的数据（只留管理员账号和分组 / 价格 / 路由 / 上游 Key 配置）。
4. 老库拷成 `newapi_snapshot`，`bash run-migrate-newapi.sh`（演练）→ `--apply`（用户、余额、密钥、未用卡密），删掉 snapshot。
5. `.env`：`APP_URL=https://yunmengapi.com`，`YUNMENG_PUBLIC_GATEWAY=on`，`YUNMENG_LIVE_GATEWAY=on`，重建容器。
6. `Caddyfile.cutover` 覆盖 Caddyfile（保持 inode），`caddy reload`。yunmengapi.com 与 api. 指向新站；www、console、beta 跳转。

**回退**：`sudo sh -c "cat Caddyfile.bak-cutover-时间 > Caddyfile"` 后 `docker exec caddy caddy reload --config /etc/caddy/Caddyfile`。老站容器一直在运行。注意切换后新站上的消费和充值不会回到老站。
