import { enrichWithQianyuRest, createQianyuRestClient } from './qianyu-rest.mjs';
const DEFAULT_TIMEOUT_MS = 4500;
const ALLOWED_STRATEGIES = new Set([
  'taxi_dropoff',
  'walk_entrance',
  'taxi_to_door',
  'ABSTAIN_GEOMETRY_ANCHOR'
]);
const ALLOWED_CONFIDENCE = new Set(['HIGH', 'MEDIUM', 'LOW_ABSTAIN']);

function resolveConfig(config = {}) {
  const apiKey = (config.apiKey ?? process.env.QIANYU_API_KEY ?? '').trim();
  const apiUrl = (config.apiUrl ?? process.env.QIANYU_API_URL ?? '').trim();
  const model = (config.model ?? process.env.QIANYU_MODEL ?? 'qianyu-spatial').trim();
  const _t = Number(config.timeoutMs); const timeoutMs = Number.isFinite(_t) && _t > 0 ? Math.min(_t, 30000) : DEFAULT_TIMEOUT_MS;
  return { apiKey, apiUrl, model, timeoutMs };
}

function buildCompactSpatialPayload(shop, entries, scene) {
  return {
    scene,
    shop: {
      id: shop?.id || '',
      name: shop?.name || '',
      city: shop?.city || '',
      address: shop?.address || '',
      location: shop?.location || ''
    },
    entries: (entries || []).map((e) => ({
      id: e.id,
      name: e.name,
      category: e.category || '',
      azimuth: e.azimuth,
      directionLabel: e.directionLabel || '',
      walkMin: e.walkMin,
      walkM: e.walkM,
      driveTested: Boolean(e.driveTested),
      driveMin: e.driveMin,
      driveM: e.driveM,
      detourM: e.detourM,
      tmcsCongestedM: e.tmcsCongestedM,
      tmcsSevereM: e.tmcsSevereM ?? null,
      tmcsSlowM: e.tmcsSlowM ?? null,
      tmcsUnknownM: e.tmcsUnknownM,
      pedestrianSnapped: Boolean(e.pedestrianSnapped),
      snapDistM: e.snapDistM ?? null,
      snapWalkMin: e.snapWalkMin ?? null,
      corners: (e.corners || []).slice(0, 2).map((c, idx) => ({
        cornerIndex: idx,
        turn: c.turn,
        turnAngle: c.turnAngle,
        distToShopM: c.distToShopM,
        roadBefore: c.roadBefore || '',
        roadAfter: c.roadAfter || ''
      })),
      landmarks: (e.landmarks || []).slice(0, 12).map((lm) => ({
        id: lm.id,
        name: lm.name,
        type: lm.type || '',
        typecode: lm.typecode || '',
        distToCornerM: lm.distToCornerM,
        side: lm.side,
        cornerIndex: lm.cornerIndex,
        turn: lm.turn
      }))
    }))
  };
}

const RESPONSE_JSON_SCHEMA = {
  name: 'qianyu_alley_arrival_decision',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['bestEntryId', 'strategy', 'confidence', 'landmarkByEntry', 'rationale'],
    properties: {
      bestEntryId: { type: 'string' },
      strategy: {
        type: 'string',
        enum: ['taxi_dropoff', 'walk_entrance', 'taxi_to_door', 'ABSTAIN_GEOMETRY_ANCHOR']
      },
      confidence: {
        type: 'string',
        enum: ['HIGH', 'MEDIUM', 'LOW_ABSTAIN']
      },
      landmarkByEntry: {
        type: 'object',
        additionalProperties: {
          type: 'object',
          additionalProperties: false,
          required: ['landmarkId', 'landmarkName', 'side', 'cornerIndex', 'confidence', 'abstain', 'reason'],
          properties: {
            landmarkId: { type: ['string', 'null'] },
            landmarkName: { type: ['string', 'null'] },
            side: { type: ['string', 'null'] },
            cornerIndex: { type: ['integer', 'null'] },
            confidence: { type: 'string', enum: ['HIGH', 'MEDIUM', 'LOW_ABSTAIN'] },
            abstain: { type: 'boolean' },
            reason: { type: 'string' }
          }
        }
      },
      rationale: { type: 'string' }
    }
  }
};

function buildSystemPrompt() {
  return [
    '你是高德千舆空间智能到达裁决器，服务于深巷烟火小店行前30秒多模态接驳。',
    '严格规则：',
    '1. 只能从输入 entries 的真实字段与 landmarks 白名单中选择，禁止编造任何未出现的地标ID、路名或数值。',
    '2. 转向动词必须严格服从每个拐角已锁定的几何 turn（左转/右转/直行/折返），禁止左右反转。',
    '3. 当 scene 为 night（深夜夜宵）时，剔除银行、学校、政府机构、写字楼楼上办公等熄灯不可见POI；若某入口拐角无夜间亮灯显眼商铺（如24小时便利店、夜间餐饮、药房灯箱、酒店），必须将 abstain 设为 true、landmarkId 设为 null、confidence 设为 LOW_ABSTAIN。',
    '4. 综合权衡实时 tmcs 拥堵、掉头 detourM、步行街吸附 pedestrianSnapped、步行耗时 walkMin 以及 day/night/rain 情境：雨天提高无遮蔽步行惩罚，深夜优先亮灯显眼地标。',
    '5. 仅输出符合 JSON Schema 的纯 JSON 对象，rationale 控制在 80 字以内。'
  ].join('\n');
}

function extractJsonObject(rawText) {
  if (typeof rawText !== 'string') return null;
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    const parsed = JSON.parse(candidate);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        const parsed = JSON.parse(candidate.slice(start, end + 1));
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function normalizeLandmarkByEntry(rawMap) {
  const normalized = {};
  if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) return normalized;
  for (const [entryId, item] of Object.entries(rawMap)) {
    if (!item || typeof item !== 'object') continue;
    normalized[entryId] = {
      landmarkId: typeof item.landmarkId === 'string' && item.landmarkId.trim() ? item.landmarkId.trim() : null,
      landmarkName: typeof item.landmarkName === 'string' && item.landmarkName.trim() ? item.landmarkName.trim() : null,
      side: typeof item.side === 'string' && item.side.trim() ? item.side.trim() : null,
      cornerIndex: Number.isInteger(item.cornerIndex) ? item.cornerIndex : null,
      confidence: ALLOWED_CONFIDENCE.has(item.confidence) ? item.confidence : 'MEDIUM',
      abstain: Boolean(item.abstain),
      reason: typeof item.reason === 'string' ? item.reason.slice(0, 120) : ''
    };
  }
  return normalized;
}

function makeFallbackResult({ status, latencyMs, model, rationale, error = null }) {
  return {
    source: 'deterministic_fallback',
    used: false,
    checked: false,
    decided: false,
    status,
    latencyMs,
    model,
    bestEntryId: null,
    strategy: null,
    landmarkByEntry: {},
    confidence: null,
    rationale,
    error
  };
}

export async function runQianyuDecision({ shop, entries, scene = 'day', config, prefetched = null, deadlineMs = 0 } = {}) {
  const t0 = Date.now();
  const cfg = resolveConfig(config);

  if (!cfg.apiUrl) {
    // 千舆官方 REST（aicloud.amap.com/rest/api/qianyu，key 头鉴权）：有 QIANYU_API_KEY 即真调用复核。
    // prefetched 是探店期间与高德采集并行发出的千舆请求，收结果即可，不再串行多等一轮。
    // deadlineMs 封顶收尾等待：超时如实降级 checked=false，不让千舆拖尾探店首屏。
    const enrichPromise = enrichWithQianyuRest(
      { shop, entries, textSearchPromise: prefetched?.textSearchPromise, directionPromise: prefetched?.directionPromise },
      prefetched?.client || createQianyuRestClient({ apiKey: cfg.apiKey })
    );
    const rest = deadlineMs > 0
      ? await Promise.race([
          enrichPromise,
          new Promise((r) => setTimeout(() => r({ source: 'qianyu_live', used: false, status: 'qianyu_rest_timeout', evidence: [], traceIds: [], crossCheck: null }), deadlineMs))
        ])
      : await enrichPromise;
    const r = makeFallbackResult({ status: rest.status, latencyMs: Date.now() - t0, model: 'qianyu-rest', rationale: rest.used ? '千舆 REST 已真实复核门店与步行方向，裁决仍经几何硬校验。' : (rest.status === 'qianyu_rest_timeout' ? '千舆复核超时未返回，本次由确定性空间规则与几何硬校验裁决，千舆未参与。' : (!cfg.apiKey ? '千舆未配置，本次由确定性空间规则与几何硬校验裁决。' : '千舆复核未成功，本次由确定性空间规则与几何硬校验裁决，千舆未参与。')) });
    r.source = rest.source; r.used = rest.used; r.checked = Boolean(rest.used); r.decided = false; r.evidence = rest.evidence; r.traceIds = rest.traceIds || []; r.crossCheck = rest.crossCheck || null; if (rest.crossCheck?.note) r.rationale = `千舆 REST 交叉核验：${rest.crossCheck.note}。裁决仍经几何硬校验，模型未参与裁决。`; return r;
  }

  if (!Array.isArray(entries) || entries.length === 0) {
    return makeFallbackResult({
      status: 'skipped_empty_entries',
      latencyMs: Date.now() - t0,
      model: cfg.model,
      rationale: '无有效候选入口，跳过千舆远程推理并由确定性兜底处理。'
    });
  }

  const spatialPayload = buildCompactSpatialPayload(shop, entries, scene);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);

  try {
    const reqBody = {
      model: cfg.model,
      temperature: 0.1,
      response_format: {
        type: 'json_schema',
        json_schema: RESPONSE_JSON_SCHEMA
      },
      messages: [
        { role: 'system', content: buildSystemPrompt() },
        { role: 'user', content: JSON.stringify(spatialPayload) }
      ]
    };

    const res = await fetch(cfg.apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`
      },
      body: JSON.stringify(reqBody),
      signal: controller.signal
    });
    clearTimeout(timer);

    if (!res.ok) {
      return makeFallbackResult({
        status: `qianyu_http_${res.status}`,
        latencyMs: Date.now() - t0,
        model: cfg.model,
        rationale: `千舆接口返回 HTTP ${res.status}，已自动降级为确定性空间规则引擎。`,
        error: `HTTP_${res.status}`
      });
    }

    const json = await res.json();
    let parsed = null;
    if (typeof json?.choices?.[0]?.message?.content === 'string') {
      parsed = extractJsonObject(json.choices[0].message.content);
    } else if (typeof json?.output?.text === 'string') {
      parsed = extractJsonObject(json.output.text);
    } else if (typeof json?.result === 'string') {
      parsed = extractJsonObject(json.result);
    } else if (json && typeof json.strategy === 'string' && typeof json.rationale === 'string') {
      parsed = json;
    }

    if (!parsed) {
      return makeFallbackResult({
        status: 'qianyu_invalid_json',
        latencyMs: Date.now() - t0,
        model: cfg.model,
        rationale: '千舆返回内容未满足结构化 JSON 契约，已自动降级为确定性规则引擎。',
        error: 'INVALID_JSON_SCHEMA'
      });
    }

    const strategy = ALLOWED_STRATEGIES.has(parsed.strategy) ? parsed.strategy : null;
    const confidence = ALLOWED_CONFIDENCE.has(parsed.confidence) ? parsed.confidence : 'MEDIUM';
    const bestEntryId = typeof parsed.bestEntryId === 'string' && parsed.bestEntryId.trim() ? parsed.bestEntryId.trim() : null;
    const landmarkByEntry = normalizeLandmarkByEntry(parsed.landmarkByEntry);
    const rationale = typeof parsed.rationale === 'string' ? parsed.rationale.trim().slice(0, 160) : '';

    return {
      source: 'qianyu_live',
      checked: true,
      decided: true,
      used: true,
      status: 'ok',
      latencyMs: Date.now() - t0,
      model: cfg.model,
      bestEntryId,
      strategy,
      landmarkByEntry,
      confidence,
      rationale,
      error: null
    };
  } catch (err) {
    clearTimeout(timer);
    const isTimeout = err?.name === 'AbortError';
    return makeFallbackResult({
      status: isTimeout ? 'qianyu_timeout' : 'qianyu_network_error',
      latencyMs: Date.now() - t0,
      model: cfg.model,
      rationale: isTimeout
        ? `千舆推理超过 ${cfg.timeoutMs}ms 硬超时，已自动降级为确定性空间规则引擎。`
        : '千舆远程调用网络异常，已自动降级为确定性空间规则引擎。',
      error: isTimeout ? 'TIMEOUT' : (err?.message || 'NETWORK_ERROR')
    });
  }
}