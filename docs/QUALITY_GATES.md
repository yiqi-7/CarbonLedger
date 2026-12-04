## 分支约定

- 只维护两个分支：`main`（默认）与 `feature/design-preview`，两者内容始终一致。
- 本地已配置 `remote.origin.push`，`git push origin` 会同时更新这两个远端分支；不需要分别推送。
- 其它分支（`feature/frontend-improvements`、`feature/style-lab`、`feature/ui-style-system` 等）为历史实验分支，不再改动。

# Quality gates（质量门禁）

以下命令在仓库根执行，提交或分享构建前必须全部通过。

| 命令 | 内容 | 当前状态 |
|---|---|---|
| `npm run lint` | ESLint flat config（`eslint.config.mjs`） | 0 error / 0 warning |
| `npm run typecheck` | `packages/shared` + `server` 类型检查 | 通过 |
| `npm test` | `shared` 单测 + `server` 单测与 E2E（`src/**/*.spec.ts`、`test/**/*.e2e-spec.ts`） | 通过 |
| `npm run build` | `shared` → `server` | 通过 |
| `npm run smoke:ui` | 前端九页冒烟（需先启动后端与 `design-preview`） | 按需 |

门禁串联：

| 入口 | 执行顺序 |
|---|---|
| `npm run check` | `lint → typecheck → test → build` |
| CI `.github/workflows/quality.yml` | `check` job：`prisma generate` → `npm run lint` → typecheck → test → build；`ui-smoke` job 在其后启动 API 与前端并跑 `npm run smoke:ui` |

## ESLint 门禁

- 配置文件：仓库根 `eslint.config.mjs`（flat config），命令为 `eslint .`。
- 覆盖范围：`server/src`、`server/test`、`packages/shared/src`、`design-preview/src`；`scripts/`、构建产物与根级 `.mjs` 配置不纳入。
- 规则取向：只启用"找问题"的规则（`no-undef`、`no-unused-vars`、Vue 必备规则），不启用格式规则，避免与业务无关的 diff。error 必须修掉，warning 不阻断。
- `.vue` 内关闭未使用变量检查：`<script setup>` 的变量由模板引用，JS 系规则识别不到。
- 中文排版使用的全角空格属于有意格式，`no-irregular-whitespace` 关闭。

## 前端冒烟（`npm run smoke:ui`）

`scripts/smoke-ui.mjs` 不引入任何依赖：它用本机 Chrome 的 CDP 打开 `http://127.0.0.1:4180`（可用 `UI_BASE_URL` 覆盖），
用 `admin/admin`（可用 `UI_USERNAME` / `UI_PASSWORD` 覆盖）登录后逐页检查：

| 检查项 | 断言 |
|---|---|
| 页面 | 项目目录 + 九个工作区页面均无未捕获 JS 异常 |
| 布局 | 桌面 1440×900 与手机 390×844 两种宽度下均无横向溢出 |
| 已下线功能 | 不存在「提交核算」「版本管理」按钮、项目卡「版本」指标、「版本与报告」入口 |
| 关键结构 | 导出报告页三个导出按钮、阶段页「导出清单 / 导入清单」 |

任一断言失败脚本返回非零并打印具体页面与原因。

浏览器路径默认按常见安装位置探测，也可用 `UI_CHROME_PATH` 指定；等待超时由 `UI_TIMEOUT_MS` 控制（默认 30 秒）。

> 本机若开启了系统代理（例如 Clash 占用 `127.0.0.1:7890`），Chrome 可能无法访问 localhost。
> 脚本启动浏览器时已带 `--no-proxy-server`；手工用浏览器验收时，请把 localhost 加入代理绕过列表。

## 其他门禁

- `git diff --check`：提交前检查空白错误。
- UI detector（`impeccable detect --changed`）：仅剩既有的装饰性网格背景提示，属已知可接受项。
- `npm audit --omit=dev`：根 `package.json` 用精确 override 固定 `effect@3.22.5`、`deepmerge-ts@8.0.2`、`uuid@11.1.1`，
  跨越了 Prisma 6.19.3 / ExcelJS 4.4.0 的声明区间但消除了告警；`npm ls` 会因此报告区间外版本，属预期。

## 已移除的门禁

旧版 `web/` 下线后，`check:bundle`（`web/dist` 体积预算）与其脚本 `scripts/check-web-bundle.mjs` 一并删除。
若将来重新引入前端体积预算，应针对 `design-preview/dist` 重新实现，而不是恢复旧脚本。

Vitest coverage 仍不在默认门禁内：仓库未安装覆盖提供方，避免为报告单独新增依赖。
