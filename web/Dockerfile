# 云梦API 生产镜像（3C）。构建：docker compose build；首次启动自动执行数据库迁移。
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM deps AS build
COPY . .
# 构建期占位地址：postgres 客户端惰性连接，构建过程不访问数据库。
ENV NEXT_TELEMETRY_DISABLED=1 YUNMENG_DEPLOY_MODE=production YUNMENG_DATABASE_URL=postgres://build:build@127.0.0.1:5432/build
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

FROM node:22-alpine AS run
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 YUNMENG_DEPLOY_MODE=production PORT=3000
RUN addgroup -S app && adduser -S app -G app && mkdir -p /data/media && chown app:app /data/media
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build --chown=app:app /app/.next ./.next
COPY --from=build /app/public ./public
COPY --from=build /app/next.config.ts ./next.config.ts
COPY --from=build /app/drizzle-cny ./drizzle-cny
COPY --from=build /app/ops/migrate.mjs ./ops/migrate.mjs
USER app
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["sh", "-c", "node ops/migrate.mjs && exec node_modules/.bin/next start -H 0.0.0.0 -p ${PORT}"]
