#!/usr/bin/env node
import readline from 'node:readline';
import fsSync from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ProbeError,
  createAmapClient,
  searchShopPoi,
  probeTransitEntries,
  probeTaxiDropoffLive,
  fetchCornerLandmarks,
  probeShop
} from '../server/probe.mjs';
import { runQianyuDecision } from '../server/qianyu.mjs';
import { VALID_SCENES, VALID_WORLDS, decide, validateDecision } from '../src/core.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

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

const SERVER_INFO = {
  name: 'xiang-kou-jie-bo',
  version: '2.1.0'
};
const PROTOCOL_VERSION = '2024-11-05';

const TOOLS = [
  {
    name: 'probe_transit_entries',
    description:
      '探测目标小店周边 600 米内独立方向（方位角间隔过滤、地铁 children=1 展开出入口）Top-3 交通与公共入口及真实步行路径耗时（约 5 次高德真实接口，裁剪冗长折线）。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['keyword'],
      properties: {
        keyword: {
          type: 'string',
          minLength: 1,
          maxLength: 60,
          description: '真实门店名称，例如“银丝面馆”或“菊英面馆”'
        },
        city: {
          type: 'string',
          minLength: 1,
          maxLength: 30,
          description: '所在城市名称，默认“常州”'
        }
      }
    }
  },
  {
    name: 'probe_taxi_dropoff_live',
    description:
      '基于真实高德驾车路径与实时 tmcs 拥堵段，探测门店相对两侧外围来车的末段掉头里程、拥堵/未知路况米数及纯步行街禁车吸附落客点（约 7 次高德真实接口）。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['keyword'],
      properties: {
        keyword: {
          type: 'string',
          minLength: 1,
          maxLength: 60,
          description: '真实门店名称'
        },
        city: {
          type: 'string',
          minLength: 1,
          maxLength: 30,
          description: '所在城市名称，默认“常州”'
        }
      }
    }
  },
  {
    name: 'resolve_corner_landmarks',
    description:
      '提取最优步行入口 Top-2 关键拐角 30 米真实临街地标，结合向量叉积左右转锁定与昼夜/雨天情境调用千舆（未配置时降级确定性规则）完成显眼地标甄选与暗巷主动拒答（约 6–7 次高德真实接口）。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['keyword'],
      properties: {
        keyword: {
          type: 'string',
          minLength: 1,
          maxLength: 60,
          description: '真实门店名称'
        },
        city: {
          type: 'string',
          minLength: 1,
          maxLength: 30,
          description: '所在城市名称，默认“常州”'
        },
        scene: {
          type: 'string',
          enum: ['day', 'cloudy', 'night', 'rain', 'snow'],
          description: '出行情境：day（晴天白天）、cloudy（阴天多云）、night（深夜夜宵）、rain（雨天赶时间）、snow（雪天慢行），默认 day'
        }
      }
    }
  },
  {
    name: 'plan_alley_arrival',
    description:
      '编排完整行前 30 秒多模态到达决策：整合 600m 多入口步行、2 向驾车实时 tmcs 落客、Top-2 拐角 30m 昼夜地标、千舆情境裁决、几何/数值硬校验与高德 /navigation 双对比 URI（单店至多 13 次高德真实接口）。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['keyword'],
      properties: {
        keyword: {
          type: 'string',
          minLength: 1,
          maxLength: 60,
          description: '真实门店名称'
        },
        city: {
          type: 'string',
          minLength: 1,
          maxLength: 30,
          description: '所在城市名称，默认“常州”'
        },
        scene: {
          type: 'string',
          enum: ['day', 'cloudy', 'night', 'rain', 'snow'],
          description: '出行情境：day（晴天白天）、cloudy（阴天多云）、night（深夜夜宵）、rain（雨天赶时间）、snow（雪天慢行），默认 day'
        },
        world: {
          type: 'string',
          enum: VALID_WORLDS,
          description: '场景与选路偏好。aurora 极光松林看确定性，spaceship 圣诞飞船优先省时，landscape 千里江山图优先少走少拐，tower 复联大厦优先少堵少绕。只在最优耗时加 2 分钟内重排，默认 spaceship'
        },
        spatial: {
          type: 'boolean',
          description: '是否调用千舆等时圈+客群画像空间算子（750 积分/次，双任务完成才 6 小时缓存），默认 false，显式传 true 才扣积分'
        },
        walkLimitM: {
          type: 'number',
          minimum: 100,
          maximum: 1200,
          description: '下车后最大步行距离上限（米），默认 350，用于千舆等时圈折线叠算与步距前沿筛选'
        },
        travelerProfile: {
          type: 'string',
          enum: ['standard', 'elderly', 'luggage'],
          description: '真实出行画像：standard（普通步行）、elderly（携老带幼）、luggage（大件行李），默认 standard'
        }
      }
    }
  }
];

const TOOL_MAP = new Map(TOOLS.map((t) => [t.name, t]));

function getRuntimeEnv() {
  return {
    webKey: (process.env.AMAP_WEB_KEY || '').trim(),
    qianyuConfig: {
      apiKey: (process.env.QIANYU_API_KEY || '').trim(),
      apiUrl: (process.env.QIANYU_API_URL || '').trim(),
      model: (process.env.QIANYU_MODEL || 'qianyu-spatial').trim()
    }
  };
}

function validateToolArgs(toolDef, rawArgs) {
  if (rawArgs === undefined || rawArgs === null) {
    throw new ProbeError('INVALID_PARAMS', '缺少工具调用参数对象', 400);
  }
  if (typeof rawArgs !== 'object' || Array.isArray(rawArgs)) {
    throw new ProbeError('INVALID_PARAMS', 'arguments 必须为 JSON 对象', 400);
  }

  const schema = toolDef.inputSchema;
  const allowedKeys = new Set(Object.keys(schema.properties || {}));
  for (const key of Object.keys(rawArgs)) {
    if (!allowedKeys.has(key)) {
      throw new ProbeError('UNKNOWN_ARGUMENT', `不允许的未知参数：${key}`, 400);
    }
  }

  for (const reqKey of schema.required || []) {
    const val = rawArgs[reqKey];
    if (typeof val !== 'string' || !val.trim()) {
      throw new ProbeError('MISSING_REQUIRED_PARAM', `缺少必填字符串参数：${reqKey}`, 400);
    }
  }

  const keyword = rawArgs.keyword.trim();
  if (keyword.length > 60) {
    throw new ProbeError('INVALID_KEYWORD', 'keyword 长度不得超过 60 字', 400);
  }

  let city = '常州';
  if (rawArgs.city !== undefined) {
    if (typeof rawArgs.city !== 'string' || !rawArgs.city.trim() || rawArgs.city.trim().length > 30) {
      throw new ProbeError('INVALID_CITY', 'city 必须为 1–30 字的非空字符串', 400);
    }
    city = rawArgs.city.trim();
  }

  let scene = 'day';
  if (rawArgs.scene !== undefined) {
    if (typeof rawArgs.scene !== 'string' || !VALID_SCENES.includes(rawArgs.scene)) {
      throw new ProbeError('INVALID_SCENE', `scene 必须为枚举值之一：${VALID_SCENES.join(' | ')}`, 400);
    }
    scene = rawArgs.scene;
  }

  let world = 'spaceship';
  if (rawArgs.world !== undefined) {
    if (typeof rawArgs.world !== 'string' || !VALID_WORLDS.includes(rawArgs.world)) {
      throw new ProbeError('INVALID_WORLD', `world 必须为枚举值之一：${VALID_WORLDS.join(' | ')}`, 400);
    }
    world = rawArgs.world;
  }
  const spatial = rawArgs.spatial === true; // 默认 false：MCP 调用不默认烧 750 千舆积分
  let walkLimitM = 350;
  if (rawArgs.walkLimitM !== undefined) {
    if (typeof rawArgs.walkLimitM !== 'number' || !Number.isFinite(rawArgs.walkLimitM) || rawArgs.walkLimitM < 100 || rawArgs.walkLimitM > 1200) {
      throw new ProbeError('INVALID_WALK_LIMIT', 'walkLimitM 必须为 100–1200 的有效数字', 400);
    }
    walkLimitM = Math.round(rawArgs.walkLimitM);
  }
  let travelerProfile = 'standard';
  if (rawArgs.travelerProfile !== undefined) {
    if (!['standard', 'elderly', 'luggage'].includes(rawArgs.travelerProfile)) {
      throw new ProbeError('INVALID_PROFILE', 'travelerProfile 必须为 standard | elderly | luggage', 400);
    }
    travelerProfile = rawArgs.travelerProfile;
  }
  return { keyword, city, scene, world, spatial, walkLimitM, travelerProfile };
}

function compactShop(shop) {
  return {
    id: shop.id,
    name: shop.name,
    city: shop.city,
    adname: shop.adname || '',
    address: shop.address || '',
    location: shop.location
  };
}

function compactCorner(c) {
  return {
    stepIndex: c.stepIndex,
    location: c.location,
    turn: c.turn,
    turnAngle: c.turnAngle,
    distToShopM: c.distToShopM,
    roadBefore: c.roadBefore || '',
    roadAfter: c.roadAfter || ''
  };
}

function compactLandmark(lm) {
  if (!lm) return null;
  return {
    id: lm.id,
    name: lm.name,
    typecode: lm.typecode || '',
    side: lm.side,
    turn: lm.turn,
    distToCornerM: lm.distToCornerM,
    cornerIndex: lm.cornerIndex,
    location: lm.location
  };
}

// Do not send a simplified shape to a consumer that might reclassify it.
function trimSpatialForMcp(spatial) {
  const iso=spatial?.isochrone, summary=iso?.summary;
  if (!summary || (!summary.regions && (summary.polygon?.length??0)<=200)) return spatial || null;
  const {regions,polygon,...stats}=summary;
  return {...spatial,isochrone:{...iso,summary:{...stats,polygonTrimmedFrom:stats.pointCount,
    parts:regions?.length??1,geometryOmitted:true}}};
}

async function executeTool(name, rawArgs) {
  const toolDef = TOOL_MAP.get(name);
  if (!toolDef) {
    throw new ProbeError('UNKNOWN_TOOL', `未知工具：${name}。可用工具：${[...TOOL_MAP.keys()].join(', ')}`, 400);
  }

  const args = validateToolArgs(toolDef, rawArgs);
  const { webKey, qianyuConfig } = getRuntimeEnv();
  if (!webKey) {
    throw new ProbeError(
      'AMAP_WEB_KEY_MISSING',
      '未配置 AMAP_WEB_KEY 环境变量，MCP 工具拒绝返回假演示数据，请先配置真实高德 Web 服务 Key',
      503
    );
  }

  if (name === 'probe_transit_entries') {
    const t0 = Date.now();
    const client = createAmapClient(webKey);
    const shop = await searchShopPoi(client, args.keyword, args.city);
    const { entries } = await probeTransitEntries(client, shop);
    return {
      tool: name,
      dataSource: 'amap_live',
      shop: compactShop(shop),
      entries: entries.map((e) => ({
        id: e.id,
        name: e.name,
        category: e.category,
        location: e.location,
        azimuth: e.azimuth,
        directionLabel: e.directionLabel,
        directDistM: e.directDistM,
        walkMin: e.walkMin,
        walkM: e.walkM,
        walkFailed: Boolean(e.walkFailed),
        corners: (e.corners || []).slice(0, 2).map(compactCorner)
      })),
      apiCalls: client.getCallCount(),
      latencyMs: Date.now() - t0,
      apiLog: client.getLog()
    };
  }

  if (name === 'probe_taxi_dropoff_live') {
    const t0 = Date.now();
    const client = createAmapClient(webKey);
    const shop = await searchShopPoi(client, args.keyword, args.city);
    const { entries } = await probeTransitEntries(client, shop);
    await probeTaxiDropoffLive(client, shop, entries);
    return {
      tool: name,
      dataSource: 'amap_live',
      shop: compactShop(shop),
      dropoffAnalysis: entries.map((e) => ({
        id: e.id,
        name: e.name,
        directionLabel: e.directionLabel,
        location: e.location,
        walkMin: e.walkMin,
        walkM: e.walkM,
        driveTested: Boolean(e.driveTested),
        driveMin: e.driveMin,
        driveM: e.driveM,
        detourM: e.detourM,
        tmcsCongestedM: e.tmcsCongestedM,
        tmcsSevereM: e.tmcsSevereM,
        tmcsSlowM: e.tmcsSlowM,
        tmcsUnknownM: e.tmcsUnknownM,
        pedestrianSnapped: Boolean(e.pedestrianSnapped),
        snapDistM: e.snapDistM,
        snapWalkMin: e.snapWalkMin,
        dropoffLocation: e.dropoffLocation
      })),
      apiCalls: client.getCallCount(),
      latencyMs: Date.now() - t0,
      apiLog: client.getLog()
    };
  }

  if (name === 'resolve_corner_landmarks') {
    const t0 = Date.now();
    const client = createAmapClient(webKey);
    const shop = await searchShopPoi(client, args.keyword, args.city);
    const { entries } = await probeTransitEntries(client, shop);
    const { primaryEntryId, cornerCount } = await fetchCornerLandmarks(client, entries);
    const qianyu = await runQianyuDecision({
      shop,
      entries,
      scene: args.scene,
      config: qianyuConfig
    });
    const decision = decide(entries, args.scene, qianyu);
    const validation = validateDecision(decision, entries);
    const primary = entries.find((e) => e.id === (primaryEntryId || decision.bestEntryId)) || entries[0];

    return {
      tool: name,
      dataSource: 'amap_live',
      scene: args.scene,
      shop: compactShop(shop),
      primaryEntry: primary
        ? {
            id: primary.id,
            name: primary.name,
            location: primary.location,
            walkMin: primary.walkMin,
            walkM: primary.walkM,
            cornerCount,
            corners: (primary.corners || []).slice(0, 2).map(compactCorner),
            candidateLandmarkCount: (primary.landmarks || []).length
          }
        : null,
      selectedLandmark: compactLandmark(decision.selectedLandmark),
      lockedTurn: decision.lockedTurn,
      abstain: decision.strategy === 'ABSTAIN_GEOMETRY_ANCHOR',
      confidence: decision.confidence,
      decisionSource: decision.decisionSource,
      qianyuUsed: qianyu.used,
      qianyuStatus: qianyu.status,
      rationale: decision.rationale,
      guardNotes: decision.guardNotes,
      validation,
      apiCalls: client.getCallCount(),
      latencyMs: Date.now() - t0,
      apiLog: client.getLog()
    };
  }

  // plan_alley_arrival
  const full = await probeShop({
    keyword: args.keyword,
    city: args.city,
    scene: args.scene,
    world: args.world,
    spatial: args.spatial === true,
    walkLimitM: args.walkLimitM,
    travelerProfile: args.travelerProfile,
    webKey,
    qianyuConfig
  });

  return {
    tool: name,
    dataSource: 'amap_live',
    shop: compactShop(full.shop),
    scene: full.decision.scene,
    sceneLabel: full.decision.sceneLabel,
    strategy: full.decision.strategy,
    confidence: full.decision.confidence,
    card: full.decision.card,
    flipMin: full.decision.flipMin,
    flipSummary: full.decision.flipSummary,
    lockedTurn: full.decision.lockedTurn,
    selectedLandmark: compactLandmark(full.decision.selectedLandmark),
    decisionSource: full.decision.decisionSource,
    qianyuUsed: full.decision.qianyuUsed,
    qianyuStatus: full.decision.qianyuStatus,
    rationale: full.decision.rationale,
    guardNotes: full.decision.guardNotes,
    validation: full.decision.validation,
    uris: full.decision.uris,
    world: full.decision.world,
    worldLabel: full.decision.worldLabel,
    lens: full.decision.lens,
    lensObjective: full.decision.lensObjective,
    lensRationale: full.decision.lensRationale,
    counterfactuals: full.decision.counterfactuals,
    spatial: trimSpatialForMcp(full.decision.spatial),
    walkingBudget: full.decision.walkingBudget,
    evidenceChain: full.decision.evidenceChain,
    entries: full.decision.entrances.map((e) => ({
      turns: e.turns,
      walkBurdenMin: e.walkBurdenMin,
      trafficBurdenMin: e.trafficBurdenMin,
      id: e.id,
      name: e.name,
      directionLabel: e.directionLabel,
      location: e.location,
      walkMin: e.walkMin,
      walkM: e.walkM,
      driveTested: e.driveTested,
      directDoorMin: e.directDoorMin,
      detourM: e.detourM,
      tmcsCongestedM: e.tmcsCongestedM,
      tmcsUnknownM: e.tmcsUnknownM,
      pedestrianSnapped: e.pedestrianSnapped,
      flipMin: e.flipMin,
      abstain: e.abstain,
      selectedLandmark: compactLandmark(e.selectedLandmark)
    })),
    apiCalls: full.apiCalls,
    evidence: {
      amapLatencyMs: full.evidence.amapLatencyMs,
      qianyuLatencyMs: full.evidence.qianyuLatencyMs,
      totalLatencyMs: full.evidence.totalLatencyMs,
      apiLog: full.evidence.apiLog
    }
  };
}

function sendMessage(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function sendResult(id, result) {
  sendMessage({ jsonrpc: '2.0', id, result });
}

function sendError(id, code, message, data) {
  const error = { code, message };
  if (data !== undefined) error.data = data;
  sendMessage({ jsonrpc: '2.0', id, error });
}

async function handleRequest(msg) {
  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    if (msg && msg.id !== undefined) {
      sendError(msg.id, -32600, 'Invalid JSON-RPC 2.0 request');
    }
    return;
  }

  const { id, method, params } = msg;

  // Notifications without id must not emit responses
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
    return;
  }

  if (method === 'initialize') {
    sendResult(id, {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {
        tools: { listChanged: false }
      },
      serverInfo: SERVER_INFO
    });
    return;
  }

  if (method === 'ping') {
    sendResult(id, {});
    return;
  }

  if (method === 'tools/list') {
    sendResult(id, { tools: TOOLS });
    return;
  }

  if (method === 'tools/call') {
    const toolName = params?.name;
    const toolArgs = params?.arguments;
    if (typeof toolName !== 'string' || !toolName.trim()) {
      sendResult(id, {
        isError: true,
        content: [
          {
            type: 'text',
            text: JSON.stringify({ error: { code: 'MISSING_TOOL_NAME', message: 'tools/call 缺少 params.name' } }, null, 2)
          }
        ]
      });
      return;
    }

    try {
      const payload = await executeTool(toolName, toolArgs);
      sendResult(id, {
        isError: false,
        content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }]
      });
    } catch (err) {
      const code = err instanceof ProbeError ? err.code : 'TOOL_EXECUTION_ERROR';
      const message = err?.message || '工具执行失败';
      const detail = err instanceof ProbeError ? err.detail : null;
      sendResult(id, {
        isError: true,
        content: [
          {
            type: 'text',
            text: JSON.stringify({ error: { code, message, detail } }, null, 2)
          }
        ]
      });
    }
    return;
  }

  if (id !== undefined) {
    sendError(id, -32601, `Method not found: ${method}`);
  }
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity
});

rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    sendError(null, -32700, 'Parse error: invalid JSON');
    return;
  }
  handleRequest(parsed).catch((err) => {
    if (parsed && parsed.id !== undefined) {
      sendError(parsed.id, -32603, err?.message || 'Internal error');
    }
  });
});