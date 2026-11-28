# FundPulse 设计系统规范（MASTER）

基于 `ui-ux-pro-max` OLED 金融暗黑看板体系，并针对中国公募基金行情场景完成本地化校准。

## 1. 视觉风格与密度
- **风格**：Dark Mode（OLED 高对比金融终端）
- **密度**：`8/10`（高密度仪表盘，紧凑但不拥挤，留白有层次）
- **核心原则**：数据优先、数字等宽不跳动、红涨绿跌语义清晰、严禁使用 Emoji 代替矢量图标（统一使用 `lucide-react`）。

## 2. 色彩系统（CSS 变量）
| 语义令牌 | 色值 | 用途说明 |
| :--- | :--- | :--- |
| `--color-background` | `#020617` | 页面深邃底色 |
| `--color-card` | `#0E1223` | 卡片与表格主容器 |
| `--color-primary` | `#0F172A` | 顶栏与浮层背景 |
| `--color-secondary` | `#1E293B` | 次级按钮、标签、悬浮底色 |
| `--color-border` | `#334155` | 1px 细腻分割线与卡片描边 |
| `--color-foreground` | `#F8FAFC` | 主文本与核心数字 |
| `--color-muted-foreground` | `#94A3B8` | 次要标签、日期、基金代码 |
| `--color-rise` | `#EF4444` | A 股上涨主色（文字/曲线） |
| `--color-rise-bg` | `rgba(239, 68, 68, 0.14)` | 上涨微底色徽章 |
| `--color-fall` | `#22C55E` | A 股下跌主色（文字/曲线） |
| `--color-fall-bg` | `rgba(34, 197, 94, 0.14)` | 下跌微底色徽章 |
| `--color-accent` | `#38BDF8` | 交互强调色、聚焦环、操作按钮 |

## 3. 排版与数字规范
- **无衬线字体**：`Inter`, `-apple-system`, `"PingFang SC"`, `"Microsoft YaHei"`, `sans-serif`
- **等宽数字字体**：`"JetBrains Mono"`, `ui-monospace`, `SFMono-Regular`, `monospace`
- **关键规则**：所有净值、涨跌幅百分比、持有金额、盈亏金额必须添加 `tabular-nums`，防止 SSE 实时刷新时数字横向抖动。

## 4. 四态数据来源徽章规范
- **已更新净值（`confirmed`）**：实心或高对比亮蓝/青色描边，明确告知晚间正式净值已“开奖”。
- **实时估值（`official`）**：常规科技蓝点缀，表示官方盘中估值。
- **重仓估算（`holdings_estimate`）**：琥珀色（`#F59E0B`）微底色徽章，悬浮提示前十大重仓股覆盖占比与参考误差说明。
- **最新净值（`nav_only`）**：中性灰（`#94A3B8`），展示最近一期净值与日期（如债基、休市或 QDII 延迟）。

## 5. 交互与无障碍清单
- 所有可点击按钮与行使用 `cursor-pointer`，过渡时长 `150–250ms`
- 支持键盘快捷键 `/` 唤起搜索框、`Esc` 关闭弹窗与抽屉
- 遵循 `prefers-reduced-motion`，数值变化高亮闪烁克制柔和
- 完整响应式断点：`375px`（手机卡片视图）、`768px`、`1024px`、`1440px`（桌面专业表格）
