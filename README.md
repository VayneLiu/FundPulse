# FundPulse · 公募基金实时涨跌幅与持仓盈亏看板

基于 **FastAPI + React（TypeScript）** 单容器架构构建，专为个人公募基金监控与 Google Cloud Run 低成本部署优化。

## 核心特性

- **四类基金全覆盖**：支持 A 股指数/行业、A 股主动权益、债券/固收+、QDII 港美股公募基金。
- **四态智能估值与晚间“开奖进度”**：
  1. `confirmed`（已更新净值）：晚间正式净值公布后自动切换并按真实日涨跌幅计算今日盈亏，杜绝重复计息。
  2. `official`（实时估值）：对接天天基金 / 东方财富新版批量估值接口（主备域名自动切换）。
  3. `holdings_estimate`（重仓估算）：对官方不提供盘中估值的基金，自动拉取最新季报前十大重仓股与 A 股/港股/美股实时股价加权估算（对股票占比 `< 30%` 的固收+债基按真实净值权重折算，防止涨跌幅失真）。
  4. `nav_only`（最新净值）：无盘中估值及股票持仓时展示最新一期官方净值与日期。
- **原生 SSE 实时推送 + 三道 Cloud Run 控费护栏**：
  - 非交易时段自动断流仅拉快照，不空烧容器实例
  - 浏览器切后台 30 秒自动休眠，切回前台秒级恢复
  - 单次流连接 280 秒平滑轮转，贴合 Cloud Run 默认 300s 超时
- **零云端隐私存储与扫码跨端同步**：自选与持仓（份额 + 可选成本价）存放在浏览器 `LocalStorage`，支持 JSON 导入导出及本地二维码（URL Hash 压缩）手机一键扫码同步。

## 本地运行

```bash
# 1. 安装后端依赖并构建前端
uv sync
cd frontend && npm install && npm run build && cd ..

# 2. 启动单容器同源服务（FastAPI 同时托管前端静态产物与 API/SSE）
uv run fastapi run backend/app/main.py --host 127.0.0.1 --port 8080
```

打开浏览器访问 `http://127.0.0.1:8080`。

### 前后端分离热重载开发模式

```bash
# 终端 1：启动 FastAPI 开发模式
uv run fastapi dev backend/app/main.py --port 8000

# 终端 2：启动 Vite 前端开发模式（已配置 /api 代理至 8000）
cd frontend && npm run dev
```

## 运行测试与代码检查

```bash
uv run ruff check backend
uv run pytest backend/tests -v
cd frontend && npm run typecheck && npm run build
```

## 一键部署到 Google Cloud Run

前提：本机已安装并登录 `gcloud`（`gcloud auth login`），且已关联结算账号（可叠加 Google AI Pro 会员每月 $10 云赠金）。

```bash
# 默认部署至 asia-east1（台湾，国内低延迟），已配置 min=0 / max=2 成本护栏
PROJECT_ID="你的GCP项目ID" ./deploy.sh

# 如需切换至东京（asia-northeast1）或美国俄勒冈（us-west1）
PROJECT_ID="你的GCP项目ID" REGION="asia-northeast1" ./deploy.sh
```
