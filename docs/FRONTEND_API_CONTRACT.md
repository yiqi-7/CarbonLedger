# 前后端对接清单（design-preview ↔ CarbonLedger API）

本文记录 `design-preview` 原型界面与后端实际接口的对应关系，以及本地验收方式。
所有条目均已在本地全栈（前端 `vite preview` + 后端 NestJS + 独立 SQLite）实测通过。

## 本地验收方式

```bash
# 1. 独立数据库
cd Project_T/CarbonLedger-style
DATABASE_URL='file:.../server/prisma/local-integration.db' npx prisma db push --schema server/prisma/schema.prisma --skip-generate

# 2. 后端（端口 3100，首次启动自动创建 ADMIN_USERNAME/ADMIN_PASSWORD 管理员）
cd server
DATABASE_URL='file:.../server/prisma/local-integration.db' \
JWT_SECRET='local-integration-carbonledger-2026-7e1af98c9e' \
ADMIN_USERNAME=admin ADMIN_PASSWORD=admin HOST=127.0.0.1 PORT=3100 node dist/main.js

# 3. 前端（端口 4180，/api 代理到 3100）
cd design-preview
CARBON_API_TARGET=http://127.0.0.1:3100 npx vite preview --port 4180 --strictPort --bypass-lock

# 4. 契约验收（全部通过输出 LOCAL INTEGRATION PASSED）
node ../../../../local-contract-check.mjs
```

`JWT_SECRET` 在非 test/development 环境必须 ≥32 字符，否则启动即失败。

## 接口对应关系

### 认证与账号

| 前端动作 | 接口 | 说明 |
| --- | --- | --- |
| 登录 | `POST /api/auth/login` | 返回 `accessToken` + `user`；仅 `APPROVED` 可登录 |
| 恢复会话 | `GET /api/auth/me` | 携带 Bearer 令牌刷新用户信息 |
| 注册申请 | `POST /api/auth/register` | 含 `displayName`/`organization`/`applicationReason`，返回 `PENDING` |
| 管理员待审批 | `GET /api/admin/users/pending` | 展示姓名、单位、申请理由、提交时间 |
| 通过 / 拒绝 | `POST /api/admin/users/:id/approve`、`/reject` | 状态变更与站内通知在同一事务内完成 |
| 账号列表 | `GET /api/admin/users` | 含 `displayName`、`lastLoginAt`，不含密码散列 |
| 审计日志 | `GET /api/admin/audit-logs?limit=` | 每条含 `actor`（操作人） |

### 项目

| 前端动作 | 接口 | 说明 |
| --- | --- | --- |
| 项目目录 | `GET /api/projects` | 含 `accessRole`(OWNER/EDITOR/VIEWER)、`recordCount`、`workflowStatus`、`latestVersion` |
| 工作台统计 | `GET /api/projects/dashboard` | 项目数、建筑面积、记录数、状态分布、最近项目 |
| 新建项目 | `POST /api/projects` | 可带 `outputValueWanYuan`、`workflowStatus` |
| 打开项目 | `GET /api/projects/:id` | 项目信息页表单回填来源 |
| 保存基本信息 | `PATCH /api/projects/:id` | 同上字段 |
| 项目状态 | `PATCH /api/projects/:id/workflow-status` | 仅状态标签，不驱动记录复核 |
| 删除项目 | `DELETE /api/projects/:id` | 仅真实 owner |
| 项目图片 | `POST/DELETE /api/projects/:id/model-image` | multipart，≤10MB，存 data URL |
| 成员管理 | `GET/POST /api/projects/:id/members`、`PATCH/DELETE .../members/:userId` | 仅 owner；仅 APPROVED 账号；角色 EDITOR/VIEWER |

### 四阶段记录

| 阶段 | 列表 | 新增 | 删除 | 导入 / 导出 |
| --- | --- | --- | --- | --- |
| 建材 | `GET /projects/:id/build-materials` | `POST` 同名 | `DELETE /:recordId` | `POST /imports/build-materials`、`GET /exports/build-materials` |
| 运输 | `GET /projects/:id/transport-records` | 同上 | 同上 | 同上（transport-records） |
| 施工 | `GET /projects/:id/construction-records` | 同上 | 同上 | 同上（construction-records） |
| 回收 | `GET /projects/:id/recycling-records` | 同上 | 同上 | 无导入导出（正文提示不提供按钮） |

记录 DTO 支持 `dataSource`（≤500）与 `reviewStatus`（`DRAFT`/`PENDING_REVIEW`/`VERIFIED`），省略时用数据库默认值。

### 核算、台账与报告

| 前端动作 | 接口 | 说明 |
| --- | --- | --- |
| 工作区整包数据 | `GET /api/projects/:id/analysis/workspace` | `projectInfo`、`factors`、四阶段记录、`summary`（build/transport/construction/recycling/emission/cost） |
| 台账 | `GET /api/projects/:id/ledger` | 统一 tCO₂e；`statistics.statusCounts` 统计复核状态 |
| 单条复核 | `PATCH /api/projects/:id/ledger/:stage/:recordId/status` | 跨项目 id 返回 404 |
| 提交复核 | `POST /api/projects/:id/ledger/submit` | 四表单事务，`DRAFT`→`PENDING_REVIEW`，幂等 |
| 保存版本 | `POST /api/projects/:id/versions` | 可选 `name`(≤120)、`changeNote`(≤2000)，保存后名称与说明写入不可变快照 |
| 版本列表 | `GET /api/projects/:id/versions` | `versionNumber`/`name`/`changeNote`/`netEmission`/`totalCost`/`createdAt`/`createdBy` |
| 版本详情 | `GET /api/projects/:id/versions/:versionId` | 快照字段平铺（`project`/`summary`/四阶段记录） |
| 重命名 / 删除 | `PATCH`/`DELETE /api/projects/:id/versions/:versionId` | |
| 当前报告 | `GET /projects/:id/reports/current/{word,excel,pdf}` | 返回文件字节 |
| 版本报告 | `GET /projects/:id/reports/:versionId/{excel,pdf}` | 无版本 Word |
| 标准目录 | `GET /api/standards/transport-factors`、`/construction-machinery` | 公开接口，新增记录表单下拉使用 |

### 通知

| 前端动作 | 接口 |
| --- | --- |
| 通知列表 | `GET /api/notifications?limit=50`（1..100） |
| 未读数 | `GET /api/notifications/unread-count` → `{ count }` |
| 标记已读 | `PATCH /api/notifications/:id/read`（幂等，保留首次时间） |
| 全部已读 | `POST /api/notifications/read-all` → `{ count }` |

他人通知与不存在的通知统一返回 404。

## 单位与口径（前端展示必须遵守）

- 建材、运输排放 = `活动数据 × 因子 / 1000`，因子单位为 `kgCO₂e/单位`。
- 施工记录 `emissionAmount` 以 **kgCO₂e** 存库，展示需 `/1000` 转为 tCO₂e；台账接口已换算。
- 成本字段统一为 **万元**，前端不得再次除以 10000。
- `unitAreaNetEmission` 为 **kgCO₂e/㎡**；`unitAreaNetCostYuanPerM2` 为 **元/㎡**。
- `emissionPerOutputValue` 为 **tCO₂e/万元**，产值为空或非正时为 `null`。

## 本地实测结论

`local-contract-check.mjs` 覆盖 60 余项断言：登录/会话、项目 CRUD 与状态、四阶段记录写入与单位换算、
工作区汇总、台账复核流、版本元数据与快照、8 个报告/导出下载、注册审批与通知、EDITOR/VIEWER 权限矩阵、
审计日志操作人、标准目录，全部通过。浏览器端另有 `verify-local-browser.mjs` 实测页面交互
（登录 → 目录 → 工作区各页 → 版本详情 → 新增/删除记录 → 项目信息回填），无 4xx 与 JS 异常。