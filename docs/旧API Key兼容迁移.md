# 旧 API Key 兼容迁移（隔离演练）

当前仅兼容已核实用户凭证、标准 sk- + 48 字符、启用、无限额、永久有效且无 IP、模型或自动分组限制的旧密钥。旧站 disabled/deleted 不导入，受限或不明字段阻塞整批。源站实际版本需核验；本阶段不读取生产数据，不允许生产 apply。

1. 先完成旧站用户和余额迁移演练及隔离库迁移。准备明确的旧用户组/旧令牌组到新产品组与授权文本模型的私有 JSON 数组，逐项人工核对旧站真实模型权限。不要提交仓库。
2. 示例结构（虚构）：[{"userGroup":"default","tokenGroup":"default","targetGroup":"test-group","models":["fixture-model"]}]。空 tokenGroup 仅在人工确认继承权限后填写。禁止自动分组；同一用户组和令牌组只允许一条映射。
3. 设置只读 NEWAPI_DATABASE_URL、NEWAPI_KEY_MAPPING_FILE 后，在 web 中运行 npm run migrate:newapi-keys。确认全部阻塞处理且指纹正确，再仅在隔离目标运行 npm run migrate:newapi-keys -- --apply PLAN_HASH。
4. 旧 token 只在迁移进程内转换为 SHA-256，目标不保存明文；输出不包含 token 或哈希。旧密钥只允许指定文本模型，不自动扩大到新模型、图片、视频或余额查询。已撤销密钥不会被重复迁移恢复。
5. 正式生产仍须确认真实 schema、实际格式、账户和分组权限，冻结旧站写入、核对旧密钥撤销状态并完成端到端实测。有限额度、有限有效期、IP/模型限制、auto 分组及旧密钥特殊后缀尚未支持；不得将这些密钥当作无限制密钥。
