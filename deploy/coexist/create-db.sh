#!/usr/bin/env bash
# 在老站 postgres 容器里建新版本专用的账号和库（可重复执行）。
# 只新建，不改老站的库和账号；新账号对老库没有任何权限。
# 用法：YUNMENG_NEXT_DB_PASSWORD=xxx bash create-db.sh
set -euo pipefail
: "${YUNMENG_NEXT_DB_PASSWORD:?请设置 YUNMENG_NEXT_DB_PASSWORD}"
[[ "$YUNMENG_NEXT_DB_PASSWORD" =~ ^[A-Za-z0-9]+$ ]] || { echo "密码只能是字母数字（用 openssl rand -hex 24 生成）"; exit 1; }
PG_USER=$(sudo docker exec postgres printenv POSTGRES_USER)
psql() { sudo docker exec -i postgres psql -v ON_ERROR_STOP=1 -U "$PG_USER" -d postgres -tA "$@"; }

if [ -z "$(psql -c "SELECT 1 FROM pg_roles WHERE rolname='yunmeng_next'")" ]; then
  psql -c "CREATE ROLE yunmeng_next LOGIN PASSWORD '$YUNMENG_NEXT_DB_PASSWORD'" >/dev/null
  echo "已创建账号 yunmeng_next"
else
  echo "账号 yunmeng_next 已存在，跳过"
fi
if [ -z "$(psql -c "SELECT 1 FROM pg_database WHERE datname='yunmeng_next'")" ]; then
  psql -c "CREATE DATABASE yunmeng_next OWNER yunmeng_next" >/dev/null
  echo "已创建库 yunmeng_next"
else
  echo "库 yunmeng_next 已存在，跳过"
fi
# 老站的表都归老账号所有、没有授权给别人，新账号连上老库也读不到任何数据，所以不改老库权限。
echo "完成"
