# 前后端对接清单（design-preview ↔ CarbonLedger API）

本文记录 `design-preview` 界面与后端实际接口的对应关系，以及本地验收方式。
当前仓库只有一个前端 `design-preview`，旧版 `web/` 工作区已于本次重构下线。

## 账号与审计

- `PATCH /api/auth/password`：`{ currentPassword, newPassword }`，新密码 8–100 位，当前密码错误返回 400；成功后写入审计 `PASSWORD_CHANGED`。
- `GET /api/admin/audit-logs?limit=200`：管理员只读，返回最近的操作日志（含 `actor`）。管理端「操作日志」页签使用。

## 项目权限（`PROJECT_ACCESS_MODE`，默认 `shared`）

- 默认 `shared`：任何已审批用户都能看到并读写全部项目；`accessRole` 对非创建者返回 `EDITOR`。
- 删除项目（`DELETE /projects/:id`）与成员管理（`/projects/:id/members`）始终只对创建者或管理员开放，其他用户返回 403。
- 切到 `owner` 模式可恢复 OWNER / EDITOR / VIEWER 的按成员隔离。

## 本地验收方式

```bash
# 1. 后端（端口 3100，演示库自带 6 个项目）
cd server
DATABASE_URL='file:<repo>/server/prisma/demo.db' \
JWT_SECRET='<至少 32 字符>' HOST=127.0.0.1 PORT=3100 node dist/main.js

# 2. 前端（端口 4180，/api 默认代理到 127.0.0.1:3100）
cd design-preview
npm run build
npx vite preview --port 4180 --host 127.0.0.1

# 3. 契约与界面验收
npm run check                         # typecheck + 178 个后端用例 + 构建
npm run smoke:ui                      # 登录后走完九页：无异常、无横向溢出、已下线入口不存在
```

`JWT_SECRET` 在非 test/development 环境必须 ≥32 字符，否则启动即失败。

## 接口对应关系

### 认证与账号

| 前端动作 | 接口 | 说明 |
| --- | --- | --- |
| 登录 | `POST /api/auth/login` | 返回 `accessToken` + `user`；仅 `APPROVED` 可登录，连续失败会临时锁定 |
| 恢复会话 | `GET /api/auth/me` | 携带 Bearer 令牌刷新用户信息 |
| 注册申请 | `POST /api/auth/register` | 含 `displayName`/`organization`/`applicationReason`，返回 `PENDING` |
| 管理员待审批 | `GET /api/admin/users/pending` | 展示姓名、单位、申请理由、提交时间 |
| 通过 / 拒绝 | `POST /api/admin/users/:id/approve`、`/reject` | 状态变更与站内通知在同一事务内完成 |
| 账号列表 | `GET /api/admin/users` | 含 `displayName`、`lastLoginAt`，不含密码散列 |
| 审计日志 | `GET /api/admin/audit-logs?limit=` | 每条含 `actor`（操作人） |

### 项目

| 前端动作 | 接口 | 说明 |
| --- | --- | --- |
| 项目目录 | `GET /api/projects` | 含 `accessRole`(OWNER/EDITOR/VIEWER)、`recordCount`、`workflowStatus` |
| 工作台统计 | `GET /api/projects/dashboard` | 项目数、建筑面积、记录数、状态分布、最近项目 |
| 新建项目 | `POST /api/projects` | 可带 `outputValueWanYuan`、`workflowStatus` |
| 打开项目 | `GET /api/projects/:id` | 项目信息页表单回填来源 |
| 保存基本信息 | `PATCH /api/projects/:id` | 同上字段 |
| 项目状态 | `PATCH /api/projects/:id/workflow-status` | 项目信息页下拉直接调用，卡片与标题徽标同步 |
| 删除项目 | `DELETE /api/projects/:id` | 仅真实 owner |
| 项目图片 | `POST/DELETE /api/projects/:id/model-image` | multipart，≤10MB，存 data URL |
| 成员管理 | `GET/POST /api/projects/:id/members`、`PATCH/DELETE .../members/:userId` | 仅 owner；仅 APPROVED 账号；角色 EDITOR/VIEWER |

### 四阶段记录

| 阶段 | 列表 | 新增 | 删除 | 导入 / 导出 |
| --- | --- | --- | --- | --- |
| 建材 | `GET /projects/:id/build-materials` | `POST` 同名 | `DELETE /:recordId` | `POST /imports/build-materials`、`GET /exports/build-materials` |
| 运输 | `GET /projects/:id/transport-records` | 同上 | 同上 | 同上（transport-records） |
| 施工 | `GET /projects/:id/construction-records` | 同上 | 同上 | 同上（construction-records） |
| 回收 | `GET /projects/:id/recycling-records` | 同上 | 同上 | 同上（recycling-records） |

记录 DTO 只接受 `dataSource`（≤500）；`reviewStatus` 字段已随「提交核算」下线一并移除。

导入去重规则（重复导入不会产生重复行）：

| 阶段 | 去重键 |
| --- | --- |
| 建材 | 材料名称 + 类别 |
| 运输 | 车辆名称 + 运输货物 |
| 施工 | 机械名称 |
| 回收 | 回收材料 + 材料类别 |

### 核算与报告

| 前端动作 | 接口 | 说明 |
| --- | --- | --- |
| 工作区整包数据 | `GET /api/projects/:id/analysis/workspace` | `projectInfo`、`factors`、四阶段记录、`summary`（build/transport/construction/recycling/emission/cost） |
| 报告封面元数据 | `GET`/`PATCH /api/projects/:id/reports/metadata` | 报告编号、编制/委托单位、基准期、签发日期、编制/审核/批准人 |
| 当前报告 | `GET /projects/:id/reports/current/{word,excel,pdf}` | 返回文件字节；每次导出自动留存快照 |
| 导出留痕 | `GET /projects/:id/reports/snapshots` | 返回最近 50 次导出的 `reportNumber`、`dataFingerprint`、`createdAt` |
| 标准目录 | `GET /api/standards/transport-factors`、`/construction-machinery` | 公开接口，新增记录表单下拉使用 |

报告可复现口径：

- 每次导出把当时的完整快照写入 `ReportSnapshot` 表，界面上不提供版本管理。
- 快照指纹为业务数据的 SHA-256 前 12 位（不含导出时间与操作人）：同一批数据重复导出指纹相同，数据改动后指纹改变。
- Word / PDF 封面与 Excel 封面页都会写出「导出时间」与「数据指纹」，可据此核对两份同编号报告是否来自同一批数据。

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
- 施工记录 `emissionAmount` 以 **kgCO₂e** 存库，展示需 `/1000` 转为 tCO₂e；这是唯一以 kg 存储的阶段。
- 成本字段统一为 **万元**，前端不得再次除以 10000。
- `unitAreaNetEmission` 为 **kgCO₂e/㎡**；`unitAreaNetCostYuanPerM2` 为 **元/㎡**。
- `emissionPerOutputValue` 为 **tCO₂e/万元**，产值为空或非正时为 `null`。

## 已下线的接口（避免再被引用）

| 接口 | 状态 |
| --- | --- |
| `GET /api/projects/:id/versions` 及 `POST`/`PATCH`/`DELETE` 同名 | 已删除（版本管理整体下线） |
| `GET /api/projects/:id/reports/:versionId/{excel,pdf}` | 已删除 |
| `GET /api/projects/:id/ledger`、`PATCH .../ledger/:stage/:recordId/status`、`POST .../ledger/submit` | 已删除（提交核算下线） |

## 验收结论

- `npm run check`：`shared` 与 `server` 类型检查、29 个测试文件 / 178 个用例、构建全部通过。
- `npm run smoke:ui`：登录后逐页检查九个页面，桌面与 390px 宽度下无横向溢出、无未捕获异常，且「提交核算」「版本管理」等已下线入口确认不存在。