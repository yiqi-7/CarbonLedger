## ESLint 门禁

`npm run lint` 覆盖后端、共享内核与 `design-preview`，要求 **0 error**；warning 不阻断（当前主要是显式 `any` 与 Vue 属性默认值提示）。规则只找问题不做格式化，避免与业务无关的 diff。

# Quality gates

Run these commands from the repository root before sharing a build:

```bash
npm run typecheck   # packages/shared + server
npm test            # 服务端 29 个测试文件 / 178 个用例
npm run build       # shared → server
npm run smoke:ui    # 前端冒烟（需先启动后端与 design-preview）
```

`npm run check` runs typecheck, tests and build in one go.

## 前端冒烟（`npm run smoke:ui`）

`scripts/smoke-ui.mjs` 不引入任何依赖：它用本机 Chrome 的 CDP 打开 `http://127.0.0.1:4180`（可用 `UI_BASE_URL` 覆盖），
用 `admin/admin`（可用 `UI_USERNAME` / `UI_PASSWORD` 覆盖）登录后逐页检查：

- 九个工作区页面没有未捕获的 JS 异常；
- 桌面 1440×900 与手机 390×844 两种宽度下都没有横向溢出；
- 已下线功能确实不存在：「提交核算」「版本管理」按钮、项目卡的「版本」指标、「版本与报告」入口；
- 关键结构仍在：导出报告页的三个导出按钮、阶段页的「导出清单 / 导入清单」。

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