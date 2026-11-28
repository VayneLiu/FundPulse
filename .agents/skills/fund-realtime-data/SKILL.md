---
name: fund-realtime-data
description: FundPulse 项目专属的国内公募基金数据源聚合、三市场重仓股加权估值兜底、晚间正式净值识别及防重复计息业务规则。
---

# 国内公募基金实时数据与收益计算规范

## 1. 上游接口与降级链路
1. **批量实时估值（主/备域名）**：
   - 主域名：`https://fundcomapi.tiantianfunds.com/mm/newCore/FundValuationLast`
   - 备域名：`https://fundcomapi.eastmoney.com/mm/newCore/FundValuationLast`
   - 参数：`FCODES=000001,161725`、`FIELDS=FCODE,SHORTNAME,GSZZL,GZTIME,GSZ,NAV,PDATE`
2. **模糊搜索**：`https://fundsuggest.eastmoney.com/FundSearch/api/FundSearchAPI.ashx?m=1&key=<关键词>`
3. **历史净值与前十大重仓**：`https://fund.eastmoney.com/pingzhongdata/{code}.js`
4. **三市场重仓股实时行情**：`https://qt.gtimg.cn/q=sh600519,hk00700,usAAPL`
   - 6 位 A 股：`6/9` 开头 -> `sh`，`0/3` 开头 -> `sz`，`4/8` 开头 -> `bj`
   - 5 位港股 -> `hk{code}`
   - 英文美股 -> `us{code}`

## 2. 四态显示优先级
1. `confirmed`：`nav_date == 今日（Asia/Shanghai）`，说明当日正式净值已公布。
2. `official`：存在有效官方盘中 `GSZ` / `GSZZL`。
3. `holdings_estimate`：无官方估值但存在前十大股票持仓，按权重归一化加权计算估算涨跌幅。
4. `nav_only`：纯债基/货基或无重仓股数据，仅展示最新一期官方净值。

## 3. 防重复计息核心公式
- **已确认净值（`confirmed`）**：由今日正式净值与正式日涨跌幅反推昨日净值计算今日盈亏，绝不叠加估值涨幅。
- **盘中估值（`official` / `holdings_estimate`）**：以上一期正式净值为基数乘以估算涨跌幅计算今日预估盈亏。
- **A 股语义色**：红涨绿跌（上涨 `#EF4444`，下跌 `#22C55E`）。
