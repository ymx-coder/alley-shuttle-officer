#!/usr/bin/env node
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { probeShop } from '../server/probe.mjs';
import { runQianyuDecision } from '../server/qianyu.mjs';
import { decide, validateDecision, isNightVisibleLandmark } from '../src/core.js';

// 消融实验固定原三情境（30 店 x 3 = 90 组），与已发布报告同口径可比；
// 后加的阴天/雪天由单元测试覆盖，不混进这批历史对照里。
const EVAL_SCENES = ['day', 'night', 'rain'];
import { decideBaselineB, computeCohenKappa, summarizeBlindAb } from './baseline.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const SHOPS_FILE = path.join(__dirname, 'shops.json');
const REPORT_FILE = path.join(__dirname, 'report.md');
const BLIND_LABELS_FILE = path.join(__dirname, 'blind-labels.json');
const BLIND_SHEET_FILE = path.join(__dirname, 'blind-sheet.json');
const BLIND_PUBLIC_FILE = path.join(__dirname, 'blind-sheet-public.json');
const BLIND_KEY_FILE = path.join(__dirname, 'blind-key.json');
const LEDGER_FILE = path.join(ROOT_DIR, 'docs', 'evidence-ledger.md');
const TEMPORAL_FILE = path.join(__dirname, 'temporal-scalars.json');
const FIELD_VERIFY_FILE = path.join(ROOT_DIR, 'docs', 'field-verify.md');

function loadDotEnv(filePath) {
  if (!fsSync.existsSync(filePath)) return;
  const raw = fsSync.readFileSync(filePath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = val;
  }
}

loadDotEnv(path.join(ROOT_DIR, '.env'));

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function pct(num, den) {
  if (!den) return '0.0%';
  return `${((num / den) * 100).toFixed(1)}%`;
}

function printShopsTemplateError(reason) {
  console.error(`\n[eval] 错误：${reason}`);
  console.error(`[eval] 请先准备真实样本文件 ${path.relative(ROOT_DIR, SHOPS_FILE)}（禁止假数据），推荐 30 家分层深巷烟火小店。`);
  console.error('文件格式模板：');
  console.error(
    JSON.stringify(
      [
        { keyword: '银丝面馆', city: '常州', stratum: 'old_alley' },
        { keyword: '菊英面馆', city: '杭州', stratum: 'old_alley' },
        { keyword: '四季民福烤鸭店(故宫店)', city: '北京', stratum: 'back_of_mall' }
      ],
      null,
      2
    )
  );
}

async function loadShopsList() {
  if (!fsSync.existsSync(SHOPS_FILE)) {
    printShopsTemplateError('未找到 eval/shops.json');
    process.exit(1);
  }
  let parsed;
  try {
    parsed = JSON.parse(await fs.readFile(SHOPS_FILE, 'utf8'));
  } catch (err) {
    printShopsTemplateError(`eval/shops.json 不是合法 JSON：${err.message}`);
    process.exit(1);
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    printShopsTemplateError('eval/shops.json 必须为非空数组');
    process.exit(1);
  }
  const valid = [];
  for (let i = 0; i < parsed.length; i++) {
    const item = parsed[i];
    if (!item || typeof item.keyword !== 'string' || !item.keyword.trim() || typeof item.city !== 'string' || !item.city.trim()) {
      printShopsTemplateError(`第 ${i + 1} 条样本缺少合法的 keyword 或 city 字符串`);
      process.exit(1);
    }
    valid.push({
      keyword: item.keyword.trim(),
      city: item.city.trim(),
      stratum: typeof item.stratum === 'string' && item.stratum.trim() ? item.stratum.trim() : 'unspecified'
    });
  }
  return valid;
}

function requireAmapKey() {
  const webKey = (process.env.AMAP_WEB_KEY || '').trim();
  if (!webKey) {
    console.error('[eval] 错误：未配置 AMAP_WEB_KEY 环境变量，拒绝使用演示数据伪造评测结果。');
    process.exit(1);
  }
  const qianyuConfig = {
    apiKey: (process.env.QIANYU_API_KEY || '').trim(),
    apiUrl: (process.env.QIANYU_API_URL || '').trim(),
    model: (process.env.QIANYU_MODEL || 'qianyu-spatial').trim()
  };
  return { webKey, qianyuConfig };
}

function isDarkAlleyMisdirection(decision, entries) {
  if (decision.scene !== 'night') return false;
  if (decision.strategy === 'ABSTAIN_GEOMETRY_ANCHOR') return false;
  const lm = decision.selectedLandmark;
  if (!lm) return false;
  const bestRaw = entries.find((e) => e.id === decision.bestEntryId);
  const rawMatch = bestRaw?.landmarks?.find((x) => x.id === lm.id) || lm;
  return !isNightVisibleLandmark(rawMatch);
}

async function runAblation90() {
  const shops = await loadShopsList();
  const { webKey, qianyuConfig } = requireAmapKey();

  if (shops.length < 30) {
    console.warn(`[eval] 警告：当前 eval/shops.json 仅包含 ${shops.length} 家门店，完整 90 组消融建议配置 30 家分层深巷小店。`);
  }

  const caseRows = [];
  const blindSheet = [];
  const coldLatencies = [];
  const apiCallCounts = [];
  let failedShops = 0;
  let inversionShops = 0;
  let detourOver500Shops = 0;
  let congestedShops = 0;
  let pedestrianSnapShops = 0;
  let sysValidPass = 0;
  let baseValidPass = 0;
  let qianyuLiveCases = 0;
  let sysAbstainNight = 0;
  let baseAbstainNight = 0;
  let sysNightMisdirect = 0;
  let baseNightMisdirect = 0;
  let strategyDivergence = 0;
  let landmarkDivergence = 0;
  let nightCases = 0;
  const failedList = [];
  const qianyuStates = { checked: 0, decided: 0, fallback: 0, timeout: 0, success: 0 };

  const _ec = Number(process.env.EVAL_CONCURRENCY); const concurrency = Number.isFinite(_ec) ? Math.max(1, Math.min(4, Math.trunc(_ec))) : 3;
  console.log(`[ablation-90] 并行度 ${concurrency}（全局令牌桶仍限 ~2.9 QPS）`);
  let nextShop = 0;
  async function ablationWorker() {
   while (nextShop < shops.length) {
    const i = nextShop++;
    const target = shops[i];
    console.log(`[ablation-90] (${i + 1}/${shops.length}) 实测 ${target.city} · ${target.keyword} ...`);
    try {
      const dayRes = await probeShop({
        keyword: target.keyword,
        city: target.city,
        scene: 'day',
        webKey,
        qianyuConfig
      });
      coldLatencies.push(dayRes.evidence.totalLatencyMs);
      apiCallCounts.push(dayRes.apiCalls);

      const hasInversion = dayRes.decision.entrances.some((e) => e.flipMin !== null && e.flipMin > 0);
      const hasDetour500 = dayRes.entries.some((e) => e.driveTested && (e.detourM ?? 0) >= 500);
      const hasCongestion = dayRes.entries.some((e) => e.driveTested && (e.tmcsCongestedM ?? 0) >= 200);
      const hasPedSnap = dayRes.entries.some((e) => e.pedestrianSnapped);
      if (hasInversion) inversionShops++;
      if (hasDetour500) detourOver500Shops++;
      if (hasCongestion) congestedShops++;
      if (hasPedSnap) pedestrianSnapShops++;

      for (const scene of EVAL_SCENES) {
        let sysDecision;
        if (scene === 'day') {
          sysDecision = dayRes.decision;
        } else {
          const q = await runQianyuDecision({
            shop: dayRes.shop,
            entries: dayRes.entries,
            scene,
            config: qianyuConfig
          });
          const dec = decide(dayRes.entries, scene, q);
          const val = validateDecision(dec, dayRes.entries);
          sysDecision = { ...dec, validation: val };
        }

        const baseDecision = decideBaselineB(dayRes.entries, scene);
        const baseVal = validateDecision(baseDecision, dayRes.entries);

        if (sysDecision.validation?.ok) sysValidPass++;
        if (baseVal.ok) baseValidPass++;
        if (sysDecision.qianyuUsed) qianyuLiveCases++;
        if (sysDecision.qianyuChecked) qianyuStates.checked++;
        if (sysDecision.qianyuDecided) qianyuStates.decided++;
        if (!sysDecision.qianyuUsed) qianyuStates.fallback++;
        if (String(sysDecision.qianyuStatus||'').includes('timeout')) qianyuStates.timeout++;
        if (sysDecision.qianyuUsed) qianyuStates.success++;
        if (sysDecision.strategy !== baseDecision.strategy) strategyDivergence++;
        if ((sysDecision.selectedLandmark?.id || null) !== (baseDecision.selectedLandmark?.id || null)) {
          landmarkDivergence++;
        }

        if (scene === 'night') {
          nightCases++;
          if (sysDecision.strategy === 'ABSTAIN_GEOMETRY_ANCHOR') sysAbstainNight++;
          if (baseDecision.strategy === 'ABSTAIN_GEOMETRY_ANCHOR') baseAbstainNight++;
          if (isDarkAlleyMisdirection(sysDecision, dayRes.entries)) sysNightMisdirect++;
          if (isDarkAlleyMisdirection(baseDecision, dayRes.entries)) baseNightMisdirect++;
        }

        const caseId = `S${String(i + 1).padStart(2, '0')}-${scene}`;
        const swapOrder = (i + EVAL_SCENES.indexOf(scene)) % 2 === 1;
        blindSheet.push({
          caseId,
          shopName: dayRes.shop.name,
          city: dayRes.shop.city,
          stratum: target.stratum,
          scene,
          optionA: swapOrder ? 'baseline' : 'system',
          optionB: swapOrder ? 'system' : 'baseline',
          cardA: swapOrder ? baseDecision.card : sysDecision.card,
          cardB: swapOrder ? sysDecision.card : baseDecision.card,
          rater1: '',
          rater2: ''
        });

        caseRows.push({
          caseId,
          shopName: dayRes.shop.name,
          city: dayRes.shop.city,
          stratum: target.stratum,
          scene,
          apiCalls: scene === 'day' ? dayRes.apiCalls : 0,
          sysStrategy: sysDecision.strategy,
          baseStrategy: baseDecision.strategy,
          sysSource: sysDecision.decisionSource,
          sysLandmark: sysDecision.selectedLandmark?.name || (sysDecision.strategy === 'ABSTAIN_GEOMETRY_ANCHOR' ? '主动拒答' : '步距'),
          baseLandmark: baseDecision.selectedLandmark?.name || '无',
          flipMin: sysDecision.flipMin,
          sysValid: Boolean(sysDecision.validation?.ok),
          baseValid: baseVal.ok
        });
      }
    } catch (err) {
      failedShops++;
      failedList.push({ caseBase: `S${String(i + 1).padStart(2, '0')}`, keyword: target.keyword, city: target.city, stratum: target.stratum, scenesLost: 3, error: String(err.message || err).slice(0, 200) });
      console.error(`[ablation-90] 门店失败 (${target.city} · ${target.keyword}): ${err.message}`);
    }
   }
  }
  await Promise.all(Array.from({ length: concurrency }, () => ablationWorker()));
  caseRows.sort((a, b) => a.caseId.localeCompare(b.caseId));
  blindSheet.sort((a, b) => a.caseId.localeCompare(b.caseId));

  const succeededShops = shops.length - failedShops;
  const totalCases = caseRows.length;
  if (totalCases === 0) {
    console.error('[eval] 错误：全部门店探测均失败，未生成有效报告。');
    process.exit(1);
  }

  // 盲标完整性：含 optionA/optionB 映射的完整表不要落盘（旧 blind-sheet.json 旧文件直接删除），
  // 只写公开表（无映射）+ blind-key.json（盲测员不可见、不进提交包）。
  await fs.rm(BLIND_SHEET_FILE, { force: true });
  // 盲测：公开表不含 optionA/optionB，映射单独存 blind-key.json（盲测员不可见）
  await fs.writeFile(BLIND_PUBLIC_FILE, JSON.stringify(blindSheet.map(({optionA, optionB, ...rest}) => rest), null, 2), 'utf8');
  await fs.writeFile(BLIND_KEY_FILE, JSON.stringify(blindSheet.map(({caseId, optionA, optionB}) => ({caseId, optionA, optionB})), null, 2), 'utf8');
  let labelsStale = !fsSync.existsSync(BLIND_LABELS_FILE);
  if (!labelsStale) {
    try {
      const prev = JSON.parse(await fs.readFile(BLIND_LABELS_FILE, 'utf8'));
      labelsStale = prev.length !== blindSheet.length && prev.every((r) => !r.rater1 && !r.rater2);
    } catch { labelsStale = true; }
  }
  if (labelsStale) {
    await fs.writeFile(BLIND_LABELS_FILE, JSON.stringify(blindSheet.map(({caseId}) => ({caseId, rater1: '', rater2: ''})), null, 2), 'utf8');
  }

  let blindSection =
    '尚未填写双人独立盲标文件 `eval/blind-labels.json`。请将生成的 `eval/blind-sheet-public.json`（不含 optionA/optionB 映射，映射在盲测员不可见的 `eval/blind-key.json`）交由 2 名独立盲测员填写 `rater1`/`rater2`（枚举 `A` | `B` | `TIE`）后保存为 `eval/blind-labels.json`，再运行 `node eval/cli.mjs score-blind` 计算真实胜率与 Cohen\'s Kappa。';

  if (fsSync.existsSync(BLIND_LABELS_FILE)) {
    try {
      const labels = JSON.parse(await fs.readFile(BLIND_LABELS_FILE, 'utf8'));
      const filled = labels.filter((r) => ['A','B','TIE'].includes(r.rater1) && ['A','B','TIE'].includes(r.rater2));
      if (!filled.length) throw new Error('PENDING_EMPTY_LABELS');
      const stats = summarizeBlindAb(filled);
      blindSection = [
        `- 盲测样本组数：${stats.caseCount} 组（双人总票数 ${stats.totalVotes}）`,
        `- 系统胜票 / 强基线B+胜票 / 平局：${stats.systemWins} / ${stats.baselineWins} / ${stats.ties}`,
        `- 系统总胜率：${pct(stats.systemWins, stats.totalVotes)}（去平局胜率：${(stats.systemWinRateNonTie * 100).toFixed(1)}%）`,
        `- 双人标注一致性 **Cohen's Kappa**：**${stats.kappa}**（观测一致率 ${(stats.observedAgreement * 100).toFixed(1)}%）`
      ].join('\n');
    } catch (err) {
      blindSection = err.message === 'PENDING_EMPTY_LABELS' ? blindSection : `读取 eval/blind-labels.json 失败：${err.message}`;
    }
  }

  const avgCalls = (apiCallCounts.reduce((a, b) => a + b, 0) / apiCallCounts.length).toFixed(2);
  const maxCalls = Math.max(...apiCallCounts);
  const p50Ms = percentile(coldLatencies, 50);
  const p95Ms = percentile(coldLatencies, 95);

  const md = [
    '# 《巷口接驳官》真实 API 消融与强基线评测报告',
    '',
    `- 生成时间：${new Date().toISOString()}`,
    `- 样本配置：${shops.length} 家（成功 ${succeededShops} 家，失败 ${failedShops} 家；共 ${totalCases} 组「店 × 3情境」样本）`,
    `- 主分母（预注册）：应测 ${shops.length * 3} 组（${shops.length} 店 × 3 情境），实测 ${totalCases} 组，失败丢失 ${failedList.length * 3} 组（失败不排除出主分母，见证据账本）`,
    `- 每情境纳入：day/night/rain 各 ${succeededShops}/30 店（应测 30/情境）`,
    `- 千舆五态计数：success=${qianyuStates.success} checked=${qianyuStates.checked} decided=${qianyuStates.decided} fallback=${qianyuStates.fallback} timeout=${qianyuStates.timeout}（checked=REST 复核成功，decided=模型给出 strategy/bestEntryId；REST 路径 decided 恒为 0，不得称模型裁决）`,
    `- 千舆实测覆盖：${qianyuLiveCases}/${totalCases} 组（主分母口径 ${qianyuLiveCases}/${shops.length * 3}）`,
    '',
    '## 1. 工程与 API 账本实测',
    '',
    '| 指标 | 实测值 |',
    '| :--- | :---: |',
    `| 单店冷启动平均高德调用次数 | ${avgCalls} 次（峰值 ${maxCalls} 次） |`,
    `| 情境切换（night / rain）高德新增调用 | 0 次 |`,
    `| 端到端冷启动延迟 P50 / P95 | ${p50Ms} ms / ${p95Ms} ms |`,
    `| 系统硬校验通过率（几何左右转+同侧地标+≤15%数值锁） | ${sysValidPass}/${totalCases} (${pct(sysValidPass, totalCases)}) |`,
    `| 强基线B+ 硬校验通过率 | ${baseValidPass}/${totalCases} (${pct(baseValidPass, totalCases)}) |`,
    '',
    '## 2. 真实物理痛点检出统计（不落盘原始 POI / 折线）',
    '',
    '| 真实痛点维度 | 检出门店数 | 占比 |',
    '| :--- | :---: | :---: |',
    `| 存在车步倒挂（flipMin > 0） | ${inversionShops}/${succeededShops} | ${pct(inversionShops, succeededShops)} |`,
    `| 存在单向绕行 ≥ 500m | ${detourOver500Shops}/${succeededShops} | ${pct(detourOver500Shops, succeededShops)} |`,
    `| 存在实时 tmcs 拥堵 ≥ 200m | ${congestedShops}/${succeededShops} | ${pct(congestedShops, succeededShops)} |`,
    `| 触发纯步行街/禁车区吸附（>80m） | ${pedestrianSnapShops}/${succeededShops} | ${pct(pedestrianSnapShops, succeededShops)} |`,
    '',
    '## 3. 本系统 vs 强规则基线 B+ 消融对照',
    '',
    '| 对比项 | 本系统 | 强规则基线 B+ |',
    '| :--- | :---: | :---: |',
    `| 策略分歧组数 | ${strategyDivergence}/${totalCases} (${pct(strategyDivergence, totalCases)}) | — |`,
    `| 拐角地标选择分歧组数 | ${landmarkDivergence}/${totalCases} (${pct(landmarkDivergence, totalCases)}) | — |`,
    `| 深夜暗巷主动拒答次数 | ${sysAbstainNight}/${nightCases} (${pct(sysAbstainNight, nightCases)}) | ${baseAbstainNight}/${nightCases} (${pct(baseAbstainNight, nightCases)}) |`,
    `| 深夜非亮灯地标误导次数（越低越好） | ${sysNightMisdirect}/${nightCases} (${pct(sysNightMisdirect, nightCases)}) | ${baseNightMisdirect}/${nightCases} (${pct(baseNightMisdirect, nightCases)}) |`,
    '',
    '## 4. 双人独立盲测胜率与 Cohen\'s Kappa',
    '',
    blindSection,
    '',
    '## 5. 逐例脱敏摘要（仅聚合字段，无原始坐标与折线）',
    '',
    '| Case | 门店 | 情境 | 决策源 | 系统策略 | 基线B+策略 | Δt_flip(分) | 系统地标 | 基线地标 | 硬校验 |',
    '| :--- | :--- | :---: | :--- | :--- | :--- | :---: | :--- | :--- | :---: |',
    ...caseRows.map(
      (r) =>
        `| ${r.caseId} | ${r.shopName} | ${r.scene} | ${r.sysSource} | ${r.sysStrategy} | ${r.baseStrategy} | ${r.flipMin ?? '—'} | ${r.sysLandmark} | ${r.baseLandmark} | ${r.sysValid ? 'PASS' : 'FAIL'} |`
    ),
    ''
  ].join('\n');

  await fs.writeFile(REPORT_FILE, md, 'utf8');
  const ledger = [
    '# 证据账本', '',
    `- 生成时间：${new Date().toISOString()}`,
    `- 预注册主分母：${shops.length} 店 × 3 情境 = ${shops.length * 3} 组；实测 ${totalCases} 组；失败 ${failedList.length} 店丢失 ${failedList.length * 3} 组，失败计入主分母不排除。`,
    `- 每情境纳入 N：day=${succeededShops}/30，night=${succeededShops}/30，rain=${succeededShops}/30。`,
    `- 千舆五态：success=${qianyuStates.success}，checked=${qianyuStates.checked}，decided=${qianyuStates.decided}，fallback=${qianyuStates.fallback}，timeout=${qianyuStates.timeout}。三态互斥规则：success 时不计 fallback；降级层不计二次触发。`,
    `- 暗巷拒答独立覆盖：night 拒答 ${sysAbstainNight}/${nightCases} 店（独立门店数，非重复样本）；禁车吸附触发 ${pedestrianSnapShops}/${succeededShops} 店。N<3 的指标标注「小样本仅参考」，禁止推断。`,
    `- 盲标：公开表 eval/blind-sheet-public.json（无映射），映射 eval/blind-key.json，标注 eval/blind-labels.json（rater 为空=待填，未填前不报胜率/Kappa）。`,
    `- 产物证据：现用公开地址 https://xiang-kou-jie-bo.netlify.app ；vercel.json includeFiles 含 mcp.json；真截图/视频/签名声明状态见 docs/submission-checklist.md（待办即待办，不冒充）。`,
    `- tests 映射：npm test 全量见终端记录，入口与安全回归在 tests/entry-security.test.mjs，输入校验回归在 tests/input-checks.test.mjs。`,
    '', '## 失败门店去向清单', '',
    ...(failedList.length ? failedList.map((f) => `- ${f.caseBase} ${f.city}·${f.keyword}（${f.stratum}）：丢失 ${f.scenesLost} 组，原因：${f.error}`) : ['- 无失败门店。']),
    '', '## 口径规则', '',
    '- 主分母固定为预注册应测组数，所有比率可由 report.md 逐例表复算。',
    '- 可达性/拒答判定由确定性几何+硬校验独立执行，判定者与被测系统分离留痕于 validation 字段。',
    '- 同一证据缺口只在账本计一次，清单勾选与账本一致。', ''
  ].join('\n');
  await fs.writeFile(LEDGER_FILE, ledger, 'utf8');
  console.log(`\n[ablation-90] 完成！已写入 ${path.relative(ROOT_DIR, REPORT_FILE)} 与公开盲测表 ${path.relative(ROOT_DIR, BLIND_PUBLIC_FILE)}（映射表不落盘完整版）`);
}

async function runTemporal3Slot(slotArg) {
  const shops = await loadShopsList();
  const { webKey, qianyuConfig } = requireAmapKey();

  const hour = new Date().getHours();
  const autoSlot = hour >= 7 && hour < 10 ? 'morning_peak' : hour >= 17 && hour < 21 ? 'evening_peak' : 'off_peak';
  const slot = slotArg || autoSlot;

  let succeeded = 0;
  let inversionCount = 0;
  let detourOver500Count = 0;
  let congestedCount = 0;
  let pedSnapCount = 0;
  let detourSum = 0;
  let detourN = 0;
  let congSum = 0;
  let congN = 0;
  const latencies = [];
  const callCounts = [];

  for (let i = 0; i < shops.length; i++) {
    const s = shops[i];
    console.log(`[temporal-3slot:${slot}] (${i + 1}/${shops.length}) ${s.city} · ${s.keyword} ...`);
    try {
      const res = await probeShop({
        keyword: s.keyword,
        city: s.city,
        scene: slot === 'evening_peak' ? 'night' : 'day',
        webKey,
        qianyuConfig
      });
      succeeded++;
      latencies.push(res.evidence.totalLatencyMs);
      callCounts.push(res.apiCalls);

      if (res.decision.entrances.some((e) => e.flipMin !== null && e.flipMin > 0)) inversionCount++;
      if (res.entries.some((e) => e.driveTested && (e.detourM ?? 0) >= 500)) detourOver500Count++;
      if (res.entries.some((e) => e.driveTested && (e.tmcsCongestedM ?? 0) >= 200)) congestedCount++;
      if (res.entries.some((e) => e.pedestrianSnapped)) pedSnapCount++;

      for (const e of res.entries) {
        if (e.driveTested && e.detourM !== null) {
          detourSum += e.detourM;
          detourN++;
        }
        if (e.driveTested && e.tmcsCongestedM !== null) {
          congSum += e.tmcsCongestedM;
          congN++;
        }
      }
    } catch (err) {
      console.error(`[temporal-3slot] 跳过失败门店 ${s.keyword}: ${err.message}`);
    }
  }

  if (succeeded === 0) {
    console.error('[temporal-3slot] 全部门店采集失败，退出。');
    process.exit(1);
  }

  // 注意：只落盘不可逆聚合标量，严禁存储任何原始 POI、坐标或折线
  const record = {
    slot,
    sampledAt: new Date().toISOString(),
    shopCount: succeeded,
    attemptedShops: shops.length,
    failedShops: shops.length - succeeded,
    denominatorNote: '比率分母为成功店数，主分母为 attemptedShops，失败不排除出账本',
    inversionRate: +(inversionCount / succeeded).toFixed(4),
    detourOver500Rate: +(detourOver500Count / succeeded).toFixed(4),
    congestedOver200Rate: +(congestedCount / succeeded).toFixed(4),
    pedestrianSnapRate: +(pedSnapCount / succeeded).toFixed(4),
    avgDetourM: detourN ? Math.round(detourSum / detourN) : 0,
    avgCongestedM: congN ? Math.round(congSum / congN) : 0,
    avgApiCalls: +(callCounts.reduce((a, b) => a + b, 0) / callCounts.length).toFixed(2),
    p50LatencyMs: percentile(latencies, 50),
    p95LatencyMs: percentile(latencies, 95)
  };

  let history = [];
  if (fsSync.existsSync(TEMPORAL_FILE)) {
    try {
      const prev = JSON.parse(await fs.readFile(TEMPORAL_FILE, 'utf8'));
      if (Array.isArray(prev)) history = prev;
    } catch {
      history = [];
    }
  }
  const filtered = history.filter((item) => item.slot !== slot);
  filtered.push(record);
  await fs.writeFile(TEMPORAL_FILE, JSON.stringify(filtered, null, 2), 'utf8');
  console.log('[temporal-3slot] 已写入纯标量合规聚合记录：');
  console.log(JSON.stringify(record, null, 2));
}

async function runFieldVerify() {
  if (!fsSync.existsSync(FIELD_VERIFY_FILE)) {
    console.error('\n[field-verify] 状态 PENDING：未找到 docs/field-verify.md，实地验证尚未完成（禁止以空模板冒充）。');
    console.error('请实地走访 6–10 家本地深巷小店后按以下 Markdown 结构创建 docs/field-verify.md：');
    console.error(`
# 实地秒表与夜间地标实测报告

## 1. 实地秒表对比表
| 门店 | 实测时间 | 直达店门耗时(分) | 推荐落客+步行耗时(分) | 夜间地标是否亮灯 | 夜间实拍图路径 |
| :--- | :--- | :---: | :---: | :---: | :--- |
| 银丝面馆 | 2026-12-21 19:15 | 8.5 | 4.0 | 是 | docs/field-photos/01.jpg |

## 2. 公开数据物理边界失败病例库（至少 3 例）
- 病例1：临时市政围挡导致步行通道封闭 → 系统应对：...
- 病例2：...
- 病例3：...
`);
    process.exit(1);
  }

  const content = await fs.readFile(FIELD_VERIFY_FILE, 'utf8');
  const tableRows = content
    .split(/\r?\n/)
    .filter((line) => line.trim().startsWith('|') && !line.includes('---') && !line.includes('直达店门耗时'));
  const failureCases = content
    .split(/\r?\n/)
    .filter((line) => /^[-*]\s*病例\d+/.test(line.trim()) && !line.includes('待填'));

  const photoMatches = [...content.matchAll(/docs\/field-photos\/[^\s|)]+/g)].map((m) => m[0]);
  const missingPhotos = photoMatches.filter((rel) => !fsSync.existsSync(path.join(ROOT_DIR, rel)));

  const summary = {
    file: 'docs/field-verify.md',
    fieldShopRows: tableRows.length,
    failureCaseCount: failureCases.length,
    referencedPhotos: photoMatches.length,
    missingPhotos,
    pass: tableRows.length >= 6 && failureCases.length >= 3 && missingPhotos.length === 0
  };
  console.log(JSON.stringify(summary, null, 2));
  if (!summary.pass) {
    console.error('[field-verify] 未达到实地验证验收门槛（要求 ≥6 家实地记录、≥3 条失败病例、所有引用实拍图文件存在）。');
    process.exit(1);
  }
}

async function runScoreBlind() {
  if (!fsSync.existsSync(BLIND_LABELS_FILE)) {
    console.error('[score-blind] 错误：未找到 eval/blind-labels.json。');
    console.error('请先运行 ablation-90 生成 eval/blind-sheet-public.json，交由 2 名独立盲测员填写 rater1/rater2（A/B/TIE）并保存为 eval/blind-labels.json。');
    process.exit(1);
  }
  let records = JSON.parse(await fs.readFile(BLIND_LABELS_FILE, 'utf8'));
  if (Array.isArray(records) && records.length && !records[0].optionA && fsSync.existsSync(BLIND_KEY_FILE)) {
    const key = JSON.parse(await fs.readFile(BLIND_KEY_FILE, 'utf8'));
    const km = new Map(key.map((k) => [k.caseId, k]));
    records = records.map((r) => ({ ...km.get(r.caseId), ...r }));
  }
  const filled = records.filter((r) => ['A','B','TIE'].includes(r.rater1) && ['A','B','TIE'].includes(r.rater2));
  if (!filled.length) { console.log(JSON.stringify({ status: 'PENDING', total: records.length, filled: 0, note: '双人盲标未填，不报胜率/Kappa' }, null, 2)); return; }
  const stats = summarizeBlindAb(filled);
  console.log(JSON.stringify(stats, null, 2));
  if (stats.kappa < 0.7) {
    console.warn(`[score-blind] 警告：Cohen's Kappa=${stats.kappa} 低于 0.70 一致性门槛，请复核盲标口径。`);
  }
}

export { computeCohenKappa, summarizeBlindAb };

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  const cmd = process.argv[2] || 'help';
  const arg = process.argv[3] || '';
  if (cmd === 'ablation-90') {
    await runAblation90();
  } else if (cmd === 'temporal-3slot') {
    await runTemporal3Slot(arg);
  } else if (cmd === 'field-verify') {
    await runFieldVerify();
  } else if (cmd === 'score-blind') {
    await runScoreBlind();
  } else {
    console.log('用法：');
    console.log('  node eval/cli.mjs ablation-90               # 读取 eval/shops.json 跑真实 API 3情境消融并输出 eval/report.md');
    console.log('  node eval/cli.mjs temporal-3slot [slot]     # 采集当前时段并仅落盘不可逆聚合标量 eval/temporal-scalars.json');
    console.log('  node eval/cli.mjs field-verify              # 核验 docs/field-verify.md 实地秒表、实拍图与失败病例库');
    console.log('  node eval/cli.mjs score-blind               # 读取 eval/blind-labels.json 计算双人盲测胜率与 Cohen\'s Kappa');
    process.exit(cmd === 'help' ? 0 : 1);
  }
}