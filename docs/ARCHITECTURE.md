# CarbonLedger 架构设计

## 1. 总体架构

```
┌──────────────────┐     HTTP/JSON      ┌──────────────────┐   Prisma   ┌──────────┐
│ design-preview   │ ─────────────────▶ │  server (NestJS) │ ─────────▶ │ Database │
│ Vue 3 + Vite     │  JWT Bearer 认证    │  REST API        │  SQLite    │          │
└──────────────────┘                    │  权威计算 / 导出    │  (可换 PG)  └──────────┘
                                        └────────┬─────────┘
                                                 │ exceljs / pdfkit / 手写 OOXML
                                                 ▼
                                    Word / PDF / Excel 文件（内存生成后流式返回）
```

- **所有业务数据、权威核算计算与报告生成都在服务器执行**；浏览器仅做展示与交互。
- 核算引擎 `@carbonledger/shared` 只被 `server` 与测试引用，公式与旧项目完全一致；服务端结果是权威值，前端录入行里的预估仅用于即时反馈。
- 仓库只有一个前端 `design-preview`；旧的 `web/`（Vue Router + Pinia + Element Plus + customer iframe）已于本次重构下线。

## 2. 目录职责

| 位置 | 职责 |
|---|---|
| `packages/shared` | 领域类型、常量（能源类型/因子、默认运距）、核算引擎（派生字段、汇总、生命周期/成本分析、回收联动同步）、导入导出列定义 |
| `server` | NestJS 模块：auth（注册申请/审批/登录 JWT）、users（含管理端账号）、projects（项目 CRUD + 因子配置）、records（建材/运输/施工/回收）、analysis、reports（Word/PDF/Excel + 导出留痕）、import-export、notifications、audit（操作日志）、standards（标准因子目录）、health（liveness/readiness） |
| `design-preview` | Vue 3 + Vite 单页应用：登录/注册/待审批、项目目录、项目工作区（概览/信息/四个阶段/排放分析/成本分析/导出报告）、管理端（待审批账号、用户管理、因子填报、操作日志） |
| `scripts` | `smoke-production.mjs`（HTTP + CDP 生产冒烟）、`smoke-ui.mjs`（前端九页冒烟）、`deploy.sh`（固定 SHA 发布）、`backup-postgres.sh`（数据库备份）、`healthcheck.sh`（探活） |
| `deploy` | `carbon-ledger-healthcheck.{service,timer}`、`carbon-ledger-backup.{service,timer}` 四个 systemd unit（见 docs/DEPLOYMENT.md） |

## 3. 数据模型（Prisma）

| 表 | 说明 |
|---|---|
| `User` | username(唯一)、passwordHash(bcrypt)、remark、role(ADMIN/USER)、status(PENDING/APPROVED/REJECTED) |
| `Project` | 归属 ownerId；项目信息字段与旧版一致（名称、省/市区、地址、建筑面积、楼层、类型、结构、设计年限、起止日期、负责人、核算标准、模型图片 dataURL）；`workflowStatus` 字段已从 schema 与库中删除，响应不再返回 |
| `BuildFactorConfig` / `TransportFactorConfig` | 项目级因子配置（对应旧“建筑碳排配置/运输碳排配置”，转为项目级）；读写与旧版因子装载在 `projects/project-factors.service.ts`，权限委托 `ProjectsService` |
| `BuildMaterial` / `TransportRecord` / `ConstructionRecord` / `RecyclingRecord` | 四类业务记录；派生字段（排放量/总价等）由服务端按共享引擎计算后存储 |
| `RecyclingRecord.sourceBuildMaterialId` | 与建材记录外键式关联（自动联动）；`isCustomMaterial` 区分自定义记录 |
| `ReportSnapshot` | 导出报告时自动写入的快照（JSON 字符串）+ `reportNumber` + `dataFingerprint`；界面不提供版本管理 |
| `AuditLog` | 操作者、动作、目标、时间、结果 |

> 开发/测试期使用 SQLite（`server/prisma/schema.prisma` provider=sqlite）；部署时由 `scripts/deploy.sh` 生成临时的 postgresql schema 并执行 `prisma db push`（见 docs/DEPLOYMENT.md）。快照等 JSON 内容以字符串列存储，两种数据库通用。

## 4. 核算公式（与旧版 ProjectCarbonCal 完全一致）

| 项 | 公式 | 单位 |
|---|---|---|
| 建材排放 | `用量 × 碳排因子 ÷ 1000` | t |
| 建材总价 | `用量 × 成交价 ÷ 10000` | 万元 |
| 运输排放 | `运距 × 运输量 × 因子 ÷ 1000` | t |
| 运输总价 | `运距 × 运输单价 ÷ 10000`（旧版原式，未乘运输量） | 万元 |
| 施工能耗 | `台班数 × 单位台班能耗` | kWh 或 kg |
| 施工排放 | `能耗 × 能源因子`（电力 0.581 / 柴油 2.632 / 汽油 2.34），展示 ÷1000 | kg → t |
| 施工总价 | `台班数 × 台班单价 ÷ 10000` | 万元 |
| 回收减碳 | `回收量 × 回收因子 × 回收系数 ÷ 1000` | t |
| 回收残值 | `回收量 × 单价 ÷ 10000` | 万元 |
| 建材汇总 | 排放合计 / 成本合计 / 单位面积排放 `合计×1000÷面积` | t、万元、kg/m² |
| 运输汇总 | 合计 + 柴油/汽油分项与占比 | t、% |
| 施工汇总 | 台班合计、能耗/排放按能源分项与占比 | — |
| 回收汇总 | 减碳合计、回收量合计、利用率 `减碳÷建材排放×100`、残值合计 | — |
| 生命周期 | `建材 + 运输 + 施工/1000 − 回收` = 净排放 | t |
| 单位面积净排放 | `净排放 ×1000 ÷ 面积` | kg/m² |
| 总成本 | 建材 + 运输 + 施工总价 | 万元 |
| 单位成本碳排放 | `净排放 ÷ 总成本` | t/万元 |

回收自动联动（旧版 `syncRecyclingMaterialWithBuildMaterial` 行为）：

- 建材 `回收因子 > 0` → 自动创建/更新 `sourceBuildMaterialId` 关联的回收记录，初始回收量 = 建材用量；
- 建材用量改小 → 回收量收缩为 `min(现回收量, 建材用量)`；
- 建材回收因子归零或建材删除 → 关联回收记录移除（删除建材时同时移除同名无来源的非自定义回收记录）；
- 类别映射：金属/保温材料/玻璃沿用，其余为“其他”。

## 5. 认证与权限

- 注册申请：用户名（3–50 字符）+ 密码（6–100 位）+ 姓名（≤50）、单位 / 申请理由 / 备注（各 ≤200 字）→ `PENDING`；同名不可重复。
- 管理员审批 → `APPROVED` 后方可登录；`PENDING/REJECTED` 拒绝登录。
- JWT Bearer（默认 12h）；除注册/登录外全部接口需认证。
- 项目权限由 `PROJECT_ACCESS_MODE` 决定（默认 `shared`）：已审批用户可读写全部项目；设为 `owner` 后按成员角色（OWNER / EDITOR / VIEWER）隔离，详见 §9.4.1。
- 删除项目与成员管理限项目创建者；`shared` 模式下管理员同样可执行，`owner` 模式下仅 OWNER。权限判定集中在 `ProjectsService.assertAccess`，服务端强制校验，不依赖前端隐藏入口。
- 首位管理员由环境变量 `ADMIN_USERNAME` / `ADMIN_PASSWORD` 在启动时初始化。
- 密码 bcrypt 哈希存储；登录失败提示统一，不暴露账号是否存在。

## 6. 报告生成与导出留痕

- 报告有 Word / PDF / Excel 三种格式，均由同一份报告数据（`reports/report-data.ts`）驱动：封面 → 声明与签署 → 项目概况 → 2.1–2.4 分项 → 数据汇总与两张分析图。
- 导出始终使用**当前数据**，界面上不提供版本管理。
- 每次导出都会把当时的完整快照写入 `ReportSnapshot`，并计算数据指纹（业务数据 SHA-256 前 12 位，不含导出时间与操作人）。
- 报告封面写出「导出时间」与「数据指纹」：同一批数据重复导出指纹相同，数据改动后指纹变化，可据此核对两份同编号报告是否同源。
- 导出留痕通过 `GET /api/projects/:id/reports/snapshots` 查询，不提供界面。

## 7. 导入 / 导出（与旧版格式一致）

| 类型 | 工作表 | 规则 |
|---|---|---|
| 建材导入 | `建材生产碳排放量`（或 `材料清单`） | 表头含 材料名称/类型(材料类别)/用量(使用量)；必填缺失整次报错；类别默认单位映射；回收因子/系数可选默认 0 |
| 运输导入 | `运输碳排放量`（或 `运输记录清单/运输记录`） | 表头含 车辆名称(车辆)/运输货物/运输量/运距(运输距离/远距)/能源类型/碳排放因子(碳排因子)/运输单价(运输价)；单价表头含“万元”自动 ×10000；空/不完整行跳过计数 |
| 施工导入 | `施工碳排放量`（或 `工程台班清单`） | 表头含 机械名称/台班数/能源类型/单位台班能耗/碳排放因子/台班单价；台班数须正整数；不完整行跳过计数 |
| 清单导出 | `材料清单` / `运输清单` / `工程台班清单` | 列与旧版导出完全一致 |
| 报告导出 | 旧模板 `报告书导出.xlsx`（项目总览/建材/运输/施工/回收） | 改写单元格 + 插入数据行 + 打印区域 + 项目图片；另出 PDF |

文件上限 20MB；能源类型：运输为 柴油 / 汽油 / 电力 / 内燃 / 其他，施工为 电力 / 柴油 / 汽油。

## 8. 环境变量

| 变量 | 说明 | 默认 |
|---|---|---|
| `DATABASE_URL` | Prisma 连接串（dev: `file:./dev.db`） | — |
| `JWT_SECRET` | JWT 签名密钥 | dev 提供默认值，生产必须设置 |
| `JWT_EXPIRES_IN` | 令牌有效期，支持 `12h` 这类时长或秒数 | `12h` |
| `JWT_ISSUER` / `JWT_AUDIENCE` | 可选的签发者 / 受众声明，未设置则不写入 | 未启用 |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | 首位管理员初始化 | 启动时若不存在则创建 |
| `PORT` | 服务端口 | 3000 |
| `HOST` | 监听地址 | `0.0.0.0` |
| `CORS_ORIGINS` | 可信前端来源，逗号分隔 | 空（同源） |
| `PROJECT_ACCESS_MODE` | 项目权限模式：`shared`（已审批用户可读写全部项目）/ `owner`（按成员角色隔离） | `shared` |
| `TRUST_PROXY` | 反向代理信任配置，仅按实际拓扑设置 | 未启用 |
| `AUTH_LOGIN_RATE_LIMIT` / `AUTH_REGISTER_RATE_LIMIT` | 登录/注册的 IP 固定窗口请求数 | 30 / 20 |
| `AUTH_RATE_WINDOW_MS` / `AUTH_REGISTER_RATE_WINDOW_MS` | 上述限流窗口毫秒数 | 900000 / 3600000 |
| `REQUEST_TIMEOUT_MS` | 单请求超时 | 30000 |

## 9. 架构演进与依赖约束

### 9.1 总体架构：模块化单体（Modular Monolith）

CarbonLedger 采用模块化单体，而不是微服务。系统仍以一个 NestJS 服务部署，但业务按边界拆分为可独立演进的模块：

```text
Identity      auth / users / audit
Project       projects / factor configurations
Calculation   records / analysis / recycling synchronization
Snapshot      versions
Document      import-export / reports
```

选择模块化单体的原因：当前业务数据关系紧密，四类记录、分析、导出快照和报告之间存在强关联；保持单进程和单数据库可以避免分布式事务、跨服务认证和部署复杂度。模块边界稳定后，才评估是否需要独立部署某一能力。

### 9.2 依赖方向

依赖方向必须保持单向：

```text
server ──▶ @carbonledger/shared
server ──▶ Prisma / 文件 / Excel / PDF 等基础设施
design-preview ──▶ HTTP API（不引用 server 源码与核算内核）
```

禁止以下依赖：

- `shared` 依赖 NestJS、Prisma、Vue、Axios、Express、DOM 或数据库驱动；
- `design-preview` 依赖 server 源码、Prisma、数据库或 `@carbonledger/shared`；
- `server` 依赖 design-preview 源码；
- controller 直接访问 Prisma；
- design-preview 跨页面直接拼接项目 API URL 或引用其他页面的内部实现。

`packages/shared` 是纯计算内核，只提供领域类型、常量、纯公式、汇总分析和纯回收规则。服务器结果是权威值，浏览器本地计算只用于录入行的即时预估，不能覆盖服务端派生值。

### 9.3 server 记录边界

记录模块保留稳定的 `RecordsService` facade，controller 和其他模块继续依赖 facade；内部职责按业务能力逐步拆分：

```text
RecordsController
        │
        ▼
RecordsService facade
        ├── BuildMaterialsService
        ├── TransportRecordsService
        ├── ConstructionRecordsService
        ├── RecyclingRecordsService
        └── RecyclingSyncService
```

`RecordsService` facade 必须保留现有方法名、参数顺序、返回结构和 `syncRecycling(projectId, materialIds)` 兼容入口。拆分内部服务不得改变 API URL、HTTP 方法、DTO、错误消息或 Prisma 返回字段。

#### RecordAccessService

`RecordAccessService` 是记录模块的项目归属权限边界，当前已实施。所有记录 CRUD 在第一次记录查询或写入前先执行：

```text
RecordAccessService.assertOwner(projectId, userId)
        ▼
记录查询/写入
```

它只适配并透传 `ProjectsService.assertOwner`，不复制项目查询、不改变 403/404 异常，也不把权限移动到 controller 或全局 Guard。新增记录入口必须经过该边界。

#### RecyclingSyncService

`RecyclingSyncService` 是回收联动的目标领域服务边界，负责数据库增量同步：

- 仅处理指定建材的自动回收记录；
- 保留现有自动记录 ID 和用户保留的单价；
- 按建材用量收缩回收量；
- 回收因子归零或来源删除时清理自动记录；
- 不因普通读取、分析或快照而重建用户删除的自动记录。

shared 中的 `syncRecyclingRecords()` 仍然是纯数组规则；server 的 `RecyclingSyncService` 负责 Prisma 协调，二者不能混用。当前 `RecordsService.syncRecycling()` 是兼容 facade，转发到 `RecyclingSyncService`，不能直接暴露给 controller。

### 9.4 ImportExport 统一授权约束

所有导入、导出和报告入口都必须在读取或写入项目数据前完成项目归属校验：

```text
CurrentUser.userId + projectId
        ▼
项目授权边界
        ▼
解析 / 查询 / 写入 / 导出
```

导入服务不得新增没有 `userId` 的公共写入 helper，不得绕过 RecordsService 的业务规则直接写入记录。导入文件解析、字段标准化和记录写入应保持分离；建材导入完成后仍通过 facade 的 `syncRecycling()` 触发既有增量联动。

内部调用允许在上游已完成授权后省略重复查询，但必须明确标注为内部协调入口，并保证所有查询、更新、删除继续带 `projectId` 作用域。

### 9.4.1 项目权限模式

`PROJECT_ACCESS_MODE` 控制项目级权限，默认 `shared`：

| 模式 | 读取 | 写入（记录、因子、项目信息、导入） | 删除项目 / 成员管理 |
|---|---|---|---|
| `shared`（默认） | 全部已审批用户 | 全部已审批用户 | 仅项目创建者与管理员 |
| `owner` | 项目成员 | OWNER、EDITOR | 仅 OWNER |

- 判定集中在 `ProjectsService.assertAccess`；`shared` 模式下仍要求账号 `APPROVED`。
- 项目列表在 `shared` 模式返回全部项目，非创建者的 `accessRole` 为 `EDITOR`，前端据此隐藏「删除项目」入口。
- 若将来需要恢复按成员角色的细粒度权限，把环境变量设为 `owner` 即可，无需改代码。

### 9.4.2 账号与审计

- 密码修改走 `PATCH /auth/password`（校验当前密码、新密码 8 位以上），成功后写 `PASSWORD_CHANGED` 审计；界面入口在项目目录、管理端顶栏和项目内头像。
- 管理端「操作日志」页签只读展示 `AuditLog`（时间 / 操作人 / 动作 / 对象 / 说明），用于权限共享后的事后追溯；接口 `GET /admin/audit-logs` 仅 `ADMIN` 可用。
- 报告导出留痕由 `ReportSnapshot` 承担，导出报告页顶部显示最近一次导出的时间与数据指纹。

### 9.4.3 代码规范

- `eslint.config.mjs` 使用 flat config，覆盖 `server/src`、`server/test`、`packages/shared/src` 与 `design-preview/src`；`scripts/`、构建产物与根级 `.mjs` 配置不纳入。
- 只启用"找问题"的规则（`no-undef`、`no-unused-vars`、Vue 必备规则），不启用格式类规则；`npm run lint` 要求 0 error，当前 0 error / 0 warning。
- `.vue` 内关闭未使用变量检查：`<script setup>` 的变量由模板引用，JS 系规则无法识别。
- 中文排版使用的全角空格属于有意格式，`no-irregular-whitespace` 关闭。
- `npm run check` 依次执行 `lint → typecheck → test → build`；CI 工作流 `.github/workflows/quality.yml` 的 `check` job 同样先执行 `npm run lint`。

### 9.4.5 导入语义

- Excel 导入按去重键（建材：材料名称+类别；运输：车辆名称+运输货物；施工：机械名称；回收：回收材料+材料类别）判定重复。
- 命中同键时**覆盖更新**已有记录，而不是跳过：用户改了用量或单价后重新导入即可生效。
- 只覆盖表格里出现的业务字段；人工维护的字段（自定义因子绑定、数据来源、标准机械编号、来源建材 id 等）保持不变。
- 返回 `{ imported, updated, skippedRows, sheetName }`；`skippedRows` 只统计真正无法导入的行。
- 每次覆盖更新写一条 `RECORD_UPDATED` 审计（按被更新记录逐条记录），新建行不额外写审计。

### 9.4.4 项目模块拆分

`server/src/projects` 按职责拆成两个 service，controller 只做编排：

| 文件 | 职责 |
|---|---|
| `projects/projects.service.ts` | 项目 CRUD、列表 / 详情、权限判定（`assertAccess` / `assertOwner` / `assertCanRead` / `assertProjectOwner`）、模型图片 |
| `projects/project-factors.service.ts` | 建材 / 运输因子读写、旧版因子装载（`seedFactors`）；权限一律委托 `ProjectsService`，不另写一套规则 |

- `ProjectsController` 同时注入两个 service：`/projects/:id/{build,transport}-factors`、`POST /projects/:id/factors/seed` 走 `ProjectFactorsService`，其余走 `ProjectsService`。
- 新建项目时 `ProjectsController` 在 `create` 成功后调用 `seedFactors` 装载内置旧版因子；失败只记 `warn` 日志，不阻断建项目。
- 拆分不得改变 URL、HTTP 方法、DTO、错误消息与响应字段。

### 9.5 前端（design-preview）约束

- 仓库只保留一个前端 `design-preview`：Vue 3 + Vite 单页应用，不含路由库，页面切换靠 `activePage` 状态。
- 页面与后端接口的对应关系见 `docs/FRONTEND_API_CONTRACT.md`；新增接口必须先更新该清单。
- 会话状态在 `useAuth.js` 里是模块级单例，任何组件调用 `useAuth()` 拿到的都是同一份 `sessionUser` / `sessionToken`。
- 记录录入使用阶段页行内编辑，不引入弹窗表单；导入导出按钮固定在阶段页右上角。
- 已下线的交互（提交核算、版本管理、版本与报告页、项目状态切换）不得重新引入；如需审计能力，扩展 `ReportSnapshot` 而不是恢复版本概念。
- 数值口径统一由服务端 `summary` 提供，前端只做格式化（`useWorkspace.js` 的 `number()`）。

组件职责：

| 组件 | 职责 |
|---|---|
| `App.vue` | 页面骨架与跨页状态（目录 / 工作区 / 管理端、当前项目、`activePage`），不承载具体业务页面的核算逻辑 |
| `AuthScreen.vue` | 登录 / 注册，自己管理表单状态，登录成功后 `emit('authed')` |
| `FlipClock.vue` | 项目概览顶部翻页钟：只显示到分钟，每秒比对一次但秒变化不翻页；`prefers-reduced-motion` 下关闭翻滚动画 |
| `PasswordModal.vue` | 改密弹窗：自校验（新密码 ≥8 位、两次一致）→ `PATCH /auth/password` → `notify` 事件 |
| `AuditPanel.vue` | 管理端操作日志：自行加载 `GET /admin/audit-logs`、动作名映射、刷新按钮 |

### 9.6 API、数据和持久化契约

架构演进必须保持以下公开契约：

- 现有 API URL、HTTP 方法和 DTO 校验行为不变；
- 现有响应字段、`null` 值、`projectId`、数组顺序和删除响应不变；
- 项目权限仍先于子资源查询，其他用户和管理员越权仍返回原有 403；
- 不存在项目仍返回 404，跨项目记录 ID 仍按原规则返回记录不存在；
- shared 计算结果、运输总价旧公式和回收增量同步语义不变；
- 导出留痕 `ReportSnapshot` 只追加不修改；报告始终基于当前数据生成，并写入导出时间与数据指纹。

不得在内部服务拆分时直接引入会裁剪 Prisma 字段的白名单 response mapper。若未来需要版本化响应，使用新的 API contract 或 `/api/v2`，不破坏当前接口。

## 10. 迁移顺序

采用小步、可回滚、每阶段独立验证的迁移策略：

1. **架构基线**：锁定 API 路由、响应字段、权限矩阵、计算结果和模块依赖规则。
2. **权限边界**：完成并验证 `RecordAccessService`；新增记录入口必须统一经过项目授权。
3. **回收协调**：将数据库回收增量同步抽为 `RecyclingSyncService`，保留 `RecordsService` facade 和导入兼容入口。
4. **记录服务**：按建材、运输、施工、回收逐步拆分内部 service，先拆实现、后考虑 controller 物理拆分。
5. **前端能力**：按项目基础信息、因子配置、导入导出、四类记录、分析与报告逐步收敛到 `design-preview`。
6. **文档能力**：统一导入 parser、导出 renderer、报告数据组装与 Excel/PDF renderer。
7. **项目模块**：因子配置独立为 `ProjectFactorsService`，权限仍委托 `ProjectsService`（§9.4.4）。

任何阶段不得同时改变数据库 schema、API 响应结构和业务计算结果；如需破坏性变化，必须另立版本化迁移。

> 原「customer 基础设施抽离」与「customer JS → TS 迁移」两步随旧 `web/` 工作区下线一并作废，不再作为待办。

## 11. 验收门禁

每个阶段合并前必须通过：

```text
npm run lint         # eslint.config.mjs，0 error
npm run typecheck
git diff --check
npm test
npm run build
npm run smoke:ui     # 需先启动 server 与 design-preview
```

`npm run check` 串联 `lint → typecheck → test → build`；CI 工作流 `.github/workflows/quality.yml` 执行同一组命令，并追加 `ui-smoke` job。

同时执行 UI detector，并确认架构依赖没有新增反向引用。涉及 server 业务边界时，还必须通过 server E2E 和模块装配验证；涉及前端时，必须通过 `design-preview` 构建与 `npm run smoke:ui`。

发布前必须确认：

- GitHub 分支指向待发布 commit；
- 线上 HEAD 与待发布 commit 一致；
- `systemctl is-active carbon-ledger` 为 `active`；
- `/api/health` 返回 HTTP 200；
- Git origin 已恢复为 GitHub 地址；
- 临时部署 bundle 已删除；
- 不提交 `.env`、`.jspace/`、数据库文件或构建产物。
