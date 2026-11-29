---
name: coding-standards
description: FundPulse 项目编码规范（FastAPI 后端 + React/TypeScript 前端）。在本项目中新增或修改任何代码、编写测试、提交 Git 之前使用；也作为 code-review 技能的评判标准。
---

# FundPulse 编码规范

本规范以项目现有代码风格为基准整理。新增代码必须遵守；修改旧代码时顺手把被改动的部分改到符合规范，不要求一次性重写无关代码。

---

## 1. 通用约定

1. **语言**：代码注释、文档字符串、提交说明、界面文案一律使用简体中文；变量名、函数名、类型名使用英文。
2. **隐私与密钥**：
   - 禁止读取、打印、记录或提交 `.env` 中的密钥与口令，以及 `my-funds-import.json` 中的个人持仓。
   - 日志与错误信息中不得出现密钥、口令或完整请求头。
   - 返回给前端的配置接口只能返回布尔状态（如 `server_key_configured`），不能返回密钥本身。
3. **依赖**：新增 Python 或 npm 依赖前先确认现有依赖能否满足；图表优先使用纯 SVG 自绘或已有的 `recharts`，不要为一个小功能引入大型库。
4. **文件规模**：单个文件超过约 600 行时，应考虑按职责拆分（例如把子组件、工具函数挪到独立文件）。
5. **不留无用代码**：删除未使用的导入、变量、注释掉的旧代码和调试输出（`print`、`console.log`）。

---

## 2. 后端（Python / FastAPI）

### 2.1 工具链
- Python `>=3.12`，用 `uv` 管理依赖。
- 代码检查：`uv run ruff check backend`，规则 `E, F, I, UP, B, SIM`，行宽 100。
- 测试：`uv run pytest backend/tests -v`。
- 提交前以上两条命令必须全部通过。

### 2.2 目录分层
| 目录 | 职责 | 禁止 |
| :--- | :--- | :--- |
| `backend/app/schemas.py` | 所有对外的请求 / 响应 Pydantic 模型 | 写业务逻辑 |
| `backend/app/services/` | 上游请求、数据解析、计算、缓存 | 依赖 `Request`、抛 `HTTPException` |
| `backend/app/routers/` | 参数校验、鉴权、调用 service、转换 HTTP 错误 | 直接请求上游接口、写复杂计算 |
| `backend/app/config.py` | `pydantic-settings` 读取环境变量 | 硬编码密钥 |

### 2.3 写法要求
1. **类型标注**：所有函数参数和返回值都要写类型；使用 `X | None`，不使用 `Optional[X]`。
2. **路由参数**：统一使用 `Annotated[..., Query(...)]` / `Path(...)` / `Header(...)` 声明，并写中文 `description`；依赖注入使用 `Annotated[T, Depends(...)]` 类型别名（如 `FundProviderDep`）。
3. **路由返回值**：用返回类型标注响应模型（`-> FundDetail`），不要返回裸 `dict`。
4. **HTTP 客户端**：
   - 只使用 `app.state.http_client` 共享的 `httpx.AsyncClient`，不要在请求里临时创建客户端。
   - 共享客户端必须 `trust_env=False`（避免本机代理导致国内接口 TLS 握手失败）。
   - 上游异常统一捕获 `(httpx.HTTPError, OSError, ValueError)` 并降级，不能让单个上游失败拖垮整个接口。
5. **并发与限流**：批量请求上游必须使用 `asyncio.Semaphore` 控制并发；多个独立请求使用 `asyncio.gather` 并行。
6. **缓存**：通过 `AsyncTTLCache.get_or_load` 加载，必须提供 `should_cache`，**空结果或失败结果不得写入缓存**。
7. **阻塞调用**：同步 SDK（如 `google-genai`）必须放进 `asyncio.to_thread`，不能直接在异步函数里阻塞事件循环。
8. **时间**：一律通过 `market_clock.now_shanghai()` 获取北京时间，判断交易时段使用 `get_market_status()`，不要直接用 `datetime.now()`。
9. **业务规则**：基金估值、重仓加权、防重复计息等规则以 `fund-realtime-data` 技能为准。
10. **AI 接口**：所有调用 Gemini 的接口必须经过 `resolve_gemini_api_key` 口令校验和 `check_rate_limit` 限流；提示词要求模型“只依据提供的数据，不得编造”。
11. **文档字符串**：公开函数写一句中文文档字符串说明“做什么”；复杂逻辑在关键分支处写中文注释说明“为什么”。

### 2.4 测试要求
1. 每个新增的 service 或路由至少有一个测试。
2. **测试中禁止真实联网**：上游请求使用 `httpx.MockTransport` 或 `respx` 模拟；Gemini 调用用 `unittest.mock.patch` 替换。
3. 测试要覆盖：正常路径、上游失败降级、口令或参数校验失败。
4. 修改全局 `settings` 的测试必须在 `finally` 中还原。

---

## 3. 前端（React 19 / TypeScript / Tailwind v4）

### 3.1 工具链
- 类型检查：`npm run typecheck`；构建：`npm run build`。两者必须 0 错误。
- `tsconfig` 已开启 `strict`、`noUnusedLocals`、`noUnusedParameters`，不得关闭。

### 3.2 目录与命名
| 目录 | 内容 | 命名 |
| :--- | :--- | :--- |
| `src/components/` | 组件，一个文件一个主组件 | `PascalCase.tsx` |
| `src/hooks/` | 自定义 Hook | `useXxx.ts` |
| `src/types/fund.ts` | 与后端 `schemas.py` 一一对应的类型 | 字段名与后端保持一致（下划线命名） |
| `src/utils/` | 纯函数（格式化、计算、编解码） | `camelCase.ts` |

### 3.3 写法要求
1. **类型**：禁止使用 `any`；组件 props 用 `interface XxxProps` 声明；后端新增字段时同步更新 `types/fund.ts`。
2. **组件**：只写函数组件；列表行等高频渲染组件用 `memo` 包裹；回调传给子组件时用 `useCallback`，派生数据用 `useMemo`。
3. **请求数据**：
   - 在 `useEffect` 中发请求必须使用 `AbortController`，并在清理函数里 `abort()`；捕获错误时忽略 `AbortError`。
   - 检查 `resp.ok`，失败时优先显示后端返回的 `detail` 信息。
   - `useEffect` 依赖数组必须完整，不要用注释关闭依赖检查来掩盖问题。
4. **格式化**：金额、涨跌幅、净值统一使用 `utils/calc.ts` 中的 `formatMoney`、`formatPercent`、`formatNav`，颜色使用 `trendTextClass` / `trendBadgeClass`，不要在组件里手写一套。
5. **中国市场配色**：**红涨绿跌**。上涨 `#EF4444`，下跌 `#22C55E`，不得颠倒。
6. **双主题**：
   - 组件默认按暗黑主题写 Tailwind 类名。
   - 新用到的背景、边框、文字颜色类名，如果浅色主题下看不清，必须在 `index.css` 的 `html.light` 区块补充对应覆盖。
   - 新组件完成后需要在浅色和暗黑两种主题下各看一遍。
   - PWA 适配：`manifest.webmanifest` 的 `theme_color` / `background_color` 应与移动端主用主题底色保持一致；切换主题时需通过移除并重建 `<meta name="theme-color">` 触发安卓浏览器状态栏重绘。
7. **响应式**：
   - 以 `md`（768px）为手机 / 电脑分界；手机端专属结构用 `md:hidden`，电脑端专属结构用 `hidden md:block`。
   - 手机端遵循“极简原生”风格：列表行不放操作按钮，次要操作收进详情页或右上角菜单；底部有固定导航时内容区要留出底部空间。
8. **可访问性**：只有图标没有文字的按钮必须写 `aria-label`；弹窗使用 `role="dialog"` 与 `aria-modal="true"`，并支持 `Esc` 关闭；可点击的非按钮元素要有 `role="button"`、`tabIndex={0}` 和键盘回车处理。
9. **本地存储**：`localStorage` 键名统一以 `fundpulse:` 开头，读写都要包在 `try/catch` 里（隐私模式可能报错）。

---

## 4. Git 与发布

1. **提交说明**：采用 `类型(范围): 中文描述` 格式，类型取 `feat` / `fix` / `refactor` / `style` / `test` / `docs` / `chore`。例：`feat(ui): 重构手机端底部导航`。
2. **只提交相关文件**：用 `git add <具体文件>`，不要 `git add .`；确认 `.env`、`my-funds-import.json` 不在暂存区。
3. **发布流程**：改完代码先在本地通过全部检查并交给用户 Review，**用户明确同意后才能 `git push`**（推送到 `main` 会自动触发 Cloud Build 部署到生产环境）。
4. `cloudbuild.yaml` 部署步骤不得使用 `--set-env-vars`，避免覆盖生产环境变量。
