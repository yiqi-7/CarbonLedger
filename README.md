# CarbonLedger

建筑工程“建造阶段”碳排放核算与成本分析的多用户 Web 平台（MVP）。

以旧项目 ProjectCarbonCal（Vue 3 单机版）为业务基线，保留其全部核算功能与口径，新增：

- 服务器端数据持久化（注册申请 / 管理员审批 / 登录 / 多用户项目隔离）
- Word / PDF / Excel 报告导出（按 GB/T 51366-2019 报告模板生成）
- 建材 / 运输 / 施工 / 回收四类 XLSX 清单导入导出（导出文件可原样再导入）
- 项目级碳排因子配置与区域电网因子自动匹配

## 仓库结构

```
CarbonLedger/
├─ packages/shared/    # 领域类型 + 核算引擎（前后端共享，公式与旧版一致）
├─ server/             # NestJS + TypeScript + Prisma 后端 API
├─ design-preview/     # Vue 3 + Vite 前端（当前交付界面）
└─ docs/               # 架构与部署文档
```

## 本地开发

```bash
npm install                          # 根目录一次安装全部 workspace
npm run build                        # 按 shared → server 顺序构建
npm run typecheck                    # shared 与 server 的 TypeScript 检查
npm run dev:server                   # 后端 http://127.0.0.1:3000
npm test                             # 运行服务端测试
npm run check                        # 发布前完整检查：类型、测试、构建
npm run smoke:ui                     # 前端冒烟：登录后逐页检查溢出与已下线功能（需先启动前后端）
```

### 启动演示环境

```bash
# 1) 后端（指向演示库，含 6 个示例项目）
cd server
DATABASE_URL="file:./prisma/demo.db" JWT_SECRET="<任意密钥>" PORT=3100 node dist/main.js

# 2) 前端（vite preview 需先构建）
cd design-preview
npm run build
npx vite preview --port 4180 --host 127.0.0.1
```

浏览器打开 <http://127.0.0.1:4180/>，账号 `admin` / `admin`。

前端把 `/api` 代理到 `CARBON_API_TARGET`，缺省为 `http://127.0.0.1:3100`；后端跑在别的端口时用环境变量覆盖。

`npm run smoke:ui` 用本机 Chrome 的 CDP 打开 `http://127.0.0.1:4180`，登录后走完九个页面，
校验没有未捕获异常、桌面与 390px 宽度下无横向溢出、且「提交核算 / 版本管理」等已下线入口确实不存在。
可用 `UI_BASE_URL`、`UI_USERNAME`、`UI_PASSWORD`、`UI_CHROME_PATH` 覆盖默认值。

## 说明

- 报告与 Excel 明细始终基于**当前数据**生成，不保存历史快照；同一报告编号重复导出会反映导出时的最新数据。
- 四个阶段的清单导出文件包含页面上的计算列（排放量、总价等），这些列只作核对参考，导入时以原始字段重算。
- 记录录入即生效，没有草稿/复核状态流转；复核责任体现在报告封面的编制人 / 审核人 / 批准人。