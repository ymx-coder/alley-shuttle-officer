千里江山图按原提示词重建（2026-12-23）：临水村屋屋脊视觉线索、厚檐侧窗柱脚石基窄石院错缝湿暗石阶、岸线石嘴凹湾半浸岩石水草、桥柱绕流浅滩倒影、树群疏密、石青石绿赭色淡墨断续短皴、绢本云墨；约50秒自动漫游原画起镜→入画视差→绕屋遮挡接下游→沿江飞行绕山见峰→抬升回望，拖拽打断停手4秒恢复。复联大厦加贾维斯扫描重构环与20秒电影运镜。Blender短皴烘焙更新limestone贴图。npm test 123/123。

# 证据账本

- 生成时间：2026-12-20T15:55:33.251Z
- 预注册主分母：30 店 × 3 情境 = 90 组；实测 90 组；失败 0 店丢失 0 组，失败计入主分母不排除。
- 每情境纳入 N：day=30/30，night=30/30，rain=30/30。
- 千舆五态：success=90，checked=90，decided=0，fallback=0，timeout=0。三态互斥规则：success 时不计 fallback；降级层不计二次触发。
- 暗巷拒答独立覆盖：night 拒答 1/30 店（独立门店数，非重复样本）；禁车吸附触发 0/30 店。N<3 的指标标注「小样本仅参考」，禁止推断。
- 盲标：公开表 eval/blind-sheet-public.json（无映射），映射 eval/blind-key.json，标注 eval/blind-labels.json（rater 为空=待填，未填前不报胜率/Kappa）。
- 产物证据：本地最新源码 alley-v49（sw.js CACHE=alley-v49，npm test 185/185）；部署地址 https://xiang-kou-jie-bo.netlify.app ，线上版本提交前核对，未部署前不称线上为 v48；vercel.json includeFiles 含 mcp.json；真截图/视频/签名声明状态见 docs/submission-checklist.md（待办即待办，如实标注）。
- tests 映射：npm test 见当前全量结果（历史 58/58 为 2026-12-20 口径，tests/qianyu-spatial.test.mjs：空步行 decide 不 400、S02/S03 卡面矛盾校验、千舆交叉核验、等时圈入透镜、pending 短缓存+续查回写、盲表映射/MCP 默认关静态检查）。
-   修复（2026-12-20 夜）：4 运行时 Bug 已修（空步行 400、pending 6h 死缓存、pollSpatial 无界/串店竞态、S02/S03 自相矛盾）；千舆 text-search/direction 返回实际使用交叉核验+traceId 留痕；等时圈在裁决前收齐并入极光透镜不确定性（面内 -0.3/面外 +0.6）；截图脚本全带 world 参数绕选择器；去伪「高斯泼溅」标签与地图 3D 倾斜；双透镜默认统一 spaceship；等时圈图层可开关；eval/blind-sheet.json 泄密表已删除且生成器不再落盘；MCP spatial 默认 false、polygon 裁至 200 点。

## 失败门店去向清单

- 无失败门店。

## 口径规则

- 主分母固定为预注册应测组数，所有比率可由 report.md 逐例表复算。
- 可达性/拒答判定由确定性几何+硬校验独立执行，判定者与被测系统分离留痕于 validation 字段。
- 同一证据缺口只在账本计一次，清单勾选与账本一致。

2026-12-26 千舆实网：等时圈 ok 54点 areaKm2 0.023 task at1-bf438b1d209f55ba04faaea8d2c9b1a5650088af654715；客群 PROFILE_SQL_TASK 完成100% 结果拉取断连 result_unavailable task at1-d63027b2e49102dd765c16f80e0a90075d655f2edc03cc，续查不扣分。船夫静态面部真机未测。
2026-12-26 20:21 真机 L2 排查：线上探店等时圈/客群 submit_failed code=2001 Credits 余额不足，本地同密钥直连提交同样余额不足，积分已再次耗尽（12:09 查 14733）。烧分路径为悬停/输入/空闲预探每店提交空间算子 750 积分。v45 修复：预探 spatial=false 只显式探店提交、空间等待 900ms→4.5s、客户端超时 1.5s→6s、续查任一算子完成即重裁决更新 L 级、每日提交护栏 40→24。已部署 Netlify alley-v45 验证 health 全 true。L1 需积分补充后显式探店验证，未编造。

2026-12-27 DSH验收修复：空多边形不再判L1、续查结果缓存回写、推荐=净效用榜首（护栏内）、450m/绕行比改提醒非硬剔除、画像负担入选择、伪绕行置空、BGM自制。
