# 《巷口接驳官》真实 API 消融与强基线评测报告

- 生成时间：2026-12-20T15:55:33.243Z
- 样本配置：30 家（成功 30 家，失败 0 家；共 90 组「店 × 3情境」样本）
- 主分母（预注册）：应测 90 组（30 店 × 3 情境），实测 90 组，失败丢失 0 组（失败不排除出主分母，见证据账本）
- 每情境纳入：day/night/rain 各 30/30 店（应测 30/情境）
- 千舆五态计数：success=90 checked=90 decided=0 fallback=0 timeout=0（checked=REST 复核成功，decided=模型给出 strategy/bestEntryId；REST 路径 decided 恒为 0，不得称模型裁决）
- 千舆实测覆盖：90/90 组（主分母口径 90/90）

## 1. 工程与 API 账本实测

| 指标 | 实测值 |
| :--- | :---: |
| 单店冷启动平均高德调用次数 | 11.00 次（峰值 13 次） |
| 情境切换（night / rain）高德新增调用 | 0 次 |
| 端到端冷启动延迟 P50 / P95 | 11506 ms / 14808 ms |
| 系统硬校验通过率（几何左右转+同侧地标+≤15%数值锁） | 90/90 (100.0%) |
| 强基线B+ 硬校验通过率 | 80/90 (88.9%) |

## 2. 真实物理痛点检出统计（不落盘原始 POI / 折线）

| 真实痛点维度 | 检出门店数 | 占比 |
| :--- | :---: | :---: |
| 存在车步倒挂（flipMin > 0） | 20/30 | 66.7% |
| 存在单向绕行 ≥ 500m | 17/30 | 56.7% |
| 存在实时 tmcs 拥堵 ≥ 200m | 1/30 | 3.3% |
| 触发纯步行街/禁车区吸附（>80m） | 0/30 | 0.0% |

## 3. 本系统 vs 强规则基线 B+ 消融对照

| 对比项 | 本系统 | 强规则基线 B+ |
| :--- | :---: | :---: |
| 策略分歧组数 | 17/90 (18.9%) | — |
| 拐角地标选择分歧组数 | 52/90 (57.8%) | — |
| 深夜暗巷主动拒答次数 | 1/30 (3.3%) | 0/30 (0.0%) |
| 深夜非亮灯地标误导次数（越低越好） | 0/30 (0.0%) | 10/30 (33.3%) |

## 4. 双人独立盲测胜率与 Cohen's Kappa

尚未填写双人独立盲标文件 `eval/blind-labels.json`（90 组 rater 全空=PENDING）。请将 `eval/blind-sheet-public.json`（不含 optionA/optionB 映射）交由 2 名独立盲测员填写后运行 `node eval/cli.mjs score-blind` 计算胜率与 Cohen's Kappa；未填前不报胜率/Kappa。

## 5. 逐例脱敏摘要（仅聚合字段，无原始坐标与折线）

| Case | 门店 | 情境 | 决策源 | 系统策略 | 基线B+策略 | Δt_flip(分) | 系统地标 | 基线地标 | 硬校验 |
| :--- | :--- | :---: | :--- | :--- | :--- | :---: | :--- | :--- | :---: |
| S01-day | 常州银丝面馆(汉江路店) | day | qianyu_checked_guarded | taxi_dropoff | taxi_dropoff | 2 | 汐畔养护SPA | 兴业银行(新北支行) | PASS |
| S01-night | 常州银丝面馆(汉江路店) | night | qianyu_checked_guarded | ABSTAIN_GEOMETRY_ANCHOR | taxi_dropoff | 1.6 | 主动拒答 | 汐畔养护SPA | PASS |
| S01-rain | 常州银丝面馆(汉江路店) | rain | qianyu_checked_guarded | taxi_dropoff | taxi_dropoff | 1 | 汐畔养护SPA | 兴业银行(新北支行) | PASS |
| S02-day | 双桂坊美食街 | day | qianyu_checked_guarded | walk_entrance | taxi_to_door | — | 锅贴王小吃 | 蜜雪冰城(公园路60号双桂坊传统美食街往东红绿灯旁) | PASS |
| S02-night | 双桂坊美食街 | night | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -1.8 | 重庆酸辣粉 | 蜜雪冰城(公园路60号双桂坊传统美食街往东红绿灯旁) | PASS |
| S02-rain | 双桂坊美食街 | rain | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -2.7 | 重庆酸辣粉 | 蜜雪冰城(公园路60号双桂坊传统美食街往东红绿灯旁) | PASS |
| S03-day | 青果巷 | day | qianyu_checked_guarded | walk_entrance | walk_entrance | -0.8 | 囍榷·小巷人家(青果巷店) | 味之山海 | PASS |
| S03-night | 青果巷 | night | qianyu_checked_guarded | walk_entrance | taxi_to_door | -1.4 | 唐宴(青果巷店) | 味之山海 | PASS |
| S03-rain | 青果巷 | rain | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -2.2 | 囍榷·小巷人家(青果巷店) | 味之山海 | PASS |
| S04-day | 南大街商业步行街(慈善广场店) | day | qianyu_checked_guarded | walk_entrance | taxi_to_door | -1.3 | 蜜雪冰城(公园路60号双桂坊传统美食街往东红绿灯旁) | 蜜雪冰城(公园路60号双桂坊传统美食街往东红绿灯旁) | PASS |
| S04-night | 南大街商业步行街(慈善广场店) | night | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -1.9 | 蜜雪冰城(公园路60号双桂坊传统美食街往东红绿灯旁) | 蜜雪冰城(公园路60号双桂坊传统美食街往东红绿灯旁) | PASS |
| S04-rain | 南大街商业步行街(慈善广场店) | rain | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -2.8 | 蜜雪冰城(公园路60号双桂坊传统美食街往东红绿灯旁) | 蜜雪冰城(公园路60号双桂坊传统美食街往东红绿灯旁) | PASS |
| S05-day | 菊英面店(中山南路总店) | day | qianyu_checked_guarded | taxi_dropoff | taxi_dropoff | 1.7 | 知参堂(鼓楼店) | 吴阿姨葱包桧 | PASS |
| S05-night | 菊英面店(中山南路总店) | night | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -2.1 | 衢州烤饼(中山南路店) | 豫东黄牛肉(南宋市井街店) | PASS |
| S05-rain | 菊英面店(中山南路总店) | rain | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -3.4 | 豫东黄牛肉(南宋市井街店) | 豫东黄牛肉(南宋市井街店) | PASS |
| S06-day | 河坊街 | day | qianyu_checked_guarded | walk_entrance | walk_entrance | -0.7 | 牛肉饼小吃 | 杭州百花酥 | PASS |
| S06-night | 河坊街 | night | qianyu_checked_guarded | walk_entrance | taxi_to_door | -1.1 | 牛肉饼小吃 | 杭州百花酥 | PASS |
| S06-rain | 河坊街 | rain | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -1.7 | 牛肉饼小吃 | 杭州百花酥 | PASS |
| S07-day | 四季民福烤鸭店(前门店) | day | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -2.5 | 四季大前门门钉肉饼 | 浙江非遗烧饼 | PASS |
| S07-night | 四季民福烤鸭店(前门店) | night | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -2.4 | 尹三烤鸭店(前门总店) | 浙江非遗烧饼 | PASS |
| S07-rain | 四季民福烤鸭店(前门店) | rain | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -3.9 | 尹三烤鸭店(前门总店) | 浙江非遗烧饼 | PASS |
| S08-day | 南锣鼓巷 | day | qianyu_checked_guarded | taxi_dropoff | walk_entrance | 1.9 | 尹三豆汁冰淇淋(南锣鼓巷店) | 京味悠品 | PASS |
| S08-night | 南锣鼓巷 | night | qianyu_checked_guarded | taxi_dropoff | walk_entrance | 1.4 | 尹三豆汁冰淇淋(南锣鼓巷店) | 京味悠品 | PASS |
| S08-rain | 南锣鼓巷 | rain | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -9.3 | 步距 | 无 | PASS |
| S09-day | 宽窄巷子景区 | day | qianyu_checked_guarded | walk_entrance | taxi_to_door | -1.1 | 乌梅厢(宽窄巷子店) | Peet's皮爷咖啡(宽窄巷子店) | PASS |
| S09-night | 宽窄巷子景区 | night | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -1.8 | 乌梅厢(宽窄巷子店) | Peet's皮爷咖啡(宽窄巷子店) | PASS |
| S09-rain | 宽窄巷子景区 | rain | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -2.9 | 乌梅厢(宽窄巷子店) | Peet's皮爷咖啡(宽窄巷子店) | PASS |
| S10-day | 锦里古街 | day | qianyu_checked_guarded | walk_entrance | taxi_to_door | -1.1 | 李记老妈蹄花(武侯店) | 桥头火锅底料(锦里店) | PASS |
| S10-night | 锦里古街 | night | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -1.9 | 李记老妈蹄花(武侯店) | 桥头火锅底料(锦里店) | PASS |
| S10-rain | 锦里古街 | rain | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -3 | 李记老妈蹄花(武侯店) | 桥头火锅底料(锦里店) | PASS |
| S11-day | 南京夫子庙 | day | qianyu_checked_guarded | walk_entrance | walk_entrance | 1.5 | 李记篆刻(夫子庙秦淮小吃城店) | 李记篆刻(夫子庙秦淮小吃城店) | PASS |
| S11-night | 南京夫子庙 | night | qianyu_checked_guarded | walk_entrance | walk_entrance | 0.7 | 南京夫子庙夜泊秦淮尊经书院酒店 | 李记篆刻(夫子庙秦淮小吃城店) | PASS |
| S11-rain | 南京夫子庙 | rain | qianyu_checked_guarded | taxi_to_door | walk_entrance | -0.6 | 李记篆刻(夫子庙秦淮小吃城店) | 李记篆刻(夫子庙秦淮小吃城店) | PASS |
| S12-day | 老门东 | day | qianyu_checked_guarded | walk_entrance | walk_entrance | -0.5 | DQ·蛋糕·冰淇淋(南京老门东店) | 城南旧影旗袍全家福摄影写真体验馆(夫子庙秦淮风光带店) | PASS |
| S12-night | 老门东 | night | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -1.7 | 茅台冰淇淋老门东店 | 城南旧影旗袍全家福摄影写真体验馆(夫子庙秦淮风光带店) | PASS |
| S12-rain | 老门东 | rain | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -2.1 | DQ·蛋糕·冰淇淋(南京老门东店) | 城南旧影旗袍全家福摄影写真体验馆(夫子庙秦淮风光带店) | PASS |
| S13-day | 上海城隍庙 | day | qianyu_checked_guarded | walk_entrance | walk_entrance | -0.9 | 豫茶园(上海城隍庙店) | 豫茶园(上海城隍庙店) | PASS |
| S13-night | 上海城隍庙 | night | qianyu_checked_guarded | walk_entrance | taxi_to_door | -1.3 | 豫茶园(上海城隍庙店) | 豫茶园(上海城隍庙店) | PASS |
| S13-rain | 上海城隍庙 | rain | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -1.9 | 豫茶园(上海城隍庙店) | 豫茶园(上海城隍庙店) | PASS |
| S14-day | 上海田子坊 | day | qianyu_checked_guarded | walk_entrance | taxi_to_door | -1.3 | 姥爷·私宴 | 蜜雪冰城(田子坊店) | PASS |
| S14-night | 上海田子坊 | night | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -1.8 | 姥爷·私宴 | 蜜雪冰城(田子坊店) | PASS |
| S14-rain | 上海田子坊 | rain | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -2.5 | 姥爷·私宴 | 蜜雪冰城(田子坊店) | PASS |
| S15-day | 永庆坊 | day | qianyu_checked_guarded | walk_entrance | walk_entrance | — | 贰拾物语 | 贰拾物语 | PASS |
| S15-night | 永庆坊 | night | qianyu_checked_guarded | walk_entrance | walk_entrance | — | 一桌广州记忆商店(永庆坊店) | 贰拾物语 | PASS |
| S15-rain | 永庆坊 | rain | qianyu_checked_guarded | walk_entrance | walk_entrance | — | 贰拾物语 | 贰拾物语 | PASS |
| S16-day | 北京路 | day | qianyu_checked_guarded | walk_entrance | walk_entrance | 1.2 | 麦当劳甜品站(北京路地铁站店) | 麦当劳甜品站(北京路地铁站店) | PASS |
| S16-night | 北京路 | night | qianyu_checked_guarded | walk_entrance | walk_entrance | 0.8 | 麦当劳甜品站(北京路地铁站店) | 麦当劳甜品站(北京路地铁站店) | PASS |
| S16-rain | 北京路 | rain | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -2.6 | 陶陶居饼家(北京路旗舰店) | CHAGEE霸王茶姬(广州北京路步行街-茶行主题店) | PASS |
| S17-day | 东门老街 | day | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -1.7 | 步距 | 无 | PASS |
| S17-night | 东门老街 | night | qianyu_checked_guarded | walk_entrance | taxi_to_door | 0.2 | 胖哥俩肉蟹煲(深圳华润1234店) | 无 | PASS |
| S17-rain | 东门老街 | rain | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -3.1 | 步距 | 无 | PASS |
| S18-day | 南头古城 | day | qianyu_checked_guarded | taxi_dropoff | taxi_dropoff | 6.2 | SIMPLEMILL朴坊南头古城店 | 接二连三·糖水&街头小吃 | PASS |
| S18-night | 南头古城 | night | qianyu_checked_guarded | taxi_dropoff | taxi_dropoff | 5.7 | 别处咖啡商店ANOTHER COFFEE STORE | 接二连三·糖水&街头小吃 | PASS |
| S18-rain | 南头古城 | rain | qianyu_checked_guarded | taxi_dropoff | taxi_dropoff | 4.9 | SIMPLEMILL朴坊南头古城店 | 接二连三·糖水&街头小吃 | PASS |
| S19-day | 户部巷 | day | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -1.9 | 周黑鸭(斗级营店) | 周黑鸭(斗级营店) | PASS |
| S19-night | 户部巷 | night | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -2.8 | 李若桃·手作酸奶铺(武汉斗级营黄鹤楼店) | 周黑鸭(斗级营店) | PASS |
| S19-rain | 户部巷 | rain | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -4.2 | 周黑鸭(斗级营店) | 周黑鸭(斗级营店) | PASS |
| S20-day | 昙华林 | day | qianyu_checked_guarded | walk_entrance | walk_entrance | -0.1 | 弎歺食汇所(昙华林店) | 弎歺食汇所(昙华林店) | PASS |
| S20-night | 昙华林 | night | qianyu_checked_guarded | walk_entrance | walk_entrance | -0.3 | 弎歺食汇所(昙华林店) | 弎歺食汇所(昙华林店) | PASS |
| S20-rain | 昙华林 | rain | qianyu_checked_guarded | taxi_to_door | walk_entrance | -0.5 | 弎歺食汇所(昙华林店) | 弎歺食汇所(昙华林店) | PASS |
| S21-day | 太平老街历史文化街区 | day | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -2.7 | 七块青方臭名远扬臭豆腐(西牌楼店) | 七块青方臭名远扬臭豆腐(西牌楼店) | PASS |
| S21-night | 太平老街历史文化街区 | night | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -4 | 非遗毛豆腐(西牌楼街店) | 七块青方臭名远扬臭豆腐(西牌楼店) | PASS |
| S21-rain | 太平老街历史文化街区 | rain | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -6.1 | 七块青方臭名远扬臭豆腐(西牌楼店) | 七块青方臭名远扬臭豆腐(西牌楼店) | PASS |
| S22-day | 坡子街 | day | qianyu_checked_guarded | walk_entrance | walk_entrance | -0.4 | 胡犇嗲单车烧烤(坡子街店) | 胡犇嗲单车烧烤(坡子街店) | PASS |
| S22-night | 坡子街 | night | qianyu_checked_guarded | walk_entrance | walk_entrance | -0.7 | 胡犇嗲单车烧烤(坡子街店) | 胡犇嗲单车烧烤(坡子街店) | PASS |
| S22-rain | 坡子街 | rain | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -1 | 胡犇嗲单车烧烤(坡子街店) | 胡犇嗲单车烧烤(坡子街店) | PASS |
| S23-day | 回民街 | day | qianyu_checked_guarded | walk_entrance | walk_entrance | — | 西仓面馆 | 老陈家卤汁凉粉 | PASS |
| S23-night | 回民街 | night | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -4.1 | 秀琴商店(西仓南巷店) | 秀琴商店(西仓南巷店) | PASS |
| S23-rain | 回民街 | rain | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -6.4 | 秀琴商店(西仓南巷店) | 秀琴商店(西仓南巷店) | PASS |
| S24-day | 永兴坊 | day | qianyu_checked_guarded | walk_entrance | walk_entrance | — | 永兴坊·绥德羊杂碎羊肉面 | 永兴坊·绥德羊杂碎羊肉面 | PASS |
| S24-night | 永兴坊 | night | qianyu_checked_guarded | walk_entrance | taxi_to_door | — | 永兴坊·绥德羊杂碎羊肉面 | 星巴克(永兴坊店) | PASS |
| S24-rain | 永兴坊 | rain | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -1.8 | 永兴坊·绥德羊杂碎羊肉面 | 星巴克(永兴坊店) | PASS |
| S25-day | 磁器口古镇 | day | qianyu_checked_guarded | walk_entrance | walk_entrance | -3.3 | 塞纳左岸咖啡(磁器口古镇店) | 三妹磁器口特色小吃 | PASS |
| S25-night | 磁器口古镇 | night | qianyu_checked_guarded | walk_entrance | walk_entrance | -5.6 | 塞纳左岸咖啡(磁器口古镇店) | 三妹磁器口特色小吃 | PASS |
| S25-rain | 磁器口古镇 | rain | qianyu_checked_guarded | taxi_to_door | walk_entrance | -9.3 | 塞纳左岸咖啡(磁器口古镇店) | 三妹磁器口特色小吃 | PASS |
| S26-day | 洪崖洞民俗风貌区 | day | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -1.9 | 洪崖洞大酒店大堂 | 渝中区个体劳动者协会党群服务中心 | PASS |
| S26-night | 洪崖洞民俗风貌区 | night | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -2.6 | 洪崖洞大酒店大堂 | 渝中区个体劳动者协会党群服务中心 | PASS |
| S26-rain | 洪崖洞民俗风貌区 | rain | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -3.7 | 洪崖洞大酒店大堂 | 渝中区个体劳动者协会党群服务中心 | PASS |
| S27-day | 三坊七巷 | day | qianyu_checked_guarded | taxi_dropoff | taxi_dropoff | 7.4 | 小时候童年小卖部 | 小时候童年小卖部 | PASS |
| S27-night | 三坊七巷 | night | qianyu_checked_guarded | taxi_dropoff | taxi_dropoff | 6.9 | 小时候童年小卖部 | 小时候童年小卖部 | PASS |
| S27-rain | 三坊七巷 | rain | qianyu_checked_guarded | taxi_dropoff | taxi_dropoff | 6.2 | 小时候童年小卖部 | 小时候童年小卖部 | PASS |
| S28-day | 上下杭 | day | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -3.9 | FREE ZONE COFFEE(上杭店) | 最初的茉莉(上下杭店) | PASS |
| S28-night | 上下杭 | night | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -5.8 | FREE ZONE COFFEE(上杭店) | 最初的茉莉(上下杭店) | PASS |
| S28-rain | 上下杭 | rain | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -8.8 | FREE ZONE COFFEE(上杭店) | 最初的茉莉(上下杭店) | PASS |
| S29-day | 平江路 | day | qianyu_checked_guarded | walk_entrance | taxi_to_door | -1 | 23号杂货铺 | 23号杂货铺 | PASS |
| S29-night | 平江路 | night | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -1.5 | 23号杂货铺 | 23号杂货铺 | PASS |
| S29-rain | 平江路 | rain | qianyu_checked_guarded | taxi_to_door | taxi_to_door | -2.3 | 23号杂货铺 | 23号杂货铺 | PASS |
| S30-day | 山塘街 | day | qianyu_checked_guarded | walk_entrance | walk_entrance | — | 小狐狸茶馆 | 小狐狸茶馆 | PASS |
| S30-night | 山塘街 | night | qianyu_checked_guarded | walk_entrance | walk_entrance | — | 小狐狸茶馆 | 小狐狸茶馆 | PASS |
| S30-rain | 山塘街 | rain | qianyu_checked_guarded | walk_entrance | walk_entrance | — | 小狐狸茶馆 | 小狐狸茶馆 | PASS |
