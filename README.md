# FundPulse · 公募基金实时涨跌幅与持仓盈亏看板

一个轻量、高颜值的个人公募基金实时监控与持仓盈亏看板，采用 **FastAPI + React（TypeScript）** 单容器同源架构，支持电脑与手机自适应访问，可零改造一键部署至 **Google Cloud Run** 或任意 Docker 环境。

---

## 核心功能

- **全品类公募基金覆盖**：支持 A 股指数/行业、A 股主动权益、债券/固收+、QDII 港美股公募基金。
- **四态智能估值与防重复计息**：
  - **已更新净值（`confirmed`）**：晚间正式净值公布后自动切换，按真实日涨跌幅计算盈亏，顶部实时展示净值更新进度；周末及盘前绝不重复叠加旧估值。
  - **官方实时估值（`official`）**：对接新版批量估值接口，支持主备域名自动切换与缓存防限流。
  - **重仓股加权估算（`holdings_estimate`）**：官方不提供盘中估值的主动型基金，自动拉取最新季报前十大重仓股与 **A 股 / 港股 / 美股** 实时行情加权估算（对股票占比 `< 30%` 的固收+债基按真实净值权重折算，避免失真）。
  - **最新官方净值（`nav_only`）**：纯债/联接类 QDII 展示最新一期正式净值与日期。
- **我的持仓 & 自选关注双视图**：
  - 支持录入持有份额（或按当前金额自动反推份额）与可选成本单价，实时统计总市值、今日预估/确认盈亏与累计收益。
  - 提供独立的 **「自选关注」** 观察池视图，方便盯盘未持有基金的实时涨跌幅，不干扰持仓统计，并支持一键「建仓」转入持仓。
- **AI 截图一键识别持仓**：
  - 集成 Google **Gemini 多模态结构化识别（`gemini-2.5-flash`）**，支持拖拽或 `Cmd+V` 粘贴支付宝、天天基金、理财通等持仓截图，自动匹配 6 位代码（含 A/C 类打分）、折算份额与反推成本价，核对后一键导入。
  - 支持服务端内置密钥 + **防刷解锁密码门禁**，也支持用户在浏览器端自带个人 Gemini API Key 透传。
- **今日涨跌复盘 & 实时财经新闻推送**：
  - 顶栏「今日复盘」中心一键总览全自选基金涨跌分布、领涨/领跌归因榜，并按所属板块与核心重仓自动聚合推送当天关联财经新闻与 7×24 全市场实时快讯（东方财富 / 新浪电报双通道容灾）。
  - 单只基金详情抽屉内置量化重仓涨跌贡献拆解（领涨拉动 vs 领跌拖累），支持一键调用 **Gemini AI** 结合重仓数据与当天真实新闻生成深度归因点评（与截图导入共用防刷口令）。
- **数据可视化与专业个股行情**：
  - 列表与手机卡片内嵌 **近 20 日 Sparkline 迷你走势图**，点击任意基金可展开 **近 1 月 / 3 月 / 6 月 / 1 年** 净值曲线与前十大重仓股实时涨跌。
  - 点击任意重仓股支持查看 **A 股 / 港股 / 美股当日分时图、前复权日/周/月 K 线（MA5/10/20）以及实时主力/超大单/大单/中单/小单资金流入流出**。
  - 内置 **OLED 暗黑模式 / 金融浅色模式** 一键切换，遵循 A 股红涨绿跌与等宽数字对齐（`tabular-nums`）。
- **多用户受邀登录与 Firestore 云端免同步**：
  - 接入 **Google Cloud Firestore** 原生无服务器文档数据库（免费层即可满足日常个人与亲友共享），电脑、手机任意浏览器登录同一账号即可实时同步持仓、自选、定投计划与交易流水，彻底告别跨设备手动扫码导入导出。
  - **邀请密码注册门禁**：支持分享给朋友独立创建账号（数据按用户严格隔离），创建新用户时必须校验管理员设置的邀请密码（`INVITE_PASSCODE`，未单独设置时自动复用 `IMPORT_PASSCODE`），防止公网陌生人随意注册。
  - 本地离线开发无 GCP 凭据时，自动平滑降级为本地原子 JSON 存储（`.local_data/`），同时保留 JSON 备份与分享链接导入导出能力。
- **自动定投（AIP）与手动加减仓管理**：
  - **自动定投引擎**：对齐支付宝真实定投规则，支持设置「每交易日（默认）/ 每周 / 每月」定投金额与费率；基于基金真实历史净值公布序列精准跳过周末与所有法定节假日（每周/每月遇休市自动顺延至节后首个交易日），自动折算新增份额并按移动加权平均法重算摊薄成本。
  - **手动加仓与卖出减仓**：支持按买入金额 + 交易确认日 + 申购费率手动记录加仓（自动匹配对应交易日净值折算份额并摊薄均价）；支持按 `1/4`、`1/3`、`1/2`、`清仓` 快捷比例或指定份额卖出，完整记录成交流水并在详情页集中展示。
- **原生 SSE 实时推送 + 省流护栏**：
  - 交易时段每 15 秒推送更新；非交易时段自动断流、切后台 30 秒自动休眠，大幅降低云端无服务器实例消耗。

---

## 技术栈

| 层级 | 技术选型 |
| :--- | :--- |
| **后端** | Python 3.13+、`FastAPI`（原生 `EventSourceResponse` SSE + `app.frontend()` 静态托管）、`HTTPX`、`Pydantic v2`、`google-cloud-firestore`、`google-genai`、`uv` |
| **前端** | React 19、TypeScript、Vite 6、Tailwind CSS v4、Recharts、Lucide Icons、`qrcode.react`、`lz-string` |
| **数据库与部署** | Google Cloud Firestore（原生模式 + 本地 JSON 降级）、两阶段 `Dockerfile`、Google Cloud Run |

---

## 本地快速启动

### 1. 准备环境变量（可选，用于开启 AI 截图识别）

```bash
cp .env.example .env
```

在 `.env` 中按需填写：

```dotenv
GEMINI_API_KEY=你的_Gemini_API_Key
IMPORT_PASSCODE=你设置的截图识别解锁密码
GEMINI_MODEL=gemini-2.5-flash
```

> 若暂不配置 `.env`，看板的实时行情、持仓计算、走势图与二维码同步均可直接使用；点击「截图导入」时也可在前端临时填写个人 Gemini API Key。

### 2. 安装依赖并启动单容器同源服务

```bash
# 安装后端依赖
uv sync

# 安装前端依赖并构建静态产物
cd frontend && npm install && npm run build && cd ..

# 启动服务（同时托管前端页面与 /api 接口）
uv run fastapi run backend/app/main.py --host 0.0.0.0 --port 8080
```

打开浏览器访问 `http://127.0.0.1:8080`（同一 Wi-Fi 下手机可访问 `http://<电脑局域网IP>:8080`）。

### 3. 前后端热重载开发模式

```bash
# 终端 1：启动 FastAPI 开发服务
uv run fastapi dev backend/app/main.py --port 8000

# 终端 2：启动 Vite 前端开发服务（已自动代理 /api 至 8000）
cd frontend && npm run dev
```

---

## 测试与代码检查

```bash
uv run ruff check backend
uv run pytest backend/tests -v
cd frontend && npm run typecheck && npm run build
```

---

## 部署上线

### 方式一：Google Cloud Run 一键部署

前提：已安装并登录 `gcloud`（`gcloud auth login`），目标 GCP 项目已开启结算。

```bash
# 读取本地 .env 并一键云端构建部署（默认 asia-east1 区域，配置 min=0 / max=2 成本护栏）
set -a && source .env && set +a
PROJECT_ID="你的GCP项目ID" ./deploy.sh

# 如需切换区域（例如东京 asia-northeast1 或美国俄勒冈 us-west1）
PROJECT_ID="你的GCP项目ID" REGION="asia-northeast1" ./deploy.sh
```

### 方式二：任意 Docker 服务器部署

```bash
docker build -t fundpulse .
docker run -d --name fundpulse -p 8080:8080 --env-file .env fundpulse
```

---

## 免责声明

本项目展示的盘中实时估值与重仓股加权估算数据均来源于公开网络接口，仅供参考，不构成任何投资建议；最终净值与收益请以各基金公司及销售机构正式公布为准。
