---
name: xiang-kou-jie-bo
description: 高德扫街榜深巷烟火小店行前30秒多模态到达决策 Skill。结合高德 600m 独立方向入口（地铁 children=1 出入口优先）、实时 tmcs 驾车落客防坑、Top-2 拐角 30m 昼夜真地标、向量叉积硬校验、千舆 REST 空间复核（checked，非模型裁决）（无权限时降级确定性规则引擎）与高德 /navigation 双对比 URI，帮助探店者与 Agent 在出发前裁决打车落客点、最优步行入口与拐角亮灯地标。
---

# 巷口接驳官（xiang-kou-jie-bo）

## 触发条件

当用户提出以下任一意图时触发本 Skill：
- 准备前往某家藏在深巷、老城或复杂商圈背面的烟火小店/餐厅，询问“打车定位到店门还是巷口好”“从哪个地铁口/公交口进最近不绕路”。
- 夜间或雨天探店，询问“深夜巷口好不好找、拐角有什么亮灯招牌”“下雨天要不要直接打车进去”。
- 需要对比“直达店门”与“推荐落客点”的高德真实导航路线链接（`/navigation`）。
- 仅查询宏观跨城交通、无具体门店的泛美食榜单推荐或自驾长停地库比价时，**不触发**本 Skill。

## 3+1 原子化 MCP 工具用法

所有工具均直接调用高德官方 Web 服务 API（拒绝硬编码假门店），返回体已自动裁剪冗长 `polyline` 坐标串以避免撑爆 Agent 上下文：

1. **`probe_transit_entries`**（约 5 次高德真实接口）
   - 参数：`{ "keyword": "银丝面馆", "city": "常州" }`（`keyword` 必填，`city` 可选）
   - 作用：定位目标门店并检索周边 600 米内独立方向（方位角 `cos(lat)` 修正、间隔过滤）Top-3 主力入口（地铁子 POI `children=1` > 公交站 > 停车场 > 商场 > 学校/医院），实测 3 条真实步行路径与关键拐角。
2. **`probe_taxi_dropoff_live`**（约 7 次高德真实接口）
   - 参数：`{ "keyword": "银丝面馆", "city": "常州" }`
   - 作用：选取方位最相对的 2 个外围主路锚点发起真实驾车路径规划（`extensions=all`），精确拆分实时 `tmcs` 拥堵/缓行/畅通与**未知路况支路**米数、计算单向绕行距离，并执行 `>80m` 纯步行街禁车吸附检测。
3. **`resolve_corner_landmarks`**（约 6–7 次高德真实接口）
   - 参数：`{ "keyword": "银丝面馆", "city": "常州", "scene": "night" }`（`scene` 枚举：`day` | `cloudy` | `night` | `rain` | `snow`）
   - 作用：仅对最优步行路径的 Top-2 关键拐角发 30 米真实商铺检索，用二维向量叉积锁定真实左右转与地标同侧位置；调用千舆空间智能（或降级确定性规则）结合昼夜情境选出可见地标，深夜无亮灯商铺时强制触发 `ABSTAIN_GEOMETRY_ANCHOR` 主动拒答。
4. **`plan_alley_arrival`**（完整编排，单店至多 13 次高德真实接口）
   - 参数：`{ "keyword": "银丝面馆", "city": "常州", "scene": "rain" }`
   - 作用：一键执行完整行前 30 秒决策，输出无综合分的物理对比决策卡、有符号翻转临界 `flipMin`、几何/实体/数值（≤15% 误差）硬校验结果，以及带同城 `from` 坐标的高德 `/navigation` 双对比链接。

## 环境变量

所有密钥仅从环境变量或本地 `.env` 读取，严禁写入代码或公开静态包：
- `AMAP_WEB_KEY`（**必填**）：高德开放平台 Web 服务 Key（用于 POI、步行/驾车路径与实时 `tmcs`）。
- `QIANYU_API_KEY`（可选）：高德千舆空间智能 API Key。
- `QIANYU_API_URL`（可选）：千舆空间智能推理接口 URL。
- `QIANYU_MODEL`（可选）：千舆模型名称，默认 `qianyu-spatial`。

## 边界与合规

- **API 调用账本透明**：完整编排 `plan_alley_arrival` 单店冷启动至多 **13 次**高德真实接口（1 门店定位 + 1 周边 600m 锚点 `children=1` + 至多 3 步行 + 至多 2 驾车 `tmcs` + 每候选入口至多 2 拐角 30m 真地标、相同拐角去重）；Web 端切换 `day/night/rain` 情境走 `/api/decide` 消耗 **0 次**高德 API。
- **千舆降级如实标注**：当千舆调用失败或超时（Key 已配置且 geo/text-search/direction 已 live 实测），返回体显式标注 `qianyuUsed: false`、`decisionSource: "deterministic_fallback"`，由确定性物理耗时、实时 `tmcs` 与几何硬校验引擎接管，千舆未参与时如实标注。
- **数据合规与物理盲区**：零第三方爬虫，不持久化囤积高德原始 POI 与路径折线；公开地图接口无法实时感知临时市政施工围挡、昨日刚撤牌商铺或物业夜间锁闭小门，最终出行请以现场交通标识与高德行中实时导航为准。

## 快速自测

```bash
printf '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}\n{"jsonrpc":"2.0","id":2,"method":"tools/list"}\n' | node mcp/server.mjs
```
