import THREE from './three-runtime.js';
import { mergeGeometries } from './three-utils.js';
import { applyTextureAnisotropy, loadTexture } from './stage-textures.js';
import envelope from './assets/tower/envelope.js';
import skyline from './assets/tower/skyline.js';

const TAU = Math.PI * 2;
const { sin, cos, PI } = Math;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
const deck = V(6.3, 31.78, 4.1);
const cyan = '#2ee8ff', white = '#d8f4ff', gold = '#ffad38';

function textureOf(size, data) {
  const map = new THREE.DataTexture(data, size, size);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  applyTextureAnisotropy(map);
  map.needsUpdate = true;
  return map;
}

function loadTowerMap(file, fallback) {
  const map = loadTexture('./src/assets/tower/' + file, fallback);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  return applyTextureAnisotropy(map);
}

function loadTowerEnv() {
  const map = loadTexture('./src/assets/tower/tower-env.webp', '#1d3252');
  map.mapping = THREE.EquirectangularReflectionMapping;
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

const output = `
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
`;

function buildSky(group, random, portalEnergy, horizonLift, economy = false) {
  const sky = new THREE.ShaderMaterial({
    uniforms: {
      portalEnergy,
      horizonLift
    },
    side: THREE.BackSide, depthWrite: false,
    vertexShader: `
      varying vec3 direction;
      void main() {
        direction = position - cameraPosition;
        gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.);
      }
    `,
    fragmentShader: `
      uniform float portalEnergy;
      uniform float horizonLift;
      varying vec3 direction;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }

      float fbmClouds(vec2 p) {
        const mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
        float sum = 0.0;
        float amp = 0.50;
        for (int i = 0; i < ${economy ? 3 : 5}; i++) {
          sum += amp * vnoise(p);
          p = rot * p * 2.07 + vec2(13.7, -9.4);
          amp *= 0.50;
        }
        return sum;
      }

      void main() {
        vec3 dir = normalize(direction);
        float elev = dir.y;
        float h = max(0.0, elev);
        // 深蓝午夜都市天穹：深邃靛蓝夜空 + 城市蓝紫霓虹地平辉光 + 金青传送环映云，彻底消除粉灰暮色水洗
        float nightAz = smoothstep(-0.45, 0.72, -dir.x * 0.78 - dir.z * 0.62);
        float belowBlend = smoothstep(-0.14, 0.06, elev);
        vec3 zenith = vec3(0.004, 0.011, 0.042);
        vec3 midSky = mix(vec3(0.014, 0.036, 0.122), vec3(0.032, 0.044, 0.168), nightAz);
        vec3 neonHorizon = mix(vec3(0.036, 0.105, 0.268), vec3(0.112, 0.064, 0.258), nightAz * nightAz);
        vec3 cityFog = vec3(0.045, 0.090, 0.220);
        vec3 c = mix(midSky, zenith, smoothstep(0.07, 0.56, h));
        float horizonBand = exp(-pow(max(1e-4, h * 6.8), 1.32)) * (0.52 + 0.48 * nightAz);
        c = mix(c, neonHorizon, horizonBand * 0.72);
        // 远景都市霓虹微芒（冷青蓝与靛紫交织，无粉红/土橙洗屏）
        vec3 neonDir = normalize(vec3(-0.72, 0.08, -0.68));
        float neonGlow = pow(max(1e-4, dot(dir, neonDir)), 4.5);
        c += vec3(0.055, 0.145, 0.34) * neonGlow * exp(-h * 4.2);
        c = mix(cityFog, c, belowBlend);

        // 连续解析多倍频域扭曲云海：深靛夜云衬托金青传送环双色映照
        vec2 skyUv = dir.xz / (h + 0.18) * 1.45;
        vec2 warp = vec2(fbmClouds(skyUv * 0.65 + vec2(2.4, -1.7)), fbmClouds(skyUv * 0.65 + vec2(-3.1, 4.2)));
        float baseCloud = fbmClouds(skyUv + (warp - 0.5) * 1.15);
        float wisp = fbmClouds(skyUv * 2.6 - warp * 0.85);
        float density = smoothstep(0.46, 0.78, baseCloud * 0.72 + wisp * 0.28);
        float cloudMask = density * smoothstep(0.025, 0.14, h) * exp(-h * 1.65);
        float rimLit = smoothstep(0.32, 0.76, wisp) * (0.38 + 0.62 * nightAz);
        vec3 cloudShadow = vec3(0.016, 0.032, 0.095);
        vec3 cloudEdge = mix(vec3(0.085, 0.225, 0.46), vec3(0.22, 0.145, 0.44), nightAz);
        vec3 portalSkyTint = mix(vec3(0.04, 0.66, 0.98), vec3(1.00, 0.58, 0.12), smoothstep(-0.32, 0.42, dir.x));
        vec3 cloudLit = mix(cloudShadow, cloudEdge, rimLit * 0.78)
                      + portalSkyTint * (0.18 + portalEnergy * (0.52 + 0.58 * density));
        c = mix(c, cloudLit, cloudMask * 0.80);

        // 苍穹星海与地球弧线高空大气蓝光晕（拉远阶段在云海与天际间清晰浮现）
        float arcCurve = h - (0.23 - 0.16 * dir.x * dir.x);
        float earthRim = exp(-arcCurve * arcCurve * 520.0) * smoothstep(-0.95, 0.25, -dir.z);
        float upperArc = h - (0.35 - 0.14 * dir.x * dir.x);
        float upperRim = exp(-upperArc * upperArc * 420.0) * smoothstep(-0.95, 0.25, -dir.z);
        c += vec3(0.22, 0.74, 1.0) * earthRim * (0.14 + 1.18 * horizonLift);
        c += vec3(0.14, 0.48, 0.92) * upperRim * (0.05 + 0.54 * horizonLift);
        c += vec3(0.05, 0.24, 0.52) * exp(-abs(arcCurve) * 11.0) * horizonLift * 0.55;
        vec3 moonDir = normalize(vec3(-0.977, 0.179, -1.0));
        vec3 moonRight = normalize(cross(vec3(0.0, 1.0, 0.0), moonDir));
        vec3 moonUp = cross(moonDir, moonRight);
        vec3 md = dir - moonDir * dot(dir, moonDir);
        vec2 mUv = vec2(dot(md, moonRight), dot(md, moonUp)) / 0.033;
        float mR = length(mUv);
        // 弱化柔边月晕 + 真实球面明暗与月海肌理（360度环视绝无扁平白饼）
        float mDist = distance(dir, moonDir);
        c += vec3(0.11, 0.19, 0.36) * (0.14 * exp(-mDist * 8.5) + 0.34 * exp(-mDist * 30.0));
        if (mR < 1.04) {
          float mDisc = 1.0 - smoothstep(0.94, 1.02, mR);
          float mz = sqrt(max(0.0, 1.0 - min(1.0, mR * mR)));
          vec3 mNorm = normalize(vec3(mUv.x, mUv.y, mz));
          float mSun = dot(mNorm, normalize(vec3(-0.52, 0.38, 0.76)));
          float mShade = smoothstep(-0.18, 0.85, mSun);
          float mariaA = fbmClouds(mUv * 2.6 + vec2(1.4, -0.8));
          float mariaB = fbmClouds(mUv * 6.2 + vec2(-2.1, 3.3));
          float mariaMask = smoothstep(0.44, 0.74, mariaA * 0.72 + mariaB * 0.28);
          vec3 highland = vec3(0.92, 0.90, 0.84);
          vec3 mare = vec3(0.46, 0.49, 0.56);
          vec3 mAlbedo = mix(highland, mare, mariaMask * 0.68);
          float limb = pow(max(1e-4, mz), 0.36);
          vec3 moonCol = mAlbedo * mix(vec3(0.16, 0.21, 0.34), vec3(1.12, 1.10, 1.04), mShade) * (0.45 + 0.55 * limb);
          c = mix(c, moonCol, mDisc);
        }
        gl_FragColor = vec4(c, 1.0);
        ${output}
      }
    `
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(190, 32, 16), sky);
  // Draw the sky last in the opaque pass. Covered pixels then skip the
  // cloud texture lookups on GPUs with early depth testing.
  dome.renderOrder = 6; dome.frustumCulled = false;
  group.add(dome);
  const stars = [], colors = [];
  const starCount = economy ? 600 : 1250;
  for (let i = 0; i < starCount; i++) {
    const az = random() * TAU, y = .16 + random() * .84, r = Math.sqrt(1 - y * y);
    stars.push(r * sin(az) * 147, 40 + y * 147, r * cos(az) * 147);
    const intensity = .20 + random() ** 3.2 * .80;
    colors.push(intensity * .82, intensity * .92, intensity);
  }
  const skyPoints = new THREE.BufferGeometry();
  skyPoints.setAttribute('position', new THREE.Float32BufferAttribute(stars, 3));
  skyPoints.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  group.add(new THREE.Points(skyPoints, new THREE.PointsMaterial({
    vertexColors: true, size: 1.5, sizeAttenuation: false, fog: false,
    transparent: true, opacity: .92, depthWrite: false, blending: THREE.AdditiveBlending
  })));
}

function halos(positions, color, size) {
  const points = new THREE.BufferGeometry();
  points.setAttribute('position', new THREE.Float32BufferAttribute(positions.flat(), 3));
  return new THREE.Points(points, new THREE.ShaderMaterial({
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    uniforms: { tint: { value: new THREE.Color(color) }, extent: { value: size } },
    vertexShader: `
      uniform float extent;
      void main(){
        vec4 view = modelViewMatrix * vec4(position,1.);
        gl_Position = projectionMatrix * view;
        gl_PointSize = extent * clamp(63./-view.z,.49,1.48);
      }
    `,
    fragmentShader: `
      uniform vec3 tint;
      void main(){
        vec2 d = abs(gl_PointCoord-.5);
        float r = length(d);
        float hot = exp(-r*14.)*1.62 + exp(-r*7.)*.23;
        float tail = exp(-d.y*112.-d.x*6.);
        gl_FragColor = vec4(tint,(hot+.79*tail)*(1.-smoothstep(.3,.5,r)));
        ${output}
      }
    `
  }));
}

const SKYLINE_LABELS = ['退台尖塔', '彩色玻璃板楼', '斜顶楼', '曲面金属塔', '连廊双塔', '圆柱霓虹冠塔'];

const _faceCenter = (x, z, off = 0) => Math.atan2(-x, -z) + off;
const _faceCam = (x, z, off = 0) => Math.atan2(11.6 - x, 36 - z) + off;

// 六种 Blender 建模地标楼群布局：36 栋（全量每型 6 栋；手机 economy 档保留 tier 0 共 18 栋，每型 3 栋）。
// 严格避开中心半径 22 内与飞行航线走廊（z 16..61 且 |x-12|<21），外推前排避免拖动时楼顶切进底角，低于巡航飞行器净空底线。
const SKYLINE_PLAN = [
  // === tier 0（全端常驻 18 栋，每型 3 栋）===
  // 0 退台尖塔：左侧金字塔冠略外移与手机 390 主塔留出呼吸间距 + 右中核心 + 远左雾化尖塔
  { kind: 0, x: -37, z: -39, w:  9.6, h: 32.0, d:  9.6, yaw: 0.24, tier: 0 },
  { kind: 0, x:  36, z: -42, w: 10.4, h: 33.5, d: 10.4, yaw: -0.28, tier: 0 },
  { kind: 0, x: -64, z: -56, w: 11.6, h: 38.5, d: 11.6, yaw: 0.42, tier: 0 },

  // 3 曲面金属塔：主视角右核心 + 左翼后移离开前排角区 + 正后方 180° 环视地标
  { kind: 3, x:  11, z: -38, w: 10.2, h: 30.5, d: 10.2, yaw: _faceCam(11, -38, -0.14), tier: 0 },
  { kind: 3, x: -52, z:  -8, w:  9.8, h: 23.5, d:  9.8, yaw: _faceCam(-52, -8, 0.14), tier: 0 },
  { kind: 3, x:  14, z:  76, w: 12.2, h: 36.0, d: 12.2, yaw: _faceCenter(14, 76, 0.08), tier: 0 },

  // 1 彩色玻璃板楼：主视角左中完整无遮挡展面 + 东南拖动无遮挡展面 + 西南拖动
  { kind: 1, x: -50, z: -28, w: 12.2, h: 30.5, d: 12.2, yaw: _faceCam(-50, -28, -0.05), tier: 0 },
  { kind: 1, x:  50, z:  12, w: 12.6, h: 31.5, d: 12.6, yaw: _faceCenter(50, 12, 0.12), tier: 0 },
  { kind: 1, x: -30, z:  66, w: 12.8, h: 33.5, d: 12.8, yaw: _faceCenter(-30, 66, -0.12), tier: 0 },

  // 2 斜顶楼：全部后移离开前排角区，杜绝斜顶大平面切进底角抢画面
  { kind: 2, x:  47, z: -18, w:  9.4, h: 22.0, d:  9.4, yaw: _faceCam(47, -18, 0.85), tier: 0 },
  { kind: 2, x: -36, z:  48, w: 10.0, h: 26.0, d: 10.0, yaw: _faceCenter(-36, 48, -0.88), tier: 0 },
  { kind: 2, x:  14, z: -78, w: 11.8, h: 38.0, d: 11.8, yaw: _faceCam(14, -78, 0.85), tier: 0 },

  // 4 连廊双塔：主视角右中开阔廊道正对镜头 + 拖动右翼无遮挡双塔 + 西南拖动
  { kind: 4, x:  25, z: -60, w: 14.0, h: 35.5, d: 14.0, yaw: _faceCam(25, -60, 0.0), tier: 0 },
  { kind: 4, x:  -6, z:  74, w: 14.2, h: 35.5, d: 14.2, yaw: _faceCenter(-6, 74, 0.0), tier: 0 },
  { kind: 4, x: -46, z:  28, w: 13.4, h: 30.5, d: 13.4, yaw: _faceCenter(-46, 28, 0.06), tier: 0 },

  // 5 圆柱霓虹冠塔：右中后移避底角仍清晰可见 + 远右雾化 + 西南拖动
  { kind: 5, x:  28, z: -30, w:  8.4, h: 18.5, d:  8.4, yaw: 0.40, tier: 0 },
  { kind: 5, x:  56, z: -50, w: 11.4, h: 37.5, d: 11.4, yaw: 1.20, tier: 0 },
  { kind: 5, x: -56, z:  44, w: 11.2, h: 34.0, d: 11.2, yaw: 2.10, tier: 0 },

  // === tier 1（桌面完整档增补 18 栋，每型再加 3 栋至每型 6 栋）===
  // 0 退台尖塔增补
  { kind: 0, x:  38, z: -86, w: 12.2, h: 41.0, d: 12.2, yaw: 0.35, tier: 1 },
  { kind: 0, x: -48, z:  76, w: 12.0, h: 38.0, d: 12.0, yaw: 0.60, tier: 1 },
  { kind: 0, x:  76, z:  56, w: 12.4, h: 39.5, d: 12.4, yaw: -0.40, tier: 1 },

  // 1 彩色玻璃板楼增补
  { kind: 1, x:  48, z: -34, w: 11.8, h: 29.0, d: 11.8, yaw: _faceCam(48, -34, 0.06), tier: 1 },
  { kind: 1, x: -74, z: -76, w: 13.8, h: 40.5, d: 13.8, yaw: _faceCam(-74, -76, -0.14), tier: 1 },
  { kind: 1, x:  -2, z:  94, w: 13.6, h: 39.0, d: 13.6, yaw: _faceCenter(-2, 94, 0.10), tier: 1 },

  // 2 斜顶楼增补
  { kind: 2, x: -46, z: -56, w:  9.6, h: 24.5, d:  9.6, yaw: _faceCam(-46, -56, -0.90), tier: 1 },
  { kind: 2, x:  72, z:  16, w: 12.0, h: 35.5, d: 12.0, yaw: _faceCenter(72, 16, 0.90), tier: 1 },
  { kind: 2, x: -24, z:  86, w: 11.4, h: 34.5, d: 11.4, yaw: _faceCenter(-24, 86, -0.85), tier: 1 },

  // 3 曲面金属塔增补
  { kind: 3, x:  52, z: -76, w: 12.8, h: 40.0, d: 12.8, yaw: _faceCam(52, -76, -0.10), tier: 1 },
  { kind: 3, x: -70, z:  16, w: 12.0, h: 35.5, d: 12.0, yaw: _faceCenter(-70, 16, 0.15), tier: 1 },
  { kind: 3, x:  68, z:  -4, w: 11.8, h: 34.5, d: 11.8, yaw: _faceCenter(68, -4, -0.15), tier: 1 },

  // 4 连廊双塔增补
  { kind: 4, x: -70, z: -26, w: 14.0, h: 35.5, d: 14.0, yaw: _faceCam(-70, -26, 0.02), tier: 1 },
  { kind: 4, x:  60, z:  44, w: 14.2, h: 35.5, d: 14.2, yaw: _faceCenter(60, 44, -0.06), tier: 1 },
  { kind: 4, x: -86, z: -56, w: 14.8, h: 41.0, d: 14.8, yaw: _faceCenter(-86, -56, 0.06), tier: 1 },

  // 5 圆柱霓虹冠塔增补
  { kind: 5, x: -34, z: -22, w:  8.2, h: 16.0, d:  8.2, yaw: 0.70, tier: 1 },
  { kind: 5, x:  44, z:  64, w: 11.2, h: 34.0, d: 11.2, yaw: 1.90, tier: 1 },
  { kind: 5, x:  76, z: -64, w: 12.4, h: 39.5, d: 12.4, yaw: 2.60, tier: 1 }
];

// 将 Blender 导出的 skyline.js 按楼型 0..5 拆分，并对各连通部件计算折痕法线与角色标签
// (partRole: 0=幕墙主体, 1=竖鳍/边鳍/连廊/冠环/露台, 2=斜顶/金字塔冠/锥帽/塔针)，消除立方体角点平滑发黑伪影。
function buildSkylineKindGeometries() {
  const { position, uv, index, kind } = skyline;
  const vCount = kind.length;
  const parent = Int32Array.from({ length: vCount }, (_, i) => i);
  const find = (x) => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  const unite = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[a] = b; };
  for (let t = 0; t < index.length; t += 3) {
    unite(index[t], index[t + 1]);
    unite(index[t + 1], index[t + 2]);
  }
  const comps = new Map();
  for (let i = 0; i < vCount; i++) {
    const r = find(i);
    let c = comps.get(r);
    if (!c) {
      c = { kind: kind[i], minX: 9, maxX: -9, minY: 9, maxY: -9, minZ: 9, maxZ: -9 };
      comps.set(r, c);
    }
    const x = position[i * 3], y = position[i * 3 + 1], z = position[i * 3 + 2];
    if (x < c.minX) c.minX = x; if (x > c.maxX) c.maxX = x;
    if (y < c.minY) c.minY = y; if (y > c.maxY) c.maxY = y;
    if (z < c.minZ) c.minZ = z; if (z > c.maxZ) c.maxZ = z;
  }
  const classifyRole = (c) => {
    const k = c.kind;
    if (k === 0) return c.minY >= 0.82 ? 2 : 0;
    if (k === 1) return c.minX >= 0.45 ? 1 : c.minY >= 0.78 ? 2 : 0;
    if (k === 2) return (c.minY >= 0.74 && c.maxY <= 0.86) ? 1 : c.maxY >= 0.92 ? 2 : 0;
    if (k === 3) return c.minY >= 0.90 ? 2 : ((c.maxX - c.minX) < 0.22 && (c.maxZ - c.minZ) < 0.22) ? 1 : 0;
    if (k === 4) return c.minY >= 0.25 ? 1 : 0;
    if (k === 5) return (c.minY >= 0.78 && c.maxY <= 0.88) ? 1 : c.minY >= 0.84 ? 2 : 0;
    return 0;
  };
  for (const c of comps.values()) {
    c.role = classifyRole(c);
    c.halfSpan = Math.max((c.maxX - c.minX) * 0.5, (c.maxZ - c.minZ) * 0.5);
  }

  const triCount = index.length / 3;
  const faceNx = new Float32Array(triCount);
  const faceNy = new Float32Array(triCount);
  const faceNz = new Float32Array(triCount);
  const inc = Array.from({ length: vCount }, () => []);
  const kindTris = Array.from({ length: 6 }, () => []);

  for (let t = 0; t < triCount; t++) {
    const a = index[t * 3], b = index[t * 3 + 1], c = index[t * 3 + 2];
    const ax = position[a * 3], ay = position[a * 3 + 1], az = position[a * 3 + 2];
    const ux = position[b * 3] - ax, uy = position[b * 3 + 1] - ay, uz = position[b * 3 + 2] - az;
    const vx = position[c * 3] - ax, vy = position[c * 3 + 1] - ay, vz = position[c * 3 + 2] - az;
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    faceNx[t] = nx / len; faceNy[t] = ny / len; faceNz[t] = nz / len;
    inc[a].push(t); inc[b].push(t); inc[c].push(t);
    kindTris[kind[a]].push(t);
  }

  return kindTris.map((tris, k) => {
    const verts = tris.length * 3;
    const posArr = new Float32Array(verts * 3);
    const norArr = new Float32Array(verts * 3);
    const uvArr = new Float32Array(verts * 2);
    const kindArr = new Float32Array(verts);
    const compArr = new Float32Array(verts * 4);
    let outV = 0;
    for (let ti = 0; ti < tris.length; ti++) {
      const t = tris[ti];
      const fnx = faceNx[t], fny = faceNy[t], fnz = faceNz[t];
      for (let corner = 0; corner < 3; corner++) {
        const vi = index[t * 3 + corner];
        const comp = comps.get(find(vi));
        let snx = 0, sny = 0, snz = 0;
        const list = inc[vi];
        for (let m = 0; m < list.length; m++) {
          const t2 = list[m];
          const d = fnx * faceNx[t2] + fny * faceNy[t2] + fnz * faceNz[t2];
          if (d > 0.78) { snx += faceNx[t2]; sny += faceNy[t2]; snz += faceNz[t2]; }
        }
        const sl = Math.hypot(snx, sny, snz) || 1;
        let px = position[vi * 3];
        let py = position[vi * 3 + 1];
        const pz = position[vi * 3 + 2];
        // 消除 Blender 拼接体块共面 Z-fighting：斜顶微挑檐(+0.8% X)、曲面竖鳍顶微出挑(+0.004 Y)
        if (k === 2 && comp.role === 2) px *= 1.008;
        if (k === 3 && comp.role === 1 && py > 0.5) py += 0.004;
        posArr[outV * 3] = px;
        posArr[outV * 3 + 1] = py;
        posArr[outV * 3 + 2] = pz;
        norArr[outV * 3] = snx / sl;
        norArr[outV * 3 + 1] = sny / sl;
        norArr[outV * 3 + 2] = snz / sl;
        uvArr[outV * 2] = uv[vi * 2];
        uvArr[outV * 2 + 1] = uv[vi * 2 + 1];
        kindArr[outV] = k;
        compArr[outV * 4] = comp.role;
        compArr[outV * 4 + 1] = comp.minY;
        compArr[outV * 4 + 2] = comp.maxY;
        compArr[outV * 4 + 3] = comp.halfSpan;
        outV++;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(norArr, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
    geo.setAttribute('aKind', new THREE.BufferAttribute(kindArr, 1));
    geo.setAttribute('aComp', new THREE.BufferAttribute(compArr, 4));
    return geo;
  });
}

function buildSkylineLandmarks(group, random, portalEnergy, economy) {
  const activePlan = economy ? SKYLINE_PLAN.filter((p) => p.tier === 0) : SKYLINE_PLAN;
  const skylineEnv = loadTowerMap('skyline-env.webp', '#122442');
  skylineEnv.wrapS = THREE.RepeatWrapping;
  skylineEnv.wrapT = THREE.ClampToEdgeWrapping;
  skylineEnv.colorSpace = THREE.SRGBColorSpace;

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uSkylineEnv: { value: skylineEnv },
      uPortalEnergy: portalEnergy
    },
    vertexShader: /* glsl */ `
      attribute float aKind;
      attribute vec4 aComp;
      attribute vec4 aSpec;
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying vec3 vLocal;
      varying vec3 vLocalNorm;
      varying vec4 vComp;
      varying vec4 vSpec;
      varying float vKind;
      void main() {
        vLocal = position;
        vLocalNorm = normal;
        vComp = aComp;
        vSpec = aSpec;
        vKind = aKind;
        vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        vec3 invScale = 1.0 / max(aSpec.yzw, vec3(0.001));
        mat3 rotInst = mat3(
          instanceMatrix[0].xyz * invScale.x,
          instanceMatrix[1].xyz * invScale.y,
          instanceMatrix[2].xyz * invScale.z
        );
        vNormal = normalize(mat3(modelMatrix) * rotInst * (normal * invScale));
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uSkylineEnv;
      uniform float uPortalEnergy;
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying vec3 vLocal;
      varying vec3 vLocalNorm;
      varying vec4 vComp;
      varying vec4 vSpec;
      varying float vKind;

      float hash21(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.5);
        return fract(p.x * p.y);
      }

      void main() {
        vec3 n = normalize(vNormal);
        vec3 ln = normalize(vLocalNorm);
        vec3 viewDir = normalize(cameraPosition - vWorld);
        vec3 reflDir = reflect(-viewDir, n);
        float dist = length(vWorld - cameraPosition);
        float ndv = clamp(dot(n, viewDir), 0.0, 1.0);
        float fresnel = pow(max(1e-4, 1.0 - ndv), 3.0);

        float seed = vSpec.x;
        float scaleW = vSpec.y;
        float scaleH = vSpec.z;
        float scaleD = vSpec.w;
        float role = vComp.x;
        float cMinY = vComp.y;
        float cMaxY = vComp.z;
        float cHalf = vComp.w;
        float kId = floor(vKind + 0.5);
        float topMask = smoothstep(0.56, 0.86, abs(ln.y));
        float upSlope = smoothstep(0.32, 0.72, n.y);
        float sideShade = 0.64 + 0.28 * n.z - 0.14 * n.x + 0.14 * max(0.0, n.y);
        float nearFade = 1.0 - smoothstep(46.0, 128.0, dist);

        // 采样 Blender Cycles 渲染的夜景反射条：压暗上方高光块杜绝屋顶/斜顶泛淡青塑料感
        float epsR = abs(reflDir.x) + abs(reflDir.z) < 0.0001 ? 0.0001 : 0.0;
        float azRefl = atan(reflDir.x, reflDir.z + epsR) * 0.159155;
        vec3 envLo = texture2D(uSkylineEnv, vec2(fract(azRefl * 1.5 + seed * 0.73), clamp(0.18 + reflDir.y * 0.22, 0.04, 0.44))).rgb;
        vec3 envHi = texture2D(uSkylineEnv, vec2(fract(azRefl * 2.1 - seed * 0.41), clamp(0.56 + reflDir.y * 0.30, 0.46, 0.94))).rgb;
        vec3 envRefl = mix(envLo * 0.78, envHi * vec3(0.22, 0.28, 0.42), smoothstep(-0.08, 0.38, reflDir.y));

        // 程序化窗格 + 屏幕导数 fwidth 过滤（圆柱塔用双分支 atan 消除接缝导数尖峰，远景平滑不闪点）
        float isCyl = step(2.5, kId) * (1.0 - step(3.5, kId)) + step(4.5, kId);
        float epsL = abs(vLocal.x) + abs(vLocal.z) < 0.0001 ? 0.0001 : 0.0;
        float angA = atan(vLocal.x, vLocal.z + epsL) * 0.159155;
        float angB = atan(-vLocal.x, -vLocal.z - epsL) * 0.159155;
        float cylCols = max(12.0, floor((scaleW + scaleD) * 1.35 + 0.5));
        float wallUCyl = angA * cylCols;
        float fwCyl = min(fwidth(angA), fwidth(angB)) * cylCols;
        float wallUBox = (abs(ln.z) > abs(ln.x) ? vLocal.x * scaleW : vLocal.z * scaleD) * 1.85;
        float fwBox = fwidth(wallUBox);
        float wallU = mix(wallUBox, wallUCyl, isCyl);
        float fwU = mix(fwBox, fwCyl, isCyl);
        vec2 winGrid = vec2(wallU, vWorld.y * 1.72);
        vec2 cellId = floor(winGrid);
        vec2 cellUv = fract(winGrid);
        vec2 fw = max(vec2(fwU, fwidth(winGrid.y)), vec2(0.004));
        float fx = 1.0 - smoothstep(0.18, 0.56, fw.x);
        float fy = 1.0 - smoothstep(0.16, 0.54, fw.y);
        float aaX = max(0.045, fw.x * 0.65);
        float aaY = max(0.045, fw.y * 0.65);
        float paneX = smoothstep(0.14 - aaX, 0.14 + aaX, cellUv.x) * (1.0 - smoothstep(0.86 - aaX, 0.86 + aaX, cellUv.x));
        float paneY = smoothstep(0.22 - aaY, 0.22 + aaY, cellUv.y) * (1.0 - smoothstep(0.78 - aaY, 0.78 + aaY, cellUv.y));
        float pier = 1.0 - 0.62 * step(0.90, fract(cellId.x * 0.25));
        float pane = mix(0.56, paneX * pier, fx) * mix(0.50, paneY, fy);

        vec2 suiteId = vec2(floor(cellId.x * 0.30), cellId.y);
        float hSuite = hash21(suiteId + vec2(seed * 19.3, kId * 7.1));
        float hFloor = hash21(vec2(cellId.y, seed * 31.7 + kId * 5.3));
        float hWin = hash21(cellId + vec2(seed * 23.1, kId * 11.7));
        float occ = hSuite * 0.52 + hFloor * 0.28 + hWin * 0.20;
        float mechBand = smoothstep(0.90, 0.96, fract(vWorld.y * 0.088 + seed * 3.1));
        float tierBri = smoothstep(0.38, 0.46, occ) * 0.28
                      + smoothstep(0.56, 0.64, occ) * 0.56
                      + smoothstep(0.80, 0.88, occ) * 0.86;
        float suiteBri = mix(tierBri * (0.76 + 0.24 * hWin), smoothstep(0.42, 0.84, hFloor * 0.62 + hSuite * 0.38) * 0.60, 1.0 - fx);
        float winBri = suiteBri * (1.0 - 0.90 * mechBand) * pane * (1.0 - topMask);
        float lobbyZone = (1.0 - smoothstep(1.6, 3.6, vWorld.y)) * pane * (1.0 - topMask) * 0.68;

        float topDist = max(0.0, cMaxY - vLocal.y) * scaleH;
        float fracY = clamp((vLocal.y - cMinY) / max(0.01, cMaxY - cMinY), 0.0, 1.0);
        // 深蓝灰建筑屋顶/冠部顶面（压暗至城区同级暗板岩色调，彻底杜绝淡青大平面）
        vec2 roofTile = fract(vWorld.xz * 0.56);
        float roofPad = smoothstep(0.58, 0.86, min(roofTile.x, roofTile.y));
        vec3 roofDark = mix(vec3(0.018, 0.030, 0.056), vec3(0.032, 0.048, 0.082), roofPad)
                      * (0.80 + 0.20 * sideShade)
                      + envRefl * 0.025;
        vec3 c = vec3(0.024, 0.048, 0.102);

        if (kId < 0.5) {
          // 0 退台尖塔：深蓝黑玻璃 + 暖窗 + 三层退台暖橙檐线 + 青色竖边光 + 深蓝灰金字塔冠与细肋针芒
          vec3 glassBase = vec3(0.018, 0.036, 0.084) + envRefl * (0.14 + 0.38 * fresnel);
          vec3 warmWin = mix(vec3(0.96, 0.56, 0.20), vec3(1.16, 0.80, 0.40), hWin);
          vec3 coolAcc = vec3(0.22, 0.64, 0.94);
          vec3 wTint = mix(warmWin, coolAcc, step(0.84, hFloor) * 0.65);
          if (role < 0.5) {
            c = glassBase * sideShade + wTint * winBri * 1.18 + vec3(1.04, 0.62, 0.24) * lobbyZone * 0.55;
            c = mix(c, roofDark, topMask);
            float cornice = (1.0 - smoothstep(0.08, 0.44, topDist)) * (1.0 - topMask * 0.82);
            float edgeGap = max(0.0, cHalf - min(abs(vLocal.x), abs(vLocal.z))) * min(scaleW, scaleD);
            float vertCyan = (1.0 - smoothstep(0.06, 0.34, edgeGap)) * (1.0 - topMask);
            float roofRim = (1.0 - smoothstep(0.05, 0.24, (cHalf - max(abs(vLocal.x), abs(vLocal.z))) * min(scaleW, scaleD))) * topMask;
            c += vec3(1.12, 0.50, 0.12) * (cornice * 0.86 + roofRim * 0.38) * (0.65 + 0.35 * nearFade);
            c += vec3(0.08, 0.78, 1.04) * vertCyan * (0.68 + 0.32 * nearFade);
          } else {
            // 金字塔冠压暗为深蓝灰板岩面，保留清晰暖橙底环、青色对角棱线与塔针微芒
            float isNeedle = step(0.945, vLocal.y) * (1.0 - step(0.035, length(vLocal.xz)));
            vec3 pyrCol = vec3(0.020, 0.034, 0.066) * sideShade + envRefl * (0.04 + 0.06 * fresnel);
            float diagRib = 1.0 - smoothstep(0.006, 0.026, abs(abs(vLocal.x) - abs(vLocal.z)));
            float baseRing = 1.0 - smoothstep(0.02, 0.16, (vLocal.y - 0.84) * scaleH);
            pyrCol += vec3(1.10, 0.52, 0.14) * baseRing * 0.84 + vec3(0.10, 0.78, 1.02) * diagRib * 0.54;
            vec3 needleCol = mix(vec3(0.24, 0.72, 0.98), vec3(1.18, 0.56, 0.18), smoothstep(0.975, 1.02, vLocal.y));
            c = mix(pyrCol, needleCol, isNeedle);
          }
        } else if (kId < 1.5) {
          // 1 彩色玻璃板楼：克制建筑感双色/四段渐变彩玻窗阵（暖金-品红-靛紫-碧青平滑过渡，保留暗窗棂与机电暗层）
          vec3 glassBase = vec3(0.020, 0.030, 0.076) + envRefl * (0.14 + 0.34 * fresnel);
          float gT = clamp(vLocal.y * 0.92 + (vLocal.x + 0.48) * 0.24 - 0.04, 0.0, 1.0);
          float flipPal = step(0.5, fract(seed * 3.7));
          float gP = mix(gT, 1.0 - gT, flipPal);
          vec3 colGld = vec3(1.08, 0.54, 0.22);
          vec3 colMag = vec3(0.94, 0.22, 0.58);
          vec3 colVio = vec3(0.46, 0.30, 1.04);
          vec3 colCyn = vec3(0.14, 0.82, 1.00);
          vec3 stained = gP < 0.33 ? mix(colGld, colMag, gP * 3.0)
                       : gP < 0.66 ? mix(colMag, colVio, (gP - 0.33) * 3.0)
                       : mix(colVio, colCyn, (gP - 0.66) * 2.94);
          if (role < 0.5) {
            float tintMask = pane * (1.0 - topMask) * (1.0 - 0.86 * mechBand);
            float suiteLit = smoothstep(0.24, 0.78, occ);
            float litAmt = 0.28 + 1.15 * suiteLit * (0.76 + 0.24 * hWin);
            vec3 glassTint = stained * (0.13 + 0.14 * fresnel) * (1.0 - topMask);
            c = (glassBase + glassTint) * sideShade + stained * tintMask * litAmt * 1.12 + stained * lobbyZone * 0.52;
            c = mix(c, roofDark, topMask);
            float topBar = (1.0 - smoothstep(0.06, 0.34, topDist)) * (1.0 - topMask);
            c += stained * topBar * 0.45;
          } else if (role < 1.5) {
            // 侧边立鳍：压暗为深钢蓝灰，仅最外缘嵌细彩玻脊线，顶面压暗
            float outerSpine = smoothstep(0.514, 0.524, vLocal.x) * (1.0 - topMask);
            vec3 finSide = vec3(0.022, 0.036, 0.068) * sideShade + envRefl * (0.06 + 0.12 * fresnel)
                         + stained * outerSpine * 0.72;
            c = mix(finSide, roofDark, topMask);
          } else {
            // 斜冠：斜顶/顶面严格压暗为深蓝灰，仅保留立面顶沿细金边
            float slopeTop = smoothstep(0.30, 0.75, ln.y);
            float ridgeRim = smoothstep(1.005, 1.035, vLocal.y) * (1.0 - slopeTop);
            vec3 crownSide = vec3(0.022, 0.038, 0.072) * sideShade + envRefl * (0.05 + 0.10 * fresnel)
                           + stained * ridgeRim * 0.42;
            c = mix(crownSide, roofDark, max(topMask, slopeTop));
          }
        } else if (kId < 2.5) {
          // 2 斜顶楼：冷青玻璃幕墙 + 深蓝灰暗钢单坡斜顶（杜绝淡青大平面）+ 暗台暖窗露台
          vec3 glassBase = vec3(0.018, 0.044, 0.096) + envRefl * (0.14 + 0.36 * fresnel);
          if (role < 0.5) {
            vec3 coolWin = mix(vec3(0.16, 0.66, 0.94), vec3(0.68, 0.88, 1.00), hWin);
            vec3 wTint = mix(coolWin, vec3(0.90, 0.66, 0.36), step(0.85, hSuite) * 0.55);
            c = glassBase * sideShade + wTint * winBri * 1.12 + vec3(0.24, 0.74, 0.98) * lobbyZone * 0.48;
            c = mix(c, roofDark, topMask);
            float edgeGap = max(0.0, cHalf - min(abs(vLocal.x), abs(vLocal.z))) * min(scaleW, scaleD);
            float vLine = (1.0 - smoothstep(0.05, 0.28, edgeGap)) * (1.0 - topMask);
            c += vec3(0.10, 0.72, 0.98) * vLine * 0.44 * (0.65 + 0.35 * nearFade);
          } else if (role < 1.5) {
            // 露台体块：顶面深蓝灰，仅立面带克制暖琥珀玻璃透光（消除实心米黄方盒）
            vec3 terraceSide = vec3(0.026, 0.042, 0.078) * sideShade + vec3(0.88, 0.54, 0.22) * pane * 0.42;
            c = mix(terraceSide, roofDark, topMask);
          } else {
            // 单坡斜顶：斜顶大平面压暗为深蓝灰钢屋面+微弱结构分缝，仅立面最高脊留极细冷蓝轮廓
            float slopeTop = smoothstep(0.35, 0.75, ln.y);
            float roofRib = 0.86 + 0.14 * smoothstep(0.65, 0.92, abs(sin(vLocal.x * 34.0)));
            vec3 darkSlope = roofDark * roofRib;
            float ridgeRim = smoothstep(1.010, 1.034, vLocal.y) * (1.0 - slopeTop);
            vec3 gableSide = vec3(0.022, 0.038, 0.072) * sideShade + envRefl * (0.05 + 0.10 * fresnel)
                           + vec3(0.14, 0.62, 0.88) * ridgeRim * 0.32;
            c = mix(gableSide, darkSlope, max(topMask, slopeTop));
          }
        } else if (kId < 3.5) {
          // 3 曲面金属塔：暗银蓝曲面玻璃 + 9 道波浪银蓝金属竖鳍 + 深蓝灰顶面椭圆冠环
          vec3 keyDir = normalize(vec3(0.55, 0.45, 0.70));
          vec3 halfVec = normalize(keyDir + viewDir);
          float spec = pow(max(1e-4, dot(n, halfVec)), 32.0);
          if (role < 0.5) {
            vec3 glassBase = vec3(0.022, 0.048, 0.102) + envRefl * (0.18 + 0.44 * fresnel);
            vec3 wTint = mix(vec3(0.36, 0.74, 0.96), vec3(0.90, 0.84, 0.72), smoothstep(0.42, 0.78, hFloor));
            c = glassBase * sideShade + wTint * winBri * 1.08 + vec3(0.55, 0.82, 1.00) * spec * 0.24;
            c = mix(c, roofDark, topMask);
          } else if (role < 1.5) {
            // 波浪金属竖鳍：侧面拉丝银蓝阳极铝反光，顶盖压暗为深蓝灰
            vec3 metalBase = vec3(0.09, 0.15, 0.27) * (0.68 + 0.46 * max(0.0, dot(n, keyDir)));
            float brushed = 0.88 + 0.12 * sin(vWorld.y * 12.0 + seed * 14.0);
            vec3 finCol = metalBase * brushed + envRefl * (0.20 + 0.40 * fresnel)
                        + vec3(0.58, 0.82, 1.00) * spec * 0.52
                        + vec3(0.16, 0.58, 0.88) * fresnel * 0.36;
            c = mix(finCol, roofDark, topMask);
          } else {
            // 椭圆金属塔冠：冠环细光仅限立面 (1 - topMask)，整个顶面大平面压暗为深蓝灰
            float collar = ((1.0 - smoothstep(0.02, 0.22, abs(vLocal.y - 0.935) * scaleH))
                         + (1.0 - smoothstep(0.02, 0.20, abs(vLocal.y - 0.998) * scaleH)) * 0.75) * (1.0 - topMask);
            vec3 crownSide = vec3(0.036, 0.058, 0.104) * sideShade + envRefl * (0.10 + 0.20 * fresnel)
                           + vec3(0.28, 0.78, 0.98) * clamp(collar, 0.0, 1.0) * 0.62;
            c = mix(crownSide, roofDark, topMask);
          }
        } else if (kId < 4.5) {
          // 4 连廊双塔：克制深蓝双塔幕墙衬托两道高辨识度空中连廊发光带
          vec3 glassBase = vec3(0.018, 0.036, 0.084) + envRefl * (0.12 + 0.32 * fresnel);
          if (role < 0.5) {
            vec3 warmWhite = mix(vec3(0.92, 0.84, 0.68), vec3(1.04, 0.80, 0.46), hWin);
            vec3 wTint = mix(warmWhite, vec3(0.34, 0.64, 0.90), step(0.76, hSuite) * 0.58);
            c = glassBase * sideShade + wTint * winBri * 0.94 + vec3(0.96, 0.76, 0.44) * lobbyZone * 0.50;
            // 连廊接口处双塔内壁微弱青光映照，强化空隙与连廊体块辨识
            float nearGap = 1.0 - smoothstep(0.07, 0.18, abs(vLocal.x));
            float b1 = (vLocal.y - 0.40) * 18.0;
            float b2 = (vLocal.y - 0.72) * 16.0;
            float atBridge = exp(-b1 * b1) + exp(-b2 * b2);
            c += vec3(0.22, 0.86, 1.18) * nearGap * atBridge * (1.0 - topMask) * 0.52;
            c = mix(c, roofDark, topMask);
            float crownRim = (1.0 - smoothstep(0.06, 0.34, topDist)) * (1.0 - topMask);
            c += vec3(0.98, 0.84, 0.56) * crownRim * 0.64 * (0.65 + 0.35 * nearFade);
          } else {
            // 空中连廊发光带：立面上下高亮冷青结构灯轨 + 暖金透明桁架廊道，顶面严格深蓝灰
            float deckRail = 1.0 - smoothstep(0.16, 0.28, min(fracY, 1.0 - fracY));
            float truss = 0.56 + 0.44 * smoothstep(0.18, 0.76, abs(sin(vLocal.x * 52.0)));
            vec3 bridgeCore = vec3(1.58, 1.18, 0.62) * truss;
            vec3 bridgeRail = vec3(0.26, 1.32, 1.65);
            vec3 sideBridge = mix(bridgeCore, bridgeRail, deckRail) + envRefl * 0.08;
            c = mix(sideBridge, roofDark, topMask);
          }
        } else {
          // 5 圆柱霓虹冠塔：圆柱幕墙 + 多色克制霓虹冠环（顶面深蓝灰）+ 深蓝灰锥帽与顶信标
          float palIdx = floor(fract(seed) * 4.0);
          vec3 neonCol = vec3(0.10, 0.82, 1.02);
          if (palIdx > 2.5) neonCol = vec3(0.96, 0.36, 0.36);
          else if (palIdx > 1.5) neonCol = vec3(0.14, 0.82, 0.62);
          else if (palIdx > 0.5) neonCol = vec3(0.56, 0.34, 0.96);
          if (role < 0.5) {
            vec3 glassBase = vec3(0.018, 0.040, 0.092) + envRefl * (0.14 + 0.36 * fresnel);
            vec3 wTint = mix(vec3(0.24, 0.70, 0.94), vec3(0.96, 0.72, 0.38), smoothstep(0.45, 0.82, hFloor));
            float ribPos = abs(fract(angA * 4.0) - 0.5);
            float vertRib = (1.0 - smoothstep(0.015, 0.045, ribPos)) * (1.0 - topMask);
            c = glassBase * sideShade + wTint * winBri * 1.10 + neonCol * vertRib * 0.34 * (0.65 + 0.35 * nearFade);
            c = mix(c, roofDark, topMask);
          } else if (role < 1.5) {
            // 霓虹冠环：立面双道发光灯带夹暗金属环芯，水平顶沿压暗为深蓝灰
            float bandGlow = smoothstep(0.10, 0.28, fracY) * (1.0 - smoothstep(0.36, 0.48, fracY))
                           + smoothstep(0.52, 0.64, fracY) * (1.0 - smoothstep(0.72, 0.90, fracY));
            vec3 ringSide = vec3(0.032, 0.052, 0.098) * sideShade + neonCol * (0.36 + 0.84 * bandGlow);
            c = mix(ringSide, roofDark, topMask);
          } else {
            // 锥帽压暗为深蓝灰暗钢，仅底部细接缝微芒与顶端信标点亮（消除淡青塑料伞感）
            float baseSeam = exp(-max(0.0, vLocal.y - 0.86) * 44.0);
            float tipGlow = smoothstep(0.980, 1.000, vLocal.y);
            c = vec3(0.020, 0.033, 0.062) * sideShade + envRefl * (0.03 + 0.05 * fresnel)
              + neonCol * (baseSeam * 0.22 + tipGlow * 0.88);
          }
        }

        // 街道底层霓虹向上漫射 + 传送环金青环境映光（屋顶/斜顶面强衰减，杜绝顶面泛淡青）
        float roofAtten = 1.0 - 0.88 * max(topMask, upSlope);
        float canyonGlow = exp(-max(0.0, vWorld.y) * 0.14);
        vec3 streetBounce = mix(vec3(0.020, 0.12, 0.28), vec3(0.24, 0.12, 0.04), fract(seed * 5.3));
        c += streetBounce * canyonGlow * (0.06 + 0.50 * (1.0 - topMask));
        vec3 portalTint = mix(vec3(0.04, 0.52, 0.82), vec3(0.86, 0.48, 0.10), smoothstep(-0.35, 0.45, reflDir.x));
        c += portalTint * uPortalEnergy * (0.03 + 0.11 * fresnel) * roofAtten;

        // 与现有 citySteps 统一的三层午夜都市大气雾化（连廊发光立面适度穿透中远雾保持辨识）+ 亮度下限
        float bridgeEmissive = step(3.5, kId) * (1.0 - step(4.5, kId)) * step(0.5, role) * (1.0 - topMask);
        float fogScale = 1.0 - 0.48 * bridgeEmissive;
        float nearClear = smoothstep(32.0, 88.0, dist);
        float farDepth = smoothstep(66.0, 158.0, dist);
        float canyonMist = exp(-max(0.0, vWorld.y - 0.8) * 0.082) * smoothstep(22.0, 94.0, dist);
        float upperVeil = smoothstep(14.0, 46.0, vWorld.y) * farDepth * 0.26;
        vec3 midIndigoHaze = vec3(0.035, 0.070, 0.165);
        vec3 farSkylineHaze = mix(vec3(0.055, 0.095, 0.220), vec3(0.075, 0.105, 0.240), smoothstep(-35.0, 45.0, -vWorld.x));
        vec3 streetCanyonMist = mix(vec3(0.020, 0.072, 0.168), vec3(0.042, 0.058, 0.145), smoothstep(-30.0, 40.0, -vWorld.x));
        c = mix(c, midIndigoHaze, nearClear * 0.34 * fogScale);
        c = mix(c, farSkylineHaze, clamp(farDepth * 0.66 + upperVeil, 0.0, 0.78) * fogScale);
        c = mix(c, streetCanyonMist, clamp(canyonMist * 0.46, 0.0, 0.52) * fogScale);
        // Reflected city colour beneath the glass. Leave the middle tower neutral.
        vec3 districtTint = kId<.5 ? vec3(1.,.225,.092) : kId<1.5 ? vec3(.99,.032,.35) :
          kId<2.5 ? vec3(.043,.85,.99) : kId<3.5 ? vec3(.43,.084,1.) :
          kId<4.5 ? vec3(.031,1.,.67) : vec3(.92,.11,.52);
        float uplight = smoothstep(3.,30.,vWorld.y)*(.32+.68*(1.-abs(topMask)));
        c *= vec3(.92,.87,.96);
        c = max(c,vec3(.012,.024,.064));
        c += districtTint*uplight*(.035+.27*max(c.r,c.g))*(1.-.77*farDepth);
        gl_FragColor = vec4(c, 1.0);
        ${output}
      }
    `
  });

  const kindGeos = buildSkylineKindGeometries();
  const landmarksGroup = new THREE.Group();
  landmarksGroup.name = '地标楼群';
  const dummy = new THREE.Object3D();
  const byKind = Array.from({ length: 6 }, () => []);
  activePlan.forEach((item) => byKind[item.kind].push(item));

  const meshes = [];
  for (let k = 0; k < 6; k++) {
    const list = byKind[k];
    const geo = kindGeos[k];
    const specArr = new Float32Array(list.length * 4);
    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    mesh.name = `地标楼型-${k}`;
    mesh.renderOrder = 3;
    mesh.frustumCulled = false;
    mesh.userData = { kind: k, label: SKYLINE_LABELS[k], placements: list };
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      dummy.position.set(b.x, 0, b.z);
      dummy.rotation.set(0, b.yaw, 0);
      dummy.scale.set(b.w, b.h, b.d);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      const rSeed = random();
      specArr[i * 4] = k === 5 ? ((i % 4) + 0.25 + rSeed * 0.5) * 0.25 : rSeed;
      specArr[i * 4 + 1] = b.w;
      specArr[i * 4 + 2] = b.h;
      specArr[i * 4 + 3] = b.d;
    }
    mesh.instanceMatrix.needsUpdate = true;
    geo.setAttribute('aSpec', new THREE.InstancedBufferAttribute(specArr, 4));
    landmarksGroup.add(mesh);
    meshes.push(mesh);
  }
  landmarksGroup.userData = {
    drawCalls: meshes.length,
    totalCount: activePlan.length,
    countsByKind: byKind.map((l) => l.length),
    placements: activePlan
  };
  group.add(landmarksGroup);
  return { group: landmarksGroup, meshes, material: mat, placements: activePlan };
}

function* citySteps(group, random, windows, economy, landmarks = []) {
  const blocks = [], beacons = [];
  const width = economy ? 14 : 18;
  // equip: 0 = 玻璃幕墙主楼/退台, 1 = 屋顶机电间/HVAC/天线等设备（避免在设备上贴假窗户）
  const add = (x, y, z, w, h, d, style, equip = 0) => blocks.push({ x, y, z, w, h, d, style, equip });
  for (let i = -width; i <= width; i++) for (let j = -width; j <= width; j++) {
    if (i * i + j * j < 5 || i * i + j * j > width * width) continue;
    const x = 7.8 * i + random() - .5, z = 7.8 * j + random() - .5;
    if (landmarks.some((lm) => Math.hypot(x - lm.x, z - lm.z) < Math.max(lm.w, lm.d) * 0.48 + 2.0)) continue;
    const w = 2.6 + random() * 3.3, d = 2.5 + random() * 3.7;
    const distance = Math.hypot(x, z);
    const far = distance > 45;
    const skyline = distance > (economy ? 62 : 90);
    let h = 3 + (far ? 35 : 23) * random() ** 2;
    if (far && random() > .92) h += 16;
    // Keep the approach and flight path clear of the taller landmarks.
    if (z > 16 && z < 61 && Math.abs(x - 12) < 21) h *= .53;
    // Keep the service roofs and aerials outside the patrol corridor.
    if (distance < 36) h = Math.min(h, 9.5 + Math.max(0, distance - 19) * .58);
    const style = random();
    add(x, h * .5, z, w, h, d, style, 0);
    if (skyline && h < 34) continue;
    // 底层裙房/挑台增加建筑体块转折
    if (!far && style > .45 && h > 7.5) {
      add(x, h * .17, z, w + .62, h * .34, d + .54, style * .72, 0);
    }
    // 退台冠部 + 普遍配置的屋顶机电间、HVAC 冷机箱、女儿墙与通讯天线（彻底消除平顶盒子感）
    let topY = h;
    if (h > 11 || random() > .48) {
      const roof = Math.min(distance < 36 ? 2.4 : 8.5, h * (.06 + random() * .20));
      add(x, topY + roof * .5, z, w * (.66 + random() * .14), roof, d * (.68 + random() * .14), style, 0);
      topY += roof;
    }
    if (!skyline && h > 5.5) {
      // 主机电电梯间
      const phW = w * (.32 + random() * .18), phD = d * (.30 + random() * .18), phH = .55 + random() * .75;
      const offX = (random() - .5) * w * .22, offZ = (random() - .5) * d * .22;
      add(x + offX, topY + phH * .5, z + offZ, phW, phH, phD, style, 1);
      // 屋顶 HVAC 冷却机组/水箱（错落布置在另一侧，清晰勾勒都市屋顶天际线）
      if (random() > .25) {
        const hvW = w * (.18 + random() * .12), hvD = d * (.18 + random() * .10), hvH = .38 + random() * .42;
        add(x - offX * .85 - w * .14, topY + hvH * .5, z - offZ * .85, hvW, hvH, hvD, .18, 1);
      }
      // 细长屋顶通讯桅杆/避雷针 + 航空红灯（避开近塔巡航净空）
      if ((h > 13 || random() > .62) && (!far || random() > .35)) {
        const mastH = distance < 36 ? (1.4 + random() * 1.1) : (2.6 + random() * 3.0);
        const mx = x + offX * .6, mz = z + offZ * .6;
        add(mx, topY + phH + mastH * .5, mz, .11, mastH, .11, .02, 1);
        if (h > 16 || random() > .55) beacons.push([mx, topY + phH + mastH + .08, mz]);
      }
    }
  }
  yield;
  const city = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.ShaderMaterial({
    uniforms: { offices: { value: windows } },
    vertexShader: `
      varying vec3 world;
      varying vec3 wall;
      varying vec3 dims;
      varying float style;
      varying float equip;
      void main() {
        style = instanceColor.r;
        equip = instanceColor.g;
        world = (instanceMatrix * vec4(position,1.)).xyz;
        wall = normal;
        dims = vec3((.5-position.y)*instanceMatrix[1].y,
          abs(wall.z)>.5 ? position.x : position.z,
          abs(wall.z)>.5 ? instanceMatrix[0].x : instanceMatrix[2].z);
        gl_Position = projectionMatrix * viewMatrix * vec4(world,1.);
      }
    `,
    fragmentShader: `
      uniform sampler2D offices;
      varying vec3 world;
      varying vec3 wall;
      varying vec3 dims;
      varying float style;
      varying float equip;
      void main() {
        float dist = length(world - cameraPosition);
        float side = .60 + .34 * wall.z - .16 * wall.x;
        vec3 c;

        if (equip > .5) {
          // 屋顶机电间、HVAC 冷机百叶与通讯桅杆（深冷钢结构与微弱百叶明暗，不贴假窗户）
          float uEq = abs(wall.z) > .5 ? world.x : world.z;
          float louver = .5 + .5 * sin(world.y * 28.0 + uEq * 6.0);
          vec3 steelDark = vec3(.035, .055, .105);
          vec3 steelRim = vec3(.070, .110, .200);
          float topCap = abs(wall.y);
          c = mix(steelDark * (.75 + .35 * louver) * side, steelRim * (.65 + .35 * fract(world.x * 1.4)), topCap);
          // 机电间顶部微弱安全檐边反光
          float capRim = (1. - smoothstep(.02, .12, dims.x)) * (1. - topCap);
          c += vec3(.04, .18, .32) * capRim * .35;
        } else {
          float u = abs(wall.z) > .5 ? world.x : world.z;
          // 高密度都市摩天幕墙窗格模数（横向 2.05 间/单位，纵向 1.95 层/单位），呈现饱满精致的繁华楼层窗灯密度
          vec2 winGrid = vec2(u * 2.05, world.y * 1.95);
          vec2 cellId = floor(winGrid);
          vec2 cellUv = fract(winGrid);

          // 基于屏幕导数 fwidth 的窗格防锯齿过滤：近景锐利窗棂与柱间立挺，中远景平滑凝练为密集楼层灯带
          vec2 fw = max(fwidth(winGrid), vec2(.004));
          float filterX = 1. - smoothstep(.20, .58, fw.x);
          float filterY = 1. - smoothstep(.18, .55, fw.y);
          float aaX = max(.045, fw.x * .65);
          float aaY = max(.045, fw.y * .65);
          float paneX = smoothstep(.15 - aaX, .15 + aaX, cellUv.x) * (1. - smoothstep(.85 - aaX, .85 + aaX, cellUv.x));
          float paneY = smoothstep(.22 - aaY, .22 + aaY, cellUv.y) * (1. - smoothstep(.78 - aaY, .78 + aaY, cellUv.y));
          // 每 4 窗设一道深色立面结构柱，赋予高层建筑真实立面韵律
          float pier = 1. - .68 * step(.92, fract(cellId.x * .25));
          float pane = mix(.60, paneX * pier, filterX) * mix(.52, paneY, filterY);

          // 高密分层办公亮灯：约 58% 错落亮灯（暖琥珀行政层 / 清冷天青科技办公带 / 柔和值守窗 / 暗黑空置层）
          vec2 suiteId = vec2(floor(cellId.x * .28), cellId.y);
          float hSuite = fract(sin(dot(suiteId + floor(style * 17.0) * 7.3, vec2(127.1, 311.7))) * 43758.5453);
          float hFloor = fract(sin(dot(vec2(cellId.y, floor(style * 31.0)), vec2(41.7, 289.2))) * 43758.5453);
          float hWin = fract(sin(dot(cellId + floor(style * 19.0) * 11.1, vec2(269.5, 183.3))) * 43758.5453);
          float occ = hSuite * .52 + hFloor * .28 + hWin * .20;
          float tierDim = smoothstep(.38, .44, occ) * .26;
          float tierMid = smoothstep(.56, .63, occ) * .56;
          float tierBright = smoothstep(.80, .87, occ) * .92;
          float suiteBri = mix((tierDim + tierMid + tierBright) * (.76 + .24 * hWin),
                               smoothstep(.42, .82, hFloor * .62 + hSuite * .38) * .62,
                               1. - filterX);

          // 每 ~12 层设暗色机电避难层 + 底层挑高大堂暖光
          float mechBand = smoothstep(.90, .96, fract(world.y * .095 + style * 2.3));
          float winBri = suiteBri * (1. - .92 * mechBand) * pane;
          float lobbyZone = (1. - smoothstep(1.8, 3.8, world.y)) * pane * .78;

          // 丰富建筑色温搭配：暖金琥珀、柔白办公与冷青玻璃反射交错
          float tempSeed = fract(style * 2.7 + floor(cellId.y * .18) * .37 + floor(suiteId.x * .5) * .19);
          vec3 warmWin = mix(vec3(.98, .66, .28), vec3(1.16, .86, .48), tierBright);
          vec3 coolWin = mix(vec3(.18, .54, .88), vec3(.46, .84, 1.04), tierMid);
          vec3 softWhite = vec3(.78, .86, .96);
          vec3 zoneTint = mix(coolWin, warmWin, smoothstep(.30, .64, tempSeed));
          zoneTint = mix(zoneTint, softWhite, smoothstep(.78, .94, tempSeed) * .55);

          vec3 windowGlow = zoneTint * winBri * 1.30
                          + zoneTint * smoothstep(.30, .85, hWin) * (1. - mechBand) * pane * .30
                          + vec3(1.06, .68, .28) * lobbyZone * .66;

          // 深炭藏青钢玻幕墙底色（彻底消除廉价扁平淡紫盒子感）
          vec3 glassBase = mix(vec3(.020, .042, .095), vec3(.034, .068, .140), style);
          vec3 sideRim = mix(vec3(.028, .085, .190), vec3(.040, .095, .185), max(0., -wall.x));
          float vertGrad = smoothstep(0., 36., world.y);
          c = mix(glassBase, sideRim, .26 + .16 * vertGrad) + windowGlow;

          // 街道峡谷底层暖/青霓虹向上漫射
          float canyonGlow = exp(-max(0., world.y) * .15);
          vec3 streetBounce = mix(vec3(.022, .13, .30), vec3(.26, .13, .04), fract(style * 4.7));
          c += streetBounce * canyonGlow * (.34 + .44 * (1. - abs(wall.y)));

          // 精致的建筑转角光肋与屋顶女儿墙檐线（克制不浮夸，突出高楼体块轮廓）
          float nearAccent = 1. - smoothstep(42., 118., dist);
          float edgeDist = dims.z * (.5 - abs(dims.y));
          float column = (1. - smoothstep(.025, .13, edgeDist)) * step(.58, style) * nearAccent;
          vec3 neonAccent = mix(vec3(.043,.72,1.),mix(vec3(1.,.024,.29),vec3(.37,.099,1.),step(.84,style)),step(.70,style));
          c += neonAccent * (column*1.17 + .069*nearAccent*step(.58,style)*exp(-max(.0,edgeDist)*1.6));
          c += neonAccent * smoothstep(.45,.92,style)*.063*exp(-abs(dims.x)*.28);

          float topEdge = (1. - smoothstep(.04, .22, dims.x)) * step(.46, style) * nearAccent;
          vec3 roofNeonCol = mix(vec3(.04,.82,.91),neonAccent,step(.56,style));
          c += roofNeonCol * topEdge * 1.17;

          // 暗钢屋顶女儿墙、屋面分缝与设备阴影（彻底告别紫平盒顶面）
          vec2 roofTile = fract(world.xz * .65);
          float hvacPad = smoothstep(.62, .86, min(roofTile.x, roofTile.y));
          vec3 cladding = mix(vec3(.025, .045, .090), vec3(.045, .075, .140), hvacPad);
          float roofParapet = (1. - smoothstep(.03, .14, dims.z * (.5 - abs(dims.y)))) * nearAccent;
          cladding += mix(vec3(.02, .06, .14), roofNeonCol * .34, step(.52, style)) * roofParapet;
          c = mix(c * side, cladding, abs(wall.y));
        }

        // 三层分级午夜都市大气雾化层次：近景深邃锐利 -> 中景冷靛纵深薄雾 -> 远景天际逐层淡隐（去平紫雾洗）
        float nearClear = smoothstep(32., 88., dist);
        float farDepth = smoothstep(66., 158., dist);
        float canyonMist = exp(-max(0., world.y - .8) * .082) * smoothstep(22., 94., dist);
        float upperVeil = smoothstep(14., 46., world.y) * farDepth * .26;
        vec3 midIndigoHaze = vec3(.035, .070, .165);
        vec3 farSkylineHaze = mix(vec3(.055, .095, .220), vec3(.075, .105, .240), smoothstep(-35., 45., -world.x));
        vec3 streetCanyonMist = mix(vec3(.020, .072, .168), vec3(.042, .058, .145), smoothstep(-30., 40., -world.x));
        c = mix(c, midIndigoHaze, nearClear * .34);
        c = mix(c, farSkylineHaze, clamp(farDepth * .66 + upperVeil, 0., .78));
        c = mix(c, streetCanyonMist, clamp(canyonMist * .46, 0., .52));
        c *= vec3(.81,.77,.90);
        c = max(c, vec3(.011,.024,.064));
        gl_FragColor = vec4(c, 1.);
        ${output}
      }
    `
  }), blocks.length);
  const matrix = new THREE.Matrix4(), tint = new THREE.Color();
  blocks.forEach(({ x, y, z, w, h, d, style, equip }, i) => {
    city.setMatrixAt(i, matrix.makeScale(w, h, d).setPosition(x, y, z));
    city.setColorAt(i, tint.setRGB(style, equip, 0));
  });
  city.renderOrder = 3; city.frustumCulled = false;
  city.name = '城区';
  group.add(city);
  group.add(halos(beacons, '#ff4344', 14));
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(300, 300), new THREE.ShaderMaterial({
    uniforms: { offices: { value: windows } },
    vertexShader: `
      varying vec2 street;
      void main(){
        street = (modelMatrix * vec4(position,1.)).xz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }
    `,
    fragmentShader: `
      uniform sampler2D offices;
      varying vec2 street;
      void main(){
        vec2 edge = abs(fract(street / 7.8) - .5);
        float road = min(edge.x, edge.y);
        float isH = step(edge.y, edge.x);
        float along = isH > .5 ? street.x : street.y;
        float lane = exp(-abs(road - .042) * 82.);
        float curb = exp(-abs(road - .105) * 96.);
        float centerGlow = exp(-road * 52.);
        float streak1 = .55 + .45 * sin(along * .85 + (isH > .5 ? street.y : street.x) * 1.4);
        float streak2 = .50 + .50 * cos(along * 1.55 - 2.1);
        vec3 c = vec3(.016, .034, .085);
        vec3 wetRefl = mix(vec3(.015, .18, .38), vec3(.32, .14, .04), streak1) * centerGlow * .42;
        vec3 goldTrail = vec3(.68, .34, .08) * lane * (.55 + .45 * streak2);
        vec3 tailRed = vec3(.62, .12, .15) * exp(-abs(road - .068) * 98.) * (.45 + .55 * (1. - streak2));
        vec3 cyanCurb = vec3(.04, .38, .62) * curb * .38;
        c += wetRefl + goldTrail + tailRed + cyanCurb;
        float dist = length(street);
        c = mix(c, vec3(.035, .065, .160), smoothstep(42., 135., dist) * .80);
        c = max(c, vec3(.014, .030, .075));
        gl_FragColor = vec4(c, 1.);
        ${output}
      }
    `
  }));
  ground.renderOrder = 4; ground.frustumCulled = false;
  ground.rotation.x = -PI / 2;
  group.add(ground);

  const traffic = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 520);
  for (let i = 0; i < traffic.count; i++) {
    const lane = Math.floor(random() * 16) - 8, a = random() * 136 - 68;
    const b = 7.8 * (lane + .5) + .19 * (i % 2 ? 1 : -1);
    const len = 1.55 + (i % 3) * 0.45;
    if (i % 4 < 2) matrix.makeScale(.09, .08, len).setPosition(b, .14, a);
    else matrix.makeScale(len, .08, .09).setPosition(a, .14, b);
    traffic.setMatrixAt(i, matrix);
    traffic.setColorAt(i, tint.set(i % 5 === 0 ? '#3ee6ff' : i % 2 ? '#ffae4c' : '#ff4b5e'));
  }
  traffic.frustumCulled = false; group.add(traffic);
}

function buildFacade(windows, wave, portalEnergy) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(envelope.position, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(envelope.uv, 2));
  geometry.setIndex(envelope.index);
  geometry.computeVertexNormals();
  // The UV seam duplicates one vertex per floor. Join their normals so a
  // specular reflection can sweep across the join without a visible jump.
  const normals = geometry.attributes.normal;
  const stride = normals.count / envelope.profile.length;
  const left = new THREE.Vector3(), right = new THREE.Vector3();
  for (let i = 0; i < normals.count; i += stride) {
    const j = i + stride - 1;
    left.fromBufferAttribute(normals, i).add(right.fromBufferAttribute(normals, j)).normalize();
    normals.setXYZ(i, left.x, left.y, left.z);
    normals.setXYZ(j, left.x, left.y, left.z);
  }
  const shell = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    uniforms: {
      wallNormal: { value: loadTowerMap('glazing-normal.webp', '#8080ff') },
      orm: { value: loadTowerMap('glazing-orm.webp', '#ff2008') },
      offices: { value: windows },
      wave,
      portalEnergy
    },
    vertexShader: `
      varying vec2 panels;
      varying vec3 outward;
      varying vec3 world;
      void main() {
        world = position;
        panels = uv;
        outward = normal;
        gl_Position = projectionMatrix * viewMatrix * vec4(world,1.);
      }
    `,
    fragmentShader: `
      uniform sampler2D wallNormal, orm, offices;
      uniform float wave;
      uniform float portalEnergy;
      varying vec2 panels;
      varying vec3 outward;
      varying vec3 world;
      void main() {
        vec3 material = texture2D(orm, panels).rgb;
        vec3 ns = texture2D(wallNormal, panels).rgb * 2. - 1.;
        if (material.r == 0.) material = vec3(1., .12, .06);
        if (ns.z < 0.) ns = vec3(0., 0., 1.);
        vec3 n = normalize(outward);
        vec3 t = normalize(cross(vec3(0., 1., 0.), n));
        vec3 b = cross(n, t);
        n = normalize(n + .48 * (t * ns.x + b * ns.y));
        vec3 eye = normalize(cameraPosition - world);
        vec3 r = reflect(-eye, n);
        float ndv = clamp(dot(eye, n), 0., 1.);
        float fresnel = pow(max(1e-4, 1. - ndv), 3.4);
        float glassMask = 1. - smoothstep(.35, .75, material.b);

        // 深蓝青建筑幕墙反射：压低整体亮度彻底消除白棋盘过曝，凸显通透深蓝青玻璃质感与城市天际倒影
        vec3 nightHorizon = mix(vec3(.014, .062, .165), vec3(.065, .042, .195), smoothstep(-.25, .45, -r.x));
        vec3 env = mix(vec3(.004, .016, .048), nightHorizon, exp(-abs(r.y) * 5.2));
        float az = atan(r.x, r.z) * .159155;
        float block = floor(az * 54.);
        float roof = .06 + .20 * sin(2.49 * block) * cos(.38 * block) - world.y * .0055;
        float belowRoof = 1. - smoothstep(roof - .032, roof + .032, r.y);
        vec3 city = texture2D(offices, vec2(az * 5.2, .66 * r.y + .014 * world.y)).rgb;
        env = mix(env, vec3(.008, .032, .082) + city * vec3(.48, .44, .46), belowRoof * .78);

        float gloss = 1. - material.g;
        float keySpec = max(0., dot(r, normalize(vec3(-.52, .26, .81))));
        float neonSpec = max(0., dot(r, normalize(vec3(-.82, .12, -.55))));
        env += vec3(.08, .42, .72) * pow(max(1e-4, keySpec), 42.) * gloss * .78;
        env += vec3(.72, .40, .10) * pow(max(1e-4, neonSpec), 26.) * gloss * .42;
        env += vec3(.03, .16, .34) * fresnel;

        // 金青双环柔和菲涅尔映光（集中于掠射边缘与高光脊，不再整面冲成惨白）
        float pGlow = max(.34, portalEnergy);
        vec3 portalRefl = mix(vec3(.02, .48, .78), vec3(.82, .44, .06), smoothstep(-.42, .42, r.x));
        env += portalRefl * pGlow * (.14 + .52 * fresnel) * (.45 + .55 * gloss);
        vec3 reflection = env * (.28 + .72 * fresnel) + vec3(.008, .034, .072) * (1. - fresnel);

        // 双层室内视差与暖点层次办公灯：暗玻璃底上错落亮起暖琥珀/米金办公窗格与少量冷青指挥层，绝不铺白棋盘
        vec2 viewTan = vec2(dot(eye, t), dot(eye, b));
        vec2 roomNear = panels + .12 * viewTan;
        vec2 roomDeep = panels + .28 * viewTan + vec2(.19, .05);
        vec3 lampNear = texture2D(offices, roomNear / 52.).rgb;
        vec3 lampDeep = texture2D(offices, roomDeep / 52.).rgb;
        vec2 cell = fract(panels);
        vec2 cid = floor(panels);
        float spandrelCut = smoothstep(.18, .26, cell.y) * (1. - smoothstep(.86, .93, cell.y));
        float ceilingBar = smoothstep(.74, .85, cell.y) * (1. - smoothstep(.87, .92, cell.y));
        // 分层楼层与房间占用：暗层(约58%) + 幽蓝值守(18%) + 暖金办公暖点(18%) + 明亮核心套间(6%)
        float hFloor = fract(sin(cid.y * 19.37 + 1.7) * 43758.5453);
        float hSuite = fract(sin(dot(vec2(floor(cid.x * .35), cid.y), vec2(127.1, 311.7))) * 43758.5453);
        float hBay = fract(sin(dot(cid, vec2(269.5, 183.3))) * 43758.5453);
        float occ = hSuite * .55 + hFloor * .22 + hBay * .23;
        float mechFloor = smoothstep(.88, .96, fract(world.y / 9.5 + .18));
        float warmSpot = smoothstep(.62, .74, occ) * (.32 + .52 * smoothstep(.78, .95, occ));
        float coolDim = smoothstep(.42, .56, occ) * (1. - smoothstep(.62, .72, occ)) * .16;
        // 办公灯内部横向明暗渐变（吊顶灯带略亮、窗台下方微暗，增加真实室内纵深）
        float roomGrad = .55 + .45 * smoothstep(.22, .80, cell.y);
        float bayMask = smoothstep(.08, .18, cell.x) * (1. - smoothstep(.82, .92, cell.x));
        vec3 warmDesk = mix(vec3(.92, .52, .16), vec3(1.18, .82, .38), hBay) * warmSpot * roomGrad;
        vec3 coolDesk = vec3(.12, .44, .74) * coolDim;
        vec3 texAccent = (lampNear * .36 + lampDeep * .18) * mix(vec3(.22, .52, .78), vec3(1.05, .64, .22), smoothstep(.45, .75, hSuite));
        vec3 interior = (warmDesk + coolDesk + texAccent * .58) * spandrelCut * bayMask * (1. - .86 * mechFloor);
        interior += vec3(1.08, .72, .32) * ceilingBar * bayMask * warmSpot * .55 * (1. - .86 * mechFloor);

        // 挑高空中大堂（y = 31..36）：深玻璃底衬暖琥珀吊顶灯槽与冷青立柱
        float lounge = smoothstep(31.0, 32.0, world.y) * (1. - smoothstep(35.1, 36.1, world.y));
        float atriumCol = smoothstep(.06, .16, abs(fract(panels.x * .5) - .5));
        float coffer = smoothstep(.56, .88, fract(world.y * .5)) * atriumCol;
        vec3 loungeGlow = (vec3(.88, .44, .10) * (.22 + .42 * lampNear.r + .38 * coffer)
          + vec3(.04, .46, .74) * (1. - atriumCol) * .36) * spandrelCut;

        // 塔冠深青蓝金属格栅 + 克制建筑青金细霓虹线（清晰精致，不再把幕墙洗白）
        float crownZone = smoothstep(37.8, 40.4, world.y);
        float louverRib = .5 + .5 * sin(world.y * 10.5);
        vec3 crownTint = vec3(.02, .22, .48) * (.45 + .55 * louverRib)
                       + mix(vec3(.04, .46, .78), vec3(.78, .42, .08), smoothstep(-.35, .45, n.x)) * (.22 + .58 * fresnel);
        float bandPhase = fract(world.y / 6.2);
        float bp = min(bandPhase, 1. - bandPhase) * 34.0;
        float archNeonMask = exp(-bp * bp) * smoothstep(4.5, 11.0, world.y);
        float isGoldBand = step(.5, fract(floor(world.y / 6.2) * .5));
        vec3 archNeon = mix(vec3(.04, .64, .98), vec3(.96, .52, .08), isGoldBand) * archNeonMask * .56;
        float vStripePhase = fract(panels.x / 8.0);
        float vp = min(vStripePhase, 1. - vStripePhase) * 38.0;
        float vStripeMask = exp(-vp * vp) * smoothstep(4.0, 12.0, world.y);
        float isGoldVert = step(.5, fract(floor(panels.x / 8.0) * .5));
        vec3 vertNeon = mix(vec3(.04, .62, .96), vec3(.94, .50, .08), isGoldVert) * vStripeMask * .48;

        vec3 glass = reflection * mix(1.0, .62, lounge) + interior * (1. - .38 * crownZone) * (1. - .30 * fresnel)
          + lounge * loungeGlow + crownZone * crownTint * .72 + archNeon + vertNeon;

        // 深蓝玄铁拉丝窗棂框架（明确压暗金属龙骨，凸显玻璃通透与现代幕墙结构感）
        float mullionRim = pow(max(1e-4, dot(n, normalize(vec3(.55, .42, .72)))), 12.) * .26
                         + pow(max(1e-4, dot(n, normalize(vec3(-.78, .22, -.58)))), 10.) * .20;
        vec3 trim = vec3(.014, .028, .058) + env * (.22 + .36 * gloss * gloss)
                  + vec3(.12, .42, .68) * mullionRim + (archNeon + vertNeon) * .42;

        vec2 edge = .5 - abs(fract(panels) - .5);
        vec2 aa = max(.5 * fwidth(panels), vec2(.001));
        vec2 frame = 1. - smoothstep(.042 - aa, .042 + aa, edge);
        float seam = max(frame.x, frame.y) * (1. - smoothstep(.065, .24, max(aa.x, aa.y)));
        vec3 c = mix(glass, trim, max(material.b, seam * .90)) * (.28 + .72 * material.r);
        c *= 1. - .36 * seam;
        // 底部都市峡谷柔和暗蓝漫射
        c += vec3(.03, .05, .13) * exp(-max(0., world.y - 4.) * .12) * glassMask;

        // 触碰扫描能量波
        float level = world.y - wave;
        float scanBand = exp(-level * level * .24);
        float gridPulse = .72 + .28 * sin(panels.x * 6.283 + wave * .8) * sin(panels.y * 3.1415);
        c += mix(vec3(.08, 1.05, 1.55), vec3(1.30, .78, .26), smoothstep(-2.0, 2.5, level)) * scanBand * gridPulse;
        gl_FragColor = vec4(c, 1.);
        ${output}
      }
    `
  }));
  shell.name = '弧面幕墙';
  return shell;
}

// The envelope already supplies evenly spaced contours. Sweep a tube
// through their actual samples so each rib lands on its floor datum.
function contourTube(points, radius, sides) {
  const last = points.length - 1, stride = sides + 1;
  const closed = points[0].distanceToSquared(points[last]) < 1e-6;
  const axis = closed ? V(0,1,0) : V(0,0,1);
  const tangent = V(0,0,0), u = V(0,0,0), v = V(0,0,0);
  const vertices = new Float32Array(points.length * stride * 3);
  const normals = new Float32Array(vertices.length);
  const uv = new Float32Array(points.length * stride * 2);
  const index = new Uint16Array(last * sides * 6);
  let offset = 0;
  for (let i = 0; i <= last; i++) {
    const prev = i ? points[i-1] : points[closed ? last-1 : 0];
    const next = i < last ? points[i+1] : points[closed ? 1 : last];
    tangent.subVectors(next, prev).normalize();
    u.crossVectors(axis, tangent).normalize();
    v.crossVectors(tangent, u);
    const p = points[i];
    for (let j = 0; j <= sides; j++) {
      const k = i * stride + j, a = j * TAU / sides;
      const c = cos(a), s = sin(a);
      const nx = u.x*c+v.x*s, ny = u.y*c+v.y*s, nz = u.z*c+v.z*s;
      normals[3*k] = nx;
      normals[3*k+1] = ny;
      normals[3*k+2] = nz;
      vertices[3*k] = p.x + radius*nx;
      vertices[3*k+1] = p.y + radius*ny;
      vertices[3*k+2] = p.z + radius*nz;
      uv[2*k] = i / last * 6;
      uv[2*k+1] = j / sides;
      if (i < last && j < sides) {
        index[offset++] = k;
        index[offset++] = k + 1;
        index[offset++] = k + stride;
        index[offset++] = k + stride;
        index[offset++] = k + 1;
        index[offset++] = k + stride + 1;
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(vertices,3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals,3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv,2));
  geo.setIndex(new THREE.BufferAttribute(index,1));
  return geo;
}

// Paint each part before merging. Opaque fittings and luminous inlays each
// become one mesh, so extra rails or ribs don't add draw calls.
function fittings(trimMaps = null, economy = false, envMap = null) {
  const metal = [], lamps = [];
  function put(geometry, color, lit = false) {
    const data = new Float32Array(geometry.attributes.position.count * 3);
    const paint = new THREE.Color(color).multiplyScalar(lit ? 2.15 : 1);
    for (let i = 0; i < data.length; i += 3) paint.toArray(data, i);
    geometry.setAttribute('color', new THREE.BufferAttribute(data, 3));
    (lit ? lamps : metal).push(geometry);
  }
  function rod(from, to, radius, color, lit = false, tip = radius) {
    const delta = to.clone().sub(from), center = from.clone().lerp(to, .5);
    const tube = new THREE.CylinderGeometry(tip, radius, delta.length(), economy ? 6 : 8);
    tube.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), delta.normalize()));
    put(tube.translate(...center), color, lit);
  }
  function arc(points, radius, color, lit = false) {
    put(contourTube(points, radius, economy || lit ? 4 : 6), color, lit);
  }
  function box(size, point, color, lit = false, yaw = 0) {
    put(new THREE.BoxGeometry(...size).rotateY(yaw).translate(...point), color, lit);
  }
  function finish() {
    const result = new THREE.Group();
    const metalMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: trimMaps ? .66 : .36,
      metalness: trimMaps ? .76 : .58,
      metalnessMap: trimMaps ? trimMaps.orm : null,
      normalMap: trimMaps ? trimMaps.normal : null,
      normalScale: new THREE.Vector2(0.50, 0.50),
      roughnessMap: trimMaps ? trimMaps.orm : null,
      envMap,
      envMapIntensity: envMap ? 1.45 : 1.0
    });
    const metalGeo = mergeGeometries(metal);
    result.add(
      new THREE.Mesh(metalGeo, metalMat),
      new THREE.Mesh(mergeGeometries(lamps), new THREE.MeshBasicMaterial({ vertexColors: true }))
    );
    return result;
  }
  return { put, rod, arc, box, finish };
}

function* structureSteps(trimMaps, economy, envMap) {
  const { put, rod, arc, box, finish } = fittings(trimMaps, economy, envMap);
  const segments = economy ? 48 : 64;
  const steel = '#8ba0ba', silver = '#cdd9e6', dark = '#243c59';
  const at = ([height, x, rx, rz, tilt], a, gap = 0, rise = 0) =>
    V(x + (rx + gap) * cos(a), height + tilt * cos(a) + rise, -(rz + gap) * sin(a));
  const profile = envelope.profile;
  // Stepped brushed-titanium floor cornices, recessed shadow reveals, and bold cyan/gold neon bands.
  for (const i of [1, 3, 4, 5, 6, 8, 10]) {
    const ring = (gap, rise) => Array.from({ length: segments + 1 }, (_, k) => at(profile[i], k * TAU / segments, gap, rise));
    arc(ring(.05, 0), i === 10 ? .31 : .21, i === 10 ? silver : steel);
    arc(ring(.16, .16), i === 10 ? .13 : .085, silver);
    arc(ring(.06, -.28), .10, dark);
    arc(ring(.25, .08), i === 10 || i === 6 ? .078 : .064, i === 6 || i === 5 || i === 8 ? gold : cyan, true);
  }
  yield;
  // Sweeping helical exoskeleton spines with twin beveled titanium flanges & vibrant cyan/gold neon veins.
  for (let k = 0; k < 4; k++) {
    for (const [offset, radius, color, lit] of [
      [0, .27, steel, false],
      [-.062, .11, silver, false],
      [.078, .13, dark, false],
      [.118, .092, k % 2 === 0 ? cyan : gold, true]
    ]) {
      const run = profile.map((row, i) => {
        const a = k * PI / 2 + offset + .13 + .74 * Math.sin(i * .41 - .8);
        return at(row, a, .18);
      });
      arc(run, radius, color, lit);
    }
    for (const rowIdx of [1, 3, 5, 6, 8]) {
      const a = k * PI / 2 + .13 + .74 * Math.sin(rowIdx * .41 - .8);
      const node = at(profile[rowIdx], a, .22);
      box([.46, .34, .46], node, silver, false, a);
    }
  }
  // Sky-lobby vertical structural fins & lower setback diagonal shear bracing.
  const finCount = economy ? 16 : 24;
  for (let k = 0; k < finCount; k++) {
    const a = k * TAU / finCount;
    const pLow = at(profile[6], a, .13), pHigh = at(profile[8], a, .10);
    rod(pLow, pHigh, .068, silver, false, .052);
    rod(pLow, pLow.clone().add(V(0, .28, 0)), .11, dark);
    rod(pHigh.clone().add(V(0, -.24, 0)), pHigh, .11, dark);
    if (k % 2 === 0) rod(at(profile[4], a, .14), at(profile[5], a + .27, .32), .13, dark);
  }
  // Tiered slanted architectural crown with recessed louver gallery & radial structural ribs.
  const crownAt = (r, a, lift = 0) =>
    V(-3.4 + r * 3.47 * cos(a), 44.10 - 3.6 * r * cos(a) + lift, 2.59 * r * sin(a));
  put(new THREE.CylinderGeometry(1, 1, 1, 48).scale(3.47, .34, 2.58)
    .applyMatrix4(new THREE.Matrix4().makeShear(-3.6 / 3.5, 0, 0, 0, 0, 0))
    .translate(-3.4, 43.92, 0), dark);
  put(new THREE.CylinderGeometry(.62, .74, .52, 32).scale(3.47, 1, 2.58)
    .applyMatrix4(new THREE.Matrix4().makeShear(-3.6 / 3.5, 0, 0, 0, 0, 0))
    .translate(-3.4, 44.14, 0), '#14263d');
  for (const [radius, width, color, lit, lift] of [
    [.96, .16, silver, false, .18],
    [.86, .085, steel, false, .14],
    [.82, .068, cyan, true, .20],
    [.68, .042, white, true, .22],
    [.58, .066, gold, true, .16],
    [.40, .09, silver, false, .08],
    [.32, .052, cyan, true, .12]
  ]) {
    const ring = Array.from({ length: segments + 1 }, (_, i) => crownAt(radius, i * TAU / segments, lift));
    arc(ring, width, color, lit);
  }
  const crownRibs = economy ? 16 : 24;
  for (let i = 0; i < crownRibs; i++) {
    const a = i * TAU / crownRibs;
    rod(crownAt(.42, a, .06), crownAt(.94, a, .16), .055, i % 2 ? steel : silver, false, .044);
  }
  // Multi-tiered communications & lightning spire cluster with cross-arm transponders.
  const spires = [];
  for (const [angle, h] of [[PI, 6.7], [PI - .42, 3.6], [PI + .48, 2.9]]) {
    const root = at(profile[10], angle, -.4, -.6);
    const tip = root.clone().add(V(0, h, 0));
    rod(root, tip, .20, silver, false, .034);
    spires.push([tip.x, tip.y + .34, tip.z]);
    rod(tip, tip.clone().add(V(0, .36, 0)), .075, '#ff5234', true);
    for (let i = 0; i < 4; i++) {
      const base = root.clone().add(V(0, .45 + i * .36, 0));
      rod(base, base.clone().add(V(0, .095, 0)), .25 - i * .03, dark);
    }
    if (h > 5) {
      for (const frac of [.48, .72]) {
        const yBar = root.clone().add(V(0, h * frac, 0));
        const span = frac < .6 ? .68 : .42;
        rod(yBar.clone().add(V(-span, 0, 0)), yBar.clone().add(V(span, 0, 0)), .032, silver);
        rod(yBar.clone().add(V(0, 0, -span)), yBar.clone().add(V(0, 0, span)), .032, silver);
      }
    }
  }

  yield;
  // Cantilever landing apron with sculpted titanium skirt, under-deck girders, and boarding airbridge.
  const atDeck = (x, y, z) => deck.clone().add(V(x, y, z));
  for (const [top, bottom, height, y, color, lit] of [
    [2.1, 1.35, .52, -1.52, dark],
    [3.65, 2.58, .88, -1.08, dark],
    [4.02, 3.60, .34, -.55, steel],
    [4.22, 3.96, .12, -.36, cyan, true],
    [4.26, 4.24, .19, -.21, dark],
    [4.22, 4.26, .12, -.06, '#62798f'],
    [3.48, 3.50, .034, .012, '#1a2f46']
  ]) {
    put(new THREE.CylinderGeometry(top, bottom, height, segments).translate(...atDeck(0, y, 0)), color, lit);
  }
  // Under-deck thrust hub ring & illuminated docking inlay on landing pad.
  for (const [radius, thickness, color] of [
    [3.90, .048, cyan], [3.74, .022, white], [2.74, .062, gold], [2.50, .020, gold], [1.42, .028, cyan]
  ]) {
    const ring = Array.from({ length: segments + 1 }, (_, i) => {
      const a = i * TAU / segments;
      return atDeck(radius * cos(a), .048, radius * sin(a));
    });
    arc(ring, thickness, color, true);
  }
  // Subtle illuminated landing-pad H alignment bars inside central ring.
  box([.12, .03, 1.55], atDeck(-.58, .045, 0), gold, true, .24);
  box([.12, .03, 1.55], atDeck(.58, .045, 0), gold, true, .24);
  box([1.16, .03, .12], atDeck(0, .045, 0), cyan, true, .24);

  // Cantilevered boarding airbridge connecting helipad seamlessly into tower sky-lobby.
  const bridgeDir = V(-1, 0, -.58).normalize();
  const bridgeSide = V(-bridgeDir.z, 0, bridgeDir.x);
  const bStart = atDeck(-3.25, -.05, -1.85);
  const bEnd = atDeck(-6.25, -.05, -3.60);
  const bMid = bStart.clone().lerp(bEnd, .5);
  const bYaw = Math.atan2(bridgeDir.x, bridgeDir.z);
  box([1.72, .22, 3.65], bMid.clone().add(V(0, -.12, 0)), steel, false, bYaw);
  box([1.32, .04, 3.55], bMid.clone().add(V(0, .01, 0)), dark, false, bYaw);
  for (const s of [-1, 1]) {
    const off = bridgeSide.clone().multiplyScalar(s * .78);
    rod(bStart.clone().add(off).add(V(0, .05, 0)), bEnd.clone().add(off).add(V(0, .05, 0)), .034, gold, true);
    rod(bStart.clone().add(off).add(V(0, .58, 0)), bEnd.clone().add(off).add(V(0, .58, 0)), .042, silver);
    rod(bStart.clone().add(off).add(V(0, -.26, 0)), bEnd.clone().add(off).add(V(0, -.26, 0)), .072, dark);
    for (let j = 0; j < 4; j++) {
      const post = bStart.clone().lerp(bEnd, j / 3).add(off);
      rod(post, post.clone().add(V(0, .58, 0)), .032, steel);
    }
  }

  yield;
  for (let i = 0; i < 36; i++) {
    const a = i * TAU / 36;
    box([.08, .035, i % 3 ? .21 : .54], atDeck(3.18 * sin(a), .052, 3.18 * cos(a)), i % 3 ? gold : white, true, a);
    if (i % 3 === 0) {
      const p = atDeck(4.16 * sin(a), 0, 4.16 * cos(a));
      rod(p, p.clone().add(V(0, .25, 0)), .055, white, true);
      // Radial under-deck cantilever stiffening girder from hub to outer rim.
      rod(atDeck(1.55 * sin(a), -1.62, 1.55 * cos(a)), atDeck(3.85 * sin(a), -.56, 3.85 * cos(a)), .105, steel, false, .078);
      rod(atDeck(2.65 * sin(a), -1.38, 2.65 * cos(a)), p, .095, dark);
    }
  }
  // Twin heavy diagonal support trusses anchored cleanly inside tower shell (zero floating bars).
  for (const side of [-1, 1]) {
    const angle = -.64 - side * .47;
    const shoe = at(profile[3], angle, -.28);
    const head = atDeck(.5, -.81, side * 2.31);
    const hinge = shoe.clone().lerp(head, .37);
    const upper = at(profile[4], angle, -.26);
    const tieAnchor = at(profile[5], angle, -.32);
    rod(shoe, head, .50, steel, false, .32);
    rod(shoe, shoe.clone().lerp(head, .15), .64, dark, false, .56);
    rod(upper, hinge, .19, dark);
    rod(upper, head, .23, dark, false, .15);
    rod(hinge, hinge.clone().lerp(head, .09), .54, silver);
    rod(shoe.clone().lerp(head, .66), shoe.clone().lerp(head, .74), .43, silver);
    const offset = V(-.13, .02, side * .28);
    rod(hinge.clone().add(offset), head.clone().add(offset), .062, cyan, true);
    rod(tieAnchor, head, .23, steel);
  }
  rod(atDeck(.45, -.84, -2.25), atDeck(.45, -.84, 2.25), .18, dark);
  yield;
  const result = finish();
  result.add(halos(spires, '#ff5353', 23));
  const rim = Array.from({ length: 12 }, (_, i) => atDeck(4.16 * sin(i * TAU / 12), .26, 4.16 * cos(i * TAU / 12)).toArray());
  result.add(halos(rim, '#56e8ff', 15));
  result.name = '悬挑停机坪与钢结构';
  return result;
}

function shuttle(envMap = null) {
  const { put, rod, box, finish } = fittings(null, false, envMap);
  const hull = '#647f96', dark = '#16283f';
  const pod = (x, y, z, w, h, d, color) =>
    put(new THREE.SphereGeometry(1, 16, 8).scale(w, h, d).translate(x, y, z), color);
  pod(0, 0, 0, .53, .39, 2.03, hull);
  pod(0, -.12, .05, .44, .22, 1.72, dark);
  pod(0, .24, .57, .43, .31, 1.14, dark);
  pod(0, .31, .84, .38, .26, .76, '#155282');
  for (const s of [-1, 1]) {
    const wing = new THREE.Shape();
    wing.moveTo(0, .14);
    wing.lineTo(s * 2.52, -1.47);
    wing.lineTo(s * 2.44, -.83);
    wing.lineTo(s * .24, 1.14);
    wing.closePath();
    const foil = new THREE.ExtrudeGeometry(wing, {
      bevelEnabled: true, depth: .074, bevelSize: .04, bevelThickness: .03, bevelSegments: 1
    }).rotateX(PI / 2);
    foil.setIndex(Array.from({ length: foil.attributes.position.count }, (_, k) => k));
    put(foil, '#4b657d');
    pod(s * 1.35, 0, -.51, .29, .32, 1.13, dark);
    rod(V(s * 1.35, 0, -.83), V(s * 1.35, 0, -1.45), .28, hull, false, .21);
    rod(V(s * 1.35, 0, -1.45), V(s * 1.35, 0, -1.71), .21, cyan, true, .18);
    rod(V(s * 1.35, 0, -1.7), V(s * 1.35, 0, -2.2), .14, '#7ceeff', true, .012);
    rod(V(s * .36, .1, -1.21), V(s * .73, .93, -1.88), .17, dark, false, .045);
    box([.127, .092, .31], V(s * 2.41, .06, -1.07), s > 0 ? cyan : '#ff4655', true);
    rod(V(s * .44, .11, .39), V(s * .09, .05, 1.88), .05, gold, true);
  }
  const jet = finish();
  jet.add(halos([[-1.35, 0, -2.08], [1.35, 0, -2.08]], cyan, 13));
  jet.name = '垂直起降穿梭机';
  return jet;
}

function buildBeacon() {
  const light = new THREE.ShaderMaterial({
    uniforms: { energy: { value: 0 }, uTime: { value: 0 } },
    transparent: true, side: THREE.DoubleSide, depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      varying vec2 st;
      varying vec3 vNormal;
      varying vec3 vWorld;
      void main() {
        st = uv;
        vec4 wp = modelMatrix * vec4(position, 1.);
        vWorld = wp.xyz;
        vNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float energy;
      uniform float uTime;
      varying vec2 st;
      varying vec3 vNormal;
      varying vec3 vWorld;
      void main() {
        vec3 v = normalize(cameraPosition - vWorld);
        float softEdge = pow(max(1e-4, abs(dot(normalize(vNormal), v))), 1.35);
        float fade = pow(max(1e-4, 1. - st.y), 2.4) * smoothstep(0., .08, st.y);
        float wisps = .76 + .24 * sin(st.x * 25.13 + uTime * .9) * cos(st.y * 9.0 - uTime * 1.4);
        vec3 col = mix(vec3(.12, .72, 1.0), vec3(.65, .92, 1.0), energy * .45);
        gl_FragColor = vec4(col, fade * softEdge * wisps * (.15 + .55 * energy));
        ${output}
      }
    `
  });
  const beacon = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 3.72, 8.5, 40, 1, true), light);
  beacon.position.copy(deck).y += 4.2;
  beacon.renderOrder = 6;
  return beacon;
}

function buildVolumetricFog(portalEnergy, economy) {
  const fogGroup = new THREE.Group();
  fogGroup.name = '体积光雾';

  // Soft Fresnel-faded architectural volumetric light shafts rising around crown & sky-lobby.
  const shaftMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, portalEnergy },
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vWorld;
      varying vec3 vNormal;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        vNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float portalEnergy;
      varying vec2 vUv;
      varying vec3 vWorld;
      varying vec3 vNormal;
      void main() {
        vec3 viewDir = normalize(cameraPosition - vWorld);
        float edge = pow(max(1e-4, abs(dot(normalize(vNormal), viewDir))), 1.75);
        float vert = smoothstep(0.0, 0.22, vUv.y) * pow(max(1e-4, 1.0 - vUv.y), 1.85);
        float rays = 0.62 + 0.38 * sin(vUv.x * 37.699 + uTime * 0.25) * cos(vUv.x * 18.85 - vUv.y * 5.0 + uTime * 0.18);
        vec3 cool = vec3(0.06, 0.72, 1.05);
        vec3 warm = vec3(1.05, 0.56, 0.14);
        vec3 col = mix(cool, warm, smoothstep(-0.35, 0.55, -vWorld.x * 0.08) * 0.48 + portalEnergy * 0.22);
        float alpha = edge * vert * rays * (0.19 + 0.22 * portalEnergy);
        gl_FragColor = vec4(col, alpha);
        ${output}
      }
    `
  });
  const seg = economy ? 24 : 36;
  const crownShaft = new THREE.CylinderGeometry(5.6, 3.1, 15.0, seg, 1, true);
  crownShaft.translate(-3.1, 50.2, 0.0);
  const lobbyGlow = new THREE.CylinderGeometry(7.9, 6.9, 10.5, seg, 1, true);
  lobbyGlow.translate(-1.3, 33.8, 0.0);
  const shaftsMesh = new THREE.Mesh(mergeGeometries([crownShaft, lobbyGlow]), shaftMat);
  crownShaft.dispose();
  lobbyGlow.dispose();
  shaftsMesh.renderOrder = 6;
  fogGroup.add(shaftsMesh);

  // 克制的深蓝靛紫都市夜雾（不再使用粉红暮色圆柱雾罩洗淡楼群）
  const canyonMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, portalEnergy },
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vWorld;
      varying vec3 vNormal;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        vNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float portalEnergy;
      varying vec2 vUv;
      varying vec3 vWorld;
      varying vec3 vNormal;
      void main() {
        vec3 viewDir = normalize(cameraPosition - vWorld);
        float edge = smoothstep(0.08, 0.58, abs(dot(normalize(vNormal), viewDir)));
        float vBand = smoothstep(0.0, 0.28, vUv.y) * pow(max(1e-4, 1.0 - vUv.y), 1.8);
        float drift = 0.60 + 0.24 * sin(vUv.x * 18.85 + uTime * 0.14) + 0.16 * cos(vUv.x * 37.7 - uTime * 0.21 + vUv.y * 4.0);
        float neonSide = smoothstep(-28.0, 32.0, -vWorld.x);
        vec3 mistCol = mix(vec3(0.025, 0.095, 0.27), vec3(0.115, 0.055, 0.26), neonSide * 0.68);
        mistCol += vec3(0.04, 0.18, 0.34) * (1.0 - vUv.y) * 0.65;
        mistCol += mix(vec3(0.05, 0.42, 0.62), vec3(0.52, 0.28, 0.08), neonSide) * portalEnergy * 0.38;
        float alpha = edge * vBand * drift * 0.14;
        gl_FragColor = vec4(mistCol, alpha);
        ${output}
      }
    `
  });
  const innerMist = new THREE.CylinderGeometry(24, 21, 22, seg, 1, true);
  innerMist.translate(0, 12.5, 0);
  const outerMist = new THREE.CylinderGeometry(48, 44, 28, seg, 1, true);
  outerMist.translate(0, 16.5, 0);
  const mistMesh = new THREE.Mesh(mergeGeometries([innerMist, outerMist]), canyonMat);
  innerMist.dispose();
  outerMist.dispose();
  mistMesh.renderOrder = 5;
  fogGroup.add(mistMesh);

  return {
    group: fogGroup,
    update(t) {
      shaftMat.uniforms.uTime.value = t;
      canyonMat.uniforms.uTime.value = t;
    }
  };
}

/**
 * 原创金/青双色发光传送环群 + 交叠双环隧道 + 等离子体星屑 + 地球大气弧线光带
 * 全部复用 Blender 烘焙的 portal-plasma.webp / portal-ring-normal.webp / portal-ring-orm.webp，
 * 16 枚传送环合为单个 InstancedMesh（1 DrawCall），兼顾桌面与手机帧率。
 */
function buildPortalSwarm(random, economy, pScale = 1) {
  const swarmGroup = new THREE.Group();
  swarmGroup.name = '金青传送环群';

  // Rings stay dormant until touch. Keep their textures off the initial
  // request queue, including when the tower is built in the background.
  const warmAt = performance.now() + 1600;
  const placeholder = new THREE.Texture();

  // 构造双层复合体积环片：宽幅平面光环 + 微凸斜向能量光罩，确保正视与侧视均饱满立体
  const segU = economy ? 48 : 64;
  const ringBand = (rInner, rOuter, zLift) => {
    const pos = [], norm = [], uv = [], idx = [];
    for (let i = 0; i <= segU; i++) {
      const u = i / segU;
      const a = u * TAU;
      const ca = cos(a), sa = sin(a);
      // 截面 3 圈：内缘(0) -> 亮芯中脊(0.5) -> 外散光雾缘(1)
      const rads = [rInner, (rInner + rOuter) * 0.5, rOuter];
      const zs = [0, zLift, -zLift * 0.45];
      for (let j = 0; j < 3; j++) {
        pos.push(ca * rads[j], sa * rads[j], zs[j]);
        norm.push(ca * 0.25, sa * 0.25, 0.968);
        uv.push(u, j * 0.5);
      }
    }
    for (let i = 0; i < segU; i++) {
      for (let j = 0; j < 2; j++) {
        const a = i * 3 + j;
        const b = a + 3;
        const c = a + 1;
        const d = b + 1;
        idx.push(a, b, c, b, d, c);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    return g;
  };

  // 纤细锐利光环 + 柔和饱和外晕（外径 1.26，避免过厚成大白圈）
  const flatBand = ringBand(0.76, 1.26, 0.025);
  const rimBand = (() => {
    const pos = [], norm = [], uv = [], idx = [];
    for (let i = 0; i <= segU; i++) {
      const u = i / segU;
      const a = u * TAU;
      const ca = cos(a), sa = sin(a);
      const halfD = 0.095;
      const zs = [-halfD, 0, halfD];
      const rs = [0.985, 1.01, 0.985];
      for (let j = 0; j < 3; j++) {
        pos.push(ca * rs[j], sa * rs[j], zs[j]);
        norm.push(ca, sa, 0);
        uv.push(u, j * 0.5);
      }
    }
    for (let i = 0; i < segU; i++) {
      for (let j = 0; j < 2; j++) {
        const a = i * 3 + j;
        const b = a + 3;
        const c = a + 1;
        const d = b + 1;
        idx.push(a, b, c, b, d, c);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    return g;
  })();

  const ringGeom = mergeGeometries([flatBand, rimBand]);
  flatBand.dispose();
  rimBand.dispose();

  // 16 枚环编排（三幕节奏分明，一金一青高饱和交替）：
  //  0..9  : 苍穹水平环冠群（10 枚悬于高空云海之上，呈大圆列阵依次点燃扩张）
  // 10..15 : 交叠双环隧道群（左簇炽金为主、右簇电青为主，镜头穿环推进）
  const RING_COUNT = 16;
  const specs = [];
  for (let i = 0; i < 10; i++) {
    const ang = (i / 10) * TAU + 0.25;
    const orbitR = 11.2 + (i % 2) * 3.2;
    specs.push({
      kind: 'crown',
      pos: V(0.6 + cos(ang) * orbitR, 49.0 + sin(i * 1.7) * 2.6, -3.0 + sin(ang) * orbitR * 0.65),
      rot: new THREE.Euler(PI * 0.47 + sin(ang) * 0.12, ang * 0.25, cos(ang) * 0.14),
      targetRadius: 3.4 + (i % 3) * 1.1,
      delay: 0.01 + (i % 5) * 0.028,
      phase: i * 0.72,
      colorBias: (i % 2 === 0 ? 1.0 : -1.0),
      spin: (i % 2 === 0 ? 1 : -1) * (0.42 + (i % 3) * 0.12)
    });
  }
  const tunnelConfigs = [
    // 左侧炽金主环簇
    { pos: V(-4.8, 37.6, 11.4), rot: new THREE.Euler(0.08, 0.26, 0.12), r: 6.2, delay: 0.16, bias: 1.0, spin: 0.56 },
    { pos: V(-2.8, 37.2, 8.4),  rot: new THREE.Euler(-0.06, 0.18, -0.18), r: 4.8, delay: 0.21, bias: -1.0, spin: -0.48 },
    { pos: V(-5.6, 36.8, 14.4), rot: new THREE.Euler(0.14, 0.32, 0.06), r: 7.4, delay: 0.25, bias: 1.0, spin: 0.42 },
    // 右侧电青主环簇
    { pos: V(7.2, 37.2, 11.0),  rot: new THREE.Euler(-0.06, -0.22, -0.12), r: 6.4, delay: 0.18, bias: -1.0, spin: -0.54 },
    { pos: V(5.2, 37.0, 8.0),   rot: new THREE.Euler(0.10, -0.16, 0.18), r: 5.0, delay: 0.23, bias: 1.0, spin: 0.46 },
    { pos: V(8.4, 36.6, 14.0),  rot: new THREE.Euler(-0.12, -0.28, -0.06), r: 7.6, delay: 0.27, bias: -1.0, spin: -0.40 }
  ];
  tunnelConfigs.forEach((tc, idx) => {
    specs.push({
      kind: 'tunnel',
      pos: tc.pos,
      rot: tc.rot,
      targetRadius: tc.r,
      delay: tc.delay,
      phase: 3.1 + idx * 1.07,
      colorBias: tc.bias,
      spin: tc.spin
    });
  });

  // 每实例静态参数 (phase, colorBias, spin, groupFlag) + 每帧动态显隐/扩张强度 aState (alpha, grow, sparkBoost)
  const metaArr = new Float32Array(RING_COUNT * 4);
  const stateArr = new Float32Array(RING_COUNT * 3);
  for (let i = 0; i < RING_COUNT; i++) {
    const s = specs[i];
    metaArr[i * 4] = s.phase;
    metaArr[i * 4 + 1] = s.colorBias;
    metaArr[i * 4 + 2] = s.spin;
    metaArr[i * 4 + 3] = s.kind === 'tunnel' ? 1.0 : 0.0;
  }
  const metaAttr = new THREE.InstancedBufferAttribute(metaArr, 4);
  const stateAttr = new THREE.InstancedBufferAttribute(stateArr, 3);
  stateAttr.setUsage(THREE.DynamicDrawUsage);
  ringGeom.setAttribute('aMeta', metaAttr);
  ringGeom.setAttribute('aState', stateAttr);

  const ringMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPlasma: { value: placeholder },
      uNormal: { value: placeholder },
      uOrm: { value: placeholder }
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute vec4 aMeta;
      attribute vec3 aState;
      varying vec2 vUv;
      varying vec4 vMeta;
      varying vec3 vState;
      varying vec3 vWorldPos;
      varying vec3 vWorldNorm;
      void main() {
        vUv = uv;
        vMeta = aMeta;
        vState = aState;
        vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNorm = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform sampler2D uPlasma;
      uniform sampler2D uNormal;
      uniform sampler2D uOrm;
      varying vec2 vUv;
      varying vec4 vMeta;
      varying vec3 vState;
      varying vec3 vWorldPos;
      varying vec3 vWorldNorm;

      void main() {
        float alpha = vState.x;
        if (alpha <= 0.002) discard;

        float phase = vMeta.x;
        float bias = vMeta.y;
        float spin = vMeta.z;

        // 沿环周双向流淌采样 Blender 烘焙等离子体贴图：剥离贴图白底(p.b)，提取纯净炽焰与丝缕能量，彻底杜绝白圈泛白！
        vec2 uv1 = vec2(fract(vUv.x * 2.0 + uTime * spin * 0.24 + phase * 0.16), vUv.y);
        vec2 uv2 = vec2(fract(vUv.x * 3.0 - uTime * spin * 0.18 + phase * 0.37), clamp(1.0 - vUv.y, 0.0, 1.0));
        vec4 p1 = texture2D(uPlasma, uv1);
        vec4 p2 = texture2D(uPlasma, uv2);
        float wave1 = clamp(max(p1.r, p1.g) - p1.b * 0.88, 0.0, 1.0);
        float wave2 = clamp(max(p2.r, p2.g) - p2.b * 0.88, 0.0, 1.0);
        float hot1 = clamp(p1.r - p1.b * 0.90, 0.0, 1.0);
        float mistTex = clamp((p1.g - p1.b * 0.85) * 0.65 + (p2.g - p2.b * 0.85) * 0.55 + 0.24, 0.0, 1.0);

        // Blender 烘焙导流槽法线与 ORM 赋予环芯细腻高光层次
        vec2 cUv = vec2(fract(vUv.x * 6.0 + uTime * spin * 0.12), vUv.y);
        vec3 nTex = texture2D(uNormal, cUv).rgb * 2.0 - 1.0;
        vec3 ormTex = texture2D(uOrm, cUv).rgb;
        float conduitSheen = clamp(0.74 + 0.40 * nTex.x + 0.28 * (1.0 - ormTex.g), 0.48, 1.28);

        // 纯正高饱和一金一青双色传送环（严格限制互补通道与峰值能量，在 ACESFilmic 与 AdditiveBlending 下绝对不漂白！）
        float isGold = smoothstep(-0.15, 0.15, bias);
        float flowWave = 0.5 + 0.5 * sin(vUv.x * 18.84955 + phase + uTime * spin * 1.45);
        float streakWave = 0.5 + 0.5 * cos(vUv.x * 37.69911 - uTime * spin * 1.9 + phase * 1.7);

        // 炽金环：纯熔金橙外晕 -> 饱和金黄中脊 -> 炽金核心（B=0.00..0.03，绝不发白）
        vec3 goldHalo = vec3(0.92, 0.24, 0.00);
        vec3 goldBody = vec3(1.00, 0.44, 0.00);
        vec3 goldCore = vec3(1.00, 0.68, 0.03);
        // 电青环：深电蓝外晕 -> 饱和电青中脊 -> 霓虹青核（R=0.00..0.03，绝不发白）
        vec3 cyanHalo = vec3(0.00, 0.26, 0.92);
        vec3 cyanBody = vec3(0.00, 0.64, 1.00);
        vec3 cyanCore = vec3(0.03, 0.88, 1.00);

        vec3 colHalo = mix(cyanHalo, goldHalo, isGold);
        vec3 colBody = mix(cyanBody, goldBody, isGold);
        vec3 colCore = mix(cyanCore, goldCore, isGold);

        // 纤细炽热主环芯 + 细腻等离子丝缕 + 柔和透亮饱和外晕
        float distMid = abs(vUv.y - 0.5) * 2.0;
        float footprint = min(.26, fwidth(vUv.y));
        float razorCore = exp(-distMid * distMid / (.010 + footprint * footprint));
        float phaseU = vUv.x * 32. - uTime * spin + phase;
        float gap = abs(fract(phaseU) - .5);
        float vanes = (1. - smoothstep(.33, .46, gap)) * (1. - smoothstep(.15, .52, fwidth(phaseU)));
        float rail = .52 * vanes * exp(-abs(vUv.y - .32) / (.022 + footprint * .22));
        float midFilament = exp(-distMid * distMid * 11.5);
        float outerHalo = exp(-distMid * distMid * 2.6) * (1.0 - smoothstep(0.62, 1.0, distMid));

        float filaments = (0.40 + 0.70 * max(wave1, wave2 * 0.85)) * (0.74 + 0.26 * flowWave) * midFilament;
        float haloGlow = (0.58 + 0.42 * mistTex) * outerHalo;
        float sparks = (hot1 * 0.65 + wave1 * wave2 * 0.72 + streakWave * 0.28) * (0.42 + 0.58 * vState.z) * midFilament;

        vec3 Vdir = normalize(cameraPosition - vWorldPos);
        float viewFacing = 0.74 + 0.26 * abs(dot(normalize(vWorldNorm), Vdir));

        vec3 color = colHalo * haloGlow * 0.62
                   + colBody * (filaments * 0.64 * conduitSheen + rail * 0.52)
                   + colCore * (razorCore * (0.58 + 0.24 * hot1) + sparks * 0.38);
        color *= viewFacing * (0.78 + 0.22 * vState.y);

        float finalAlpha = clamp((outerHalo * 0.42 + filaments * 0.52 + razorCore * 0.82 + rail * 0.46 + sparks * 0.30) * alpha, 0.0, 0.90);
        gl_FragColor = vec4(color, finalAlpha);
        ${output}
      }
    `
  });

  const ringsMesh = new THREE.InstancedMesh(ringGeom, ringMat, RING_COUNT);
  ringsMesh.name = '金青传送环实例群';
  // Cover the full expansion, including when first picked in the idle state.
  ringsMesh.boundingSphere = new THREE.Sphere(V(0,44,2), 38);
  ringsMesh.frustumCulled = false;
  ringsMesh.renderOrder = 7;
  swarmGroup.add(ringsMesh);

  // 常驻待机金青双色主传送环（外环纯炽金 + 内环纯电青，清晰错落交叠于塔冠后上方，绝不穿塔尖与飞行器，
  // 严格保持 ringsMesh 16 枚爆发环待机 aState=0 契约）
  const ambientGeom = ringGeom.clone();
  const ambMeta = new Float32Array(2 * 4);
  const ambState = new Float32Array(2 * 3);
  ambMeta.set([0.45, 1.0, 0.30, 1.0, 2.85, -1.0, -0.26, 1.0]);
  ambState.set([0.92, 0.94, 0.58, 0.90, 0.92, 0.58]);
  ambientGeom.setAttribute('aMeta', new THREE.InstancedBufferAttribute(ambMeta, 4));
  const ambStateAttr = new THREE.InstancedBufferAttribute(ambState, 3);
  ambientGeom.setAttribute('aState', ambStateAttr);
  const ambientRings = new THREE.InstancedMesh(ambientGeom, ringMat, 2);
  ambientRings.name = '常驻主传送环';
  ambientRings.frustumCulled = false;
  ambientRings.renderOrder = 7;
  const ambDummy = new THREE.Object3D();
  const ambSpecs = [
    { pos: V(-1.6, 46.8, -5.6), rot: new THREE.Euler(0.22, 0.24, 0.12), r: 10.2, spin: 0.20 },
    { pos: V(3.0, 42.2, -2.6),  rot: new THREE.Euler(0.16, -0.24, -0.16), r: 8.0, spin: -0.17 }
  ];
  ambSpecs.forEach((sp, i) => {
    ambDummy.position.copy(sp.pos);
    ambDummy.rotation.copy(sp.rot);
    ambDummy.scale.setScalar(sp.r);
    ambDummy.updateMatrix();
    ambientRings.setMatrixAt(i, ambDummy.matrix);
  });
  ambientRings.instanceMatrix.needsUpdate = true;
  const ambientGroup = new THREE.Group();
  ambientGroup.name = '常驻传送环组';
  ambientGroup.add(ambientRings);

  // 常驻待机金青传送环游离星芒粒子（待机即环绕两枚主传送环飞溅，1 DrawCall）
  const ambSparkCount = Math.max(48, Math.round((economy ? 72 : 128) * pScale));
  const ambSparkPos = new Float32Array(ambSparkCount * 3);
  const ambSparkMeta = new Float32Array(ambSparkCount * 4);
  for (let i = 0; i < ambSparkCount; i++) {
    ambSparkMeta[i * 4] = i % 2;
    ambSparkMeta[i * 4 + 1] = random() * TAU;
    ambSparkMeta[i * 4 + 2] = 0.88 + random() * 0.34;
    ambSparkMeta[i * 4 + 3] = i % 2 === 0 ? 1.0 : 0.0;
  }
  const ambSparkGeo = new THREE.BufferGeometry();
  ambSparkGeo.setAttribute('position', new THREE.BufferAttribute(ambSparkPos, 3));
  ambSparkGeo.setAttribute('aColorMix', new THREE.BufferAttribute(
    Float32Array.from({ length: ambSparkCount }, (_, i) => ambSparkMeta[i * 4 + 3]), 1
  ));
  const ambSparkMat = new THREE.ShaderMaterial({
    uniforms: { uOpacity: { value: 0.78 } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute float aColorMix;
      varying float vMix;
      void main() {
        vMix = aColorMix;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(150.0 / max(4.0, -mv.z), 2.2, 8.5);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying float vMix;
      void main() {
        if (uOpacity <= 0.004) discard;
        float r = length(gl_PointCoord - 0.5);
        float glow = exp(-r * r * 24.0) * (1.0 - smoothstep(0.32, 0.5, r));
        vec3 col = mix(vec3(0.0, 0.84, 1.0), vec3(1.0, 0.54, 0.04), vMix);
        gl_FragColor = vec4(col * 1.45, glow * uOpacity);
        ${output}
      }
    `
  });
  const ambSparksPoints = new THREE.Points(ambSparkGeo, ambSparkMat);
  ambSparksPoints.name = '常驻传送环星芒';
  ambSparksPoints.frustumCulled = false;
  ambSparksPoints.renderOrder = 8;
  ambientGroup.add(ambSparksPoints);

  // 传送环群伴随的炽金/电青能量火星与气雾微粒（1 DrawCall）
  const sparkCount = Math.max(96, Math.round((economy ? 160 : 280) * pScale));
  const sparkPos = new Float32Array(sparkCount * 3);
  const sparkMeta = new Float32Array(sparkCount * 4); // (ringIdx, angle, radialOff, goldMix)
  for (let i = 0; i < sparkCount; i++) {
    const rIdx = i % RING_COUNT;
    sparkMeta[i * 4] = rIdx;
    sparkMeta[i * 4 + 1] = random() * TAU;
    sparkMeta[i * 4 + 2] = 0.86 + random() * 0.34;
    sparkMeta[i * 4 + 3] = random();
  }
  const sparkGeo = new THREE.BufferGeometry();
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
  sparkGeo.setAttribute('aColorMix', new THREE.BufferAttribute(
    Float32Array.from({ length: sparkCount }, (_, i) => sparkMeta[i * 4 + 3]), 1
  ));
  const sparkMat = new THREE.ShaderMaterial({
    uniforms: { uOpacity: { value: 0 } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute float aColorMix;
      varying float vMix;
      void main() {
        vMix = aColorMix;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(160.0 / max(4.0, -mv.z), 2.0, 8.5);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying float vMix;
      void main() {
        if (uOpacity <= 0.004) discard;
        float r = length(gl_PointCoord - 0.5);
        float glow = exp(-r * r * 26.0) * (1.0 - smoothstep(0.32, 0.5, r));
        vec3 col = mix(vec3(0.22, 0.92, 1.0), vec3(1.0, 0.76, 0.34), vMix);
        gl_FragColor = vec4(col * 1.45, glow * uOpacity);
        ${output}
      }
    `
  });
  const sparksPoints = new THREE.Points(sparkGeo, sparkMat);
  sparksPoints.name = '传送环粒子流';
  sparksPoints.frustumCulled = false;
  sparksPoints.renderOrder = 8;
  swarmGroup.add(sparksPoints);

  // 地球弧线大气光带（拉远阶段在高空云海之上浮现出深邃弧形蓝光地平线，用局部极坐标精确计算弧光）
  const arcGeo = new THREE.RingGeometry(86, 94, 72, 2, PI * 0.16, PI * 0.68);
  const arcMat = new THREE.ShaderMaterial({
    uniforms: { uIntensity: { value: 0 } },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      varying vec3 vLocal;
      void main() {
        vLocal = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uIntensity;
      varying vec3 vLocal;
      void main() {
        if (uIntensity <= 0.005) discard;
        float r = length(vLocal.xy);
        float rn = clamp((r - 86.0) / 8.0, 0.0, 1.0);
        float ang = atan(vLocal.y, vLocal.x);
        float an = clamp((ang - 0.50265) / 2.13628, 0.0, 1.0);
        float rd = (rn - 0.52) * 3.8;
        float radial = exp(-rd * rd);
        float span = sin(an * 3.14159265);
        vec3 col = mix(vec3(0.08, 0.55, 1.0), vec3(0.58, 0.90, 1.0), radial * 0.65);
        float a = radial * pow(max(1e-4, span), 0.55) * uIntensity * 0.92;
        gl_FragColor = vec4(col * 0.92, a);
        ${output}
      }
    `
  });
  const horizonArc = new THREE.Mesh(arcGeo, arcMat);
  horizonArc.name = '地球弧线大气光环';
  horizonArc.position.set(1.2, -32, -84);
  horizonArc.rotation.x = 0.06;
  horizonArc.renderOrder = 7;
  swarmGroup.add(horizonArc);

  const dummy = new THREE.Object3D();
  const localPt = new THREE.Vector3();
  const sparkMatrix = new THREE.Matrix4();
  const dormant = { portalEnergy: 0, horizonLift: 0 };

  let ambTick = 0;
  function update(t, active, u, stride = 1) {
    const maps = ringMat.uniforms;
    if (maps.uPlasma.value === placeholder) {
      maps.uPlasma.value = loadTowerMap('portal-plasma.webp', '#99330e');
      maps.uNormal.value = loadTowerMap('portal-ring-normal.webp', '#8080ff');
      maps.uOrm.value = loadTowerMap('portal-ring-orm.webp', '#ff65c0');
    }
    ringMat.uniforms.uTime.value = t + (active ? u * 3.2 : 0);
    // 常驻主环随时间缓旋呼吸；帧预算吃紧且非触碰态按 stride 降频更新实例矩阵，着色器动画仍每帧顺滑。
    const step = active ? 1 : Math.max(1, stride | 0);
    if (ambTick === 0 || active || (ambTick % step === 0)) {
      const ambFade = active ? (1 - 0.65 * smoothstep(0.08, 0.28, u) * (1 - smoothstep(0.80, 1.0, u))) : 1.0;
      for (let i = 0; i < ambSpecs.length; i++) {
        const sp = ambSpecs[i];
        ambDummy.position.set(sp.pos.x, sp.pos.y + sin(t * 0.8 + i * 2.1) * 0.25, sp.pos.z);
        ambDummy.rotation.set(sp.rot.x + sin(t * 0.35 + i) * 0.04, sp.rot.y + cos(t * 0.28 + i) * 0.06, sp.rot.z + t * sp.spin);
        ambDummy.scale.setScalar(sp.r * (1 + 0.03 * sin(t * 0.9 + i * 1.7)));
        ambDummy.updateMatrix();
        ambientRings.setMatrixAt(i, ambDummy.matrix);
        ambState[i * 3] = (i === 0 ? 0.92 : 0.88) * ambFade;
      }
      ambientRings.instanceMatrix.needsUpdate = true;
      ambStateAttr.needsUpdate = true;
      ambSparkMat.uniforms.uOpacity.value = 0.78 * ambFade;
      const ambPosAttr = ambSparkGeo.attributes.position;
      for (let i = 0; i < ambSparkCount; i++) {
        const rIdx = ambSparkMeta[i * 4] | 0;
        const baseAng = ambSparkMeta[i * 4 + 1];
        const rOff = ambSparkMeta[i * 4 + 2];
        const ang = baseAng + t * ambSpecs[rIdx].spin * 2.2;
        localPt.set(cos(ang) * rOff, sin(ang) * rOff, sin(ang * 3 + t * 2.0) * 0.14);
        ambientRings.getMatrixAt(rIdx, sparkMatrix);
        localPt.applyMatrix4(sparkMatrix);
        ambPosAttr.setXYZ(i, localPt.x, localPt.y, localPt.z);
      }
      ambPosAttr.needsUpdate = true;
    }
    ambTick++;
    if (!active && !swarmGroup.visible) return dormant;
    swarmGroup.visible = active;

    // 平时静谧仅留极微弱高空星芒暗示，触碰后完整演绎「生成→扩张→双环交叠隧道→拉远消散」
    const fadeOut = active ? (1 - smoothstep(0.84, 1.0, u)) : 0;
    const tunnelPhase = active ? smoothstep(0.14, 0.42, u) * (1 - smoothstep(0.82, 0.99, u)) : 0;
    const pullBackPhase = active ? smoothstep(0.58, 0.80, u) * (1 - smoothstep(0.90, 1.0, u)) : 0;

    for (let i = 0; i < RING_COUNT; i++) {
      const s = specs[i];
      if (!active) {
        dummy.position.copy(s.pos);
        dummy.scale.setScalar(0.0001);
        dummy.updateMatrix();
        ringsMesh.setMatrixAt(i, dummy.matrix);
        stateArr[i * 3] = 0;
        stateArr[i * 3 + 1] = 0;
        stateArr[i * 3 + 2] = 0;
        continue;
      }

      const localU = clamp((u - s.delay) / Math.max(0.12, 0.36 - s.delay * 0.25), 0, 1);
      const easeOut = 1 - Math.pow(1 - localU, 3);
      // 扩张过冲弹性 + 拉远阶段轻微收束聚拢成双环光核
      const overshoot = 1 + 0.14 * sin(localU * PI);
      const shrinkTail = 1 - 0.18 * pullBackPhase;
      const radius = Math.max(0.05, s.targetRadius * easeOut * overshoot * shrinkTail);

      dummy.position.copy(s.pos);
      if (s.kind === 'crown') {
        // 苍穹环群在扩张后向双环隧道缓缓倾转靠拢，呼应参考视频转场
        const tiltInto = smoothstep(0.28, 0.62, u);
        dummy.position.y += sin(t * 1.4 + s.phase) * 0.35 - tiltInto * 3.6;
        dummy.rotation.set(
          s.rot.x * (1 - tiltInto * 0.42),
          s.rot.y + u * s.spin * 0.65,
          s.rot.z + sin(u * PI + s.phase) * 0.16
        );
      } else {
        // 双环隧道随推进微微呼吸交错，保持清晰双环立体纵深
        const breathe = sin(u * PI * 2 + s.phase) * 0.45;
        dummy.position.z += breathe;
        dummy.rotation.set(
          s.rot.x + sin(u * PI + s.phase) * 0.08,
          s.rot.y + cos(u * PI + s.phase) * 0.10,
          s.rot.z + u * s.spin * 0.9
        );
      }
      dummy.scale.set(radius, radius, radius);
      dummy.updateMatrix();
      ringsMesh.setMatrixAt(i, dummy.matrix);

      const appear = smoothstep(0.0, 0.16, localU);
      // 苍穹环冠在第一幕最耀眼，进入双环隧道中后段自然柔和退隐，突出双环隧道主体层次
      const crownStage = s.kind === 'crown' ? (1.0 - 0.72 * smoothstep(0.38, 0.64, u)) : 1.0;
      const alpha = (s.kind === 'tunnel' ? 0.92 : 0.74) * appear * crownStage * fadeOut;
      stateArr[i * 3] = alpha;
      stateArr[i * 3 + 1] = easeOut;
      stateArr[i * 3 + 2] = tunnelPhase;
    }

    ringsMesh.instanceMatrix.needsUpdate = true;
    stateAttr.needsUpdate = true;

    // 同步沿活跃传送环周飞溅的能量火星
    sparkMat.uniforms.uOpacity.value = active ? 0.92 * smoothstep(0.06, 0.24, u) * fadeOut : 0;
    if (active) {
      const posAttr = sparkGeo.attributes.position;
      for (let i = 0; i < sparkCount; i++) {
        const rIdx = sparkMeta[i * 4] | 0;
        const baseAng = sparkMeta[i * 4 + 1];
        const rOff = sparkMeta[i * 4 + 2];
        const s = specs[rIdx];
        const ang = baseAng + (t + u * 3.2) * s.spin * 1.35;
        const zDrift = sin(ang * 3 + u * 9.0) * 0.18;
        localPt.set(cos(ang) * rOff, sin(ang) * rOff, zDrift);
        ringsMesh.getMatrixAt(rIdx, sparkMatrix);
        localPt.applyMatrix4(sparkMatrix);
        posAttr.setXYZ(i, localPt.x, localPt.y, localPt.z);
      }
      posAttr.needsUpdate = true;
    }

    arcMat.uniforms.uIntensity.value = pullBackPhase;
    return {
      portalEnergy: active ? smoothstep(0.04, 0.28, u) * fadeOut : 0,
      horizonLift: pullBackPhase
    };
  }

  return { group: swarmGroup, ambientGroup, ringsMesh, ambientRings, update };
}

/**
 * 批量化未来飞行器编队（InstancedMesh 合批 + 单条 LineSegments 尾迹 + 单条 Points 闪烁航行灯）：
 * - 全端 42 架合批（18 架常驻巡航 + 24 架穿传送环编队），另含 3 架主穿梭机共 45 架。
 * - 平时巡航机绕塔低速巡飞、红青航行灯闪烁；触碰塔楼/传送环时，左右两支 V 形编队自金青双环隧道呼啸穿出并加速拉升。
 */
function buildAircraftSquadron(random, economy) {
  const squadronGroup = new THREE.Group();
  squadronGroup.name = '飞行器编队组';

  const cruiseCount = 18;
  const formationCount = 24;
  const totalCount = cruiseCount + formationCount;
  const trailSegs = economy ? 6 : 12;

  // 1) 构造单架锐利双尾翼 VTOL 飞行器合批几何（朝向 +Z）
  const parts = [];
  const pushPart = (geo, hex, emissive = 0) => {
    const g = geo.index ? geo.toNonIndexed() : geo;
    const count = g.attributes.position.count;
    const col = new Float32Array(count * 3);
    const emi = new Float32Array(count);
    const c = new THREE.Color(hex);
    for (let i = 0; i < count; i++) {
      c.toArray(col, i * 3);
      emi[i] = emissive;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aEmissive', new THREE.BufferAttribute(emi, 1));
    parts.push(g);
  };

  // 流线钛灰机身 + 深暗机腹/背脊明暗分体 + 深青玻璃座舱盖 + 锐利后掠三角翼与折角翼梢 + 局部红青航行灯（彻底杜绝发白亮团）
  const profile = [[0,-.88],[.15,-.88],[.245,-.54],[.27,.18],[.22,.72],[.13,1.22],[0,1.62]];
  const fuselage = new THREE.LatheGeometry(
    profile.map(([r,z]) => new THREE.Vector2(r,z)), economy ? 8 : 12
  ).rotateX(PI / 2).scale(1,.66,1);
  pushPart(fuselage, '#5b758e');
  // 深暗机腹龙骨与脊背进气罩（赋予机身明确上下明暗对比，远近均立体可读）
  pushPart(new THREE.BoxGeometry(.34, .11, 1.75).translate(0, -.125, -.04), '#1a2b42');
  pushPart(new THREE.BoxGeometry(.18, .10, 1.05).translate(0, .14, -.36), '#243a56');
  // 深色座舱框 + 独立光泽座舱玻璃（aEmissive = 0.25 走座舱玻璃分支，绝不过曝变白）
  pushPart(new THREE.SphereGeometry(1, economy ? 8 : 10, 5)
    .scale(.215, .135, .60).translate(0, .125, .44), '#142236');
  pushPart(new THREE.SphereGeometry(1, economy ? 8 : 12, 5)
    .scale(.185, .145, .52).translate(0, .155, .48), '#145a8c', .25);

  for (const s of [-1, 1]) {
    // 主后掠翼（暗钛灰主体 + 深色前缘肋条 + 上翘翼梢小翼，翼形剪影清晰可辨）
    const wing = new THREE.BoxGeometry(1,1,1);
    const v = wing.attributes.position;
    for (let i = 0; i < v.count; i++) {
      const span = s * v.getX(i) + .5;
      v.setXYZ(i, s * (.14 + 1.50 * span),
        .105 * span + (.112 - .066 * span) * v.getY(i) - .015,
        .32 - 1.08 * span + (1.14 - .82 * span) * v.getZ(i));
    }
    wing.computeVertexNormals();
    pushPart(wing, '#445e78');
    // 深色前缘抗热边条与上翘翼梢小翼
    const leadEdge = new THREE.BoxGeometry(1, .048, .15);
    const lv = leadEdge.attributes.position;
    for (let i = 0; i < lv.count; i++) {
      const span = s * lv.getX(i) + .5;
      lv.setXYZ(i, s * (.18 + 1.40 * span), .095 * span + lv.getY(i) - .008, .82 - 1.44 * span + lv.getZ(i));
    }
    leadEdge.computeVertexNormals();
    pushPart(leadEdge, '#1e314a');
    pushPart(new THREE.BoxGeometry(.055, .28, .40).rotateZ(-s * .32).translate(s * 1.62, .20, -.68), '#263f5e');
    // 翼尖醒目红/青航行灯短舱（aEmissive = 0.58 走纯色航行灯分支，保留纯正红/青色）
    pushPart(new THREE.BoxGeometry(.09, .058, .32).translate(s * 1.64, .09, -.68), s < 0 ? '#ff384c' : '#2cf2d6', .58);
    // 外倾双垂尾与深暗双发短舱
    const fin = new THREE.BoxGeometry(.058, .50, 1);
    const edge = fin.attributes.position;
    for (let i = 0; i < edge.count; i++) {
      const rise = edge.getY(i) / .44 + .5;
      edge.setXYZ(i, edge.getX(i) + s * (.42 + .20 * rise), .04 + rise * .50,
        -.44 - .40 * rise + (.64 - .38 * rise) * edge.getZ(i));
    }
    fin.computeVertexNormals();
    pushPart(fin, '#1f3654');
    pushPart(new THREE.CylinderGeometry(.142,.158,.86,8).rotateX(PI/2).translate(s*.44,-.03,-.52), '#172840');
    // 紧凑聚焦双发尾焰喷口（收敛尺寸与尾锥长度，绝不糊成大白团）
    pushPart(new THREE.CylinderGeometry(.102,.048,.24,8).rotateX(PI/2).translate(s*.44,-.03,-1.02), '#6ae8ff', .94);
    pushPart(new THREE.CylinderGeometry(.048,.005,.88,6).rotateX(PI/2).translate(s*.44,-.03,-1.54), '#38d8ff', .90);
  }

  const craftGeom = mergeGeometries(parts);
  parts.forEach((g) => g.dispose());

  // 为每架飞行器配置巡航/穿环编队参数（近景巡航机放大且清晰穿行镜头前中空，严保清离大厦幕墙、周边楼顶与双传送环）
  const specs = [];
  const cruisePresets = [
    // 3 架近景主角巡航机：明确掠过手机 390 赏景视域（左前/右前/中上），机身与航行灯拖尾一眼可辨
    { dir:  1, radiusX: 17.5, radiusZ: 22.0, baseY: 36.5, ampY: 1.6, speed: 1.24, phase: 0.42, scale: 1.18, hueBias: 0.12 },
    { dir: -1, radiusX: 20.5, radiusZ: 24.5, baseY: 43.2, ampY: 1.8, speed: -1.10, phase: 5.75, scale: 1.06, hueBias: 0.88 },
    { dir:  1, radiusX: 16.8, radiusZ: 20.5, baseY: 29.8, ampY: 1.2, speed: 1.47, phase: 0.92, scale: 1.02, hueBias: 0.14 },
    // 5 架中远景环楼巡航机：分层巡弋，增强都市立体空间交通层次
    { dir: -1, radiusX: 24.5, radiusZ: 21.0, baseY: 33.5, ampY: 1.9, speed: -1.33, phase: 2.15, scale: 0.88, hueBias: 0.86 },
    { dir:  1, radiusX: 28.0, radiusZ: 24.0, baseY: 46.8, ampY: 2.1, speed: 1.03, phase: 3.10, scale: 0.84, hueBias: 0.16 },
    { dir: -1, radiusX: 23.0, radiusZ: 19.5, baseY: 39.2, ampY: 1.7, speed: -1.54, phase: 4.35, scale: 0.82, hueBias: 0.85 },
    { dir:  1, radiusX: 32.5, radiusZ: 27.0, baseY: 41.5, ampY: 2.0, speed: 1.17, phase: 5.12, scale: 0.78, hueBias: 0.15 },
    { dir: -1, radiusX: 35.0, radiusZ: 28.5, baseY: 49.0, ampY: 2.2, speed: -0.97, phase: 1.55, scale: 0.76, hueBias: 0.88 }
  ];
  for (let i = 0; i < cruisePresets.length; i++) {
    const p = cruisePresets[i];
    specs.push({
      kind: 'cruise',
      ...p,
      blinkPhase: (i * 0.29 + random() * 0.25) % 1
    });
  }

  // 增补 10 架中远景高速巡航机：分层半径/高度/相位错开，清离幕墙与传送环
  for (let i = cruisePresets.length; i < cruiseCount; i++) {
    const k = i - cruisePresets.length;
    specs.push({
      kind: 'cruise',
      dir: k % 2 ? -1 : 1,
      radiusX: 21 + (k % 5) * 3.4,
      radiusZ: 19 + (k % 4) * 3.1,
      baseY: 31 + (k % 6) * 3.6,
      ampY: 1.3 + (k % 3) * 0.45,
      speed: (k % 2 ? -1 : 1) * (1.06 + (k % 5) * 0.13),
      phase: (k * 1.37) % 6.28,
      scale: 0.66 + (k % 4) * 0.07,
      hueBias: k % 2 ? 0.86 : 0.15,
      blinkPhase: (i * 0.23 + random() * 0.2) % 1
    });
  }

  // 两支穿传送环编队（左翼穿左侧双环隧道、右翼穿右侧双环隧道，呈 V 形错落阶梯编队）
  const leftPath = new THREE.CatmullRomCurve3([
    V(-15.5, 34.0, 29.0),
    V(-6.6, 36.8, 15.6),  // 左隧道外环
    V(-5.4, 37.6, 12.2),  // 左隧道主环
    V(-3.2, 37.2, 8.8),   // 左隧道内环
    V(-7.8, 41.2, -4.5),
    V(-18.5, 48.5, -24.0)
  ]);
  const rightPath = new THREE.CatmullRomCurve3([
    V(18.5, 33.8, 28.5),
    V(9.8, 36.6, 15.2),   // 右隧道外环
    V(8.4, 37.2, 11.8),   // 右隧道主环
    V(6.0, 37.0, 8.4),    // 右隧道内环
    V(10.6, 42.0, -5.2),
    V(22.0, 50.0, -25.0)
  ]);

  const halfForm = formationCount >> 1;
  for (let i = 0; i < formationCount; i++) {
    const side = i < halfForm ? -1 : 1;
    const rank = i < halfForm ? i : i - halfForm;
    // V 形编队槽位：领机在前，僚机左右逐排外展抬升
    const row = Math.ceil(rank / 2);
    const wingSign = rank === 0 ? 0 : (rank % 2 === 1 ? -1 : 1);
    specs.push({
      kind: 'formation',
      side,
      path: side < 0 ? leftPath : rightPath,
      latOff: wingSign * (0.95 + row * 0.72),
      vertOff: (rank % 3 - 1) * 0.55 + row * 0.28,
      delay: 0.16 + row * 0.018 + (wingSign > 0 ? 0.014 : 0),
      duration: 0.24 - row * 0.006,
      scale: rank === 0 ? 0.88 : 0.64 + (rank % 2) * 0.12,
      hueBias: side < 0 ? 0.82 : 0.16, // 左翼偏炽金、右翼偏电青，呼应金青双环
      blinkPhase: (i * 0.37) % 1
    });
  }

  const craftMetaArr = new Float32Array(totalCount * 4);
  for (let i = 0; i < totalCount; i++) {
    craftMetaArr[i * 4] = specs[i].hueBias;
    craftMetaArr[i * 4 + 1] = specs[i].blinkPhase;
    craftMetaArr[i * 4 + 2] = specs[i].kind === 'formation' ? 1.0 : 0.0;
    craftMetaArr[i * 4 + 3] = specs[i].scale;
  }
  craftGeom.setAttribute('aCraftMeta', new THREE.InstancedBufferAttribute(craftMetaArr, 4));

  const craftMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPortalBoost: { value: 0 }
    },
    vertexColors: true,
    vertexShader: /* glsl */ `
      attribute float aEmissive;
      attribute vec4 aCraftMeta;
      varying vec3 vColor;
      varying vec3 vNormal;
      varying vec3 vWorld;
      varying float vEmissive;
      varying vec4 vMeta;
      void main() {
        vColor = color;
        vEmissive = aEmissive;
        vMeta = aCraftMeta;
        vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        vNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uPortalBoost;
      varying vec3 vColor;
      varying vec3 vNormal;
      varying vec3 vWorld;
      varying float vEmissive;
      varying vec4 vMeta;
      void main() {
        vec3 n = normalize(vNormal);
        vec3 viewDir = normalize(cameraPosition - vWorld);
        vec3 keyDir = normalize(vec3(0.58, 0.56, 0.59));
        float key = max(0.0, dot(n, keyDir));
        float underShadow = smoothstep(-0.65, 0.52, n.y);
        float rim = max(0.0, dot(n, normalize(vec3(-0.74, 0.34, -0.58))));
        float fresnel = pow(max(1e-4, 1.0 - clamp(dot(n, viewDir), 0.0, 1.0)), 2.8);
        vec3 halfVec = normalize(keyDir + viewDir);
        float spec = pow(max(1e-4, dot(n, halfVec)), 36.0);

        // 金属机身明暗分明（顶部迎光钛灰 vs 腹背深靛影 + 克制金/青轮廓光，绝不发白过曝）
        vec3 lit = vColor * (0.20 + 0.78 * key + 0.16 * underShadow)
                 + vec3(0.45, 0.68, 0.90) * spec * 0.24
                 + vec3(0.86, 0.58, 0.32) * rim * 0.28
                 + vec3(0.24, 0.72, 0.96) * fresnel * 0.30;

        vec3 c = lit;
        if (vEmissive > 0.80) {
          // 喷口核心与等离子短尾焰
          vec3 thrusterTint = mix(vec3(0.22, 0.88, 1.0), vec3(1.0, 0.72, 0.26), vMeta.x);
          float pulse = 0.88 + 0.24 * sin(uTime * 11.0 + vMeta.y * 6.283);
          c = thrusterTint * (1.05 + 0.85 * uPortalBoost) * pulse;
        } else if (vEmissive > 0.42) {
          // 翼尖纯色红/青航行灯短舱（保持饱和本色不发白）
          float navPulse = 0.86 + 0.30 * sin(uTime * 8.0 + vMeta.y * 6.283);
          c = vColor * 1.25 * navPulse;
        } else if (vEmissive > 0.15) {
          // 深邃反光座舱玻璃罩（清晰玻璃高光 + 微弱座舱青蓝 HUD 辉光，与机身明暗分明）
          float glassSpec = pow(max(1e-4, dot(n, halfVec)), 64.0);
          vec3 glassCol = vec3(0.04, 0.16, 0.30) + vColor * (0.42 + 0.32 * fresnel)
                        + vec3(0.68, 0.94, 1.0) * glassSpec * 0.95
                        + vec3(0.14, 0.62, 0.88) * (0.22 + 0.18 * uPortalBoost);
          c = glassCol;
        }

        float dist = length(vWorld - cameraPosition);
        c = mix(c, vec3(0.025, 0.055, 0.145), smoothstep(68.0, 182.0, dist) * 0.54);
        gl_FragColor = vec4(c, 1.0);
        ${output}
      }
    `
  });

  const craftMesh = new THREE.InstancedMesh(craftGeom, craftMat, totalCount);
  craftMesh.name = '飞行器编队';
  craftMesh.boundingSphere = new THREE.Sphere(V(0,35,0), 56);
  craftMesh.frustumCulled = false;
  craftMesh.renderOrder = 5;
  squadronGroup.add(craftMesh);

  // 2) 单条 LineSegments 合批尾迹（全部飞行器共用 1 DrawCall）
  const trailVerts = totalCount * trailSegs * 2;
  const trailPos = new Float32Array(trailVerts * 3);
  const trailFade = new Float32Array(trailVerts);
  const trailHue = new Float32Array(trailVerts);
  const trailGeo = new THREE.BufferGeometry();
  const trailPosAttr = new THREE.BufferAttribute(trailPos, 3);
  const trailFadeAttr = new THREE.BufferAttribute(trailFade, 1);
  trailPosAttr.setUsage(THREE.DynamicDrawUsage);
  trailFadeAttr.setUsage(THREE.DynamicDrawUsage);
  trailGeo.setAttribute('position', trailPosAttr);
  trailGeo.setAttribute('aFade', trailFadeAttr);
  trailGeo.setAttribute('aHue', new THREE.BufferAttribute(trailHue, 1));
  for (let i = 0; i < totalCount; i++) {
    const h = specs[i].hueBias;
    const base = i * trailSegs * 2;
    for (let k = 0; k < trailSegs * 2; k++) trailHue[base + k] = h;
  }
  const trailMat = new THREE.ShaderMaterial({
    uniforms: { uBoost: { value: 0 } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute float aFade;
      attribute float aHue;
      varying float vFade;
      varying float vHue;
      void main() {
        vFade = aFade;
        vHue = aHue;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uBoost;
      varying float vFade;
      varying float vHue;
      void main() {
        if (vFade <= 0.005) discard;
        vec3 col = mix(vec3(0.28, 0.92, 1.0), vec3(1.0, 0.76, 0.30), vHue);
        vec3 hot = mix(col, vec3(0.98, 0.99, 1.0), vFade * 0.52);
        float a = pow(max(1e-4, vFade), 0.85) * (0.92 + 0.36 * uBoost);
        gl_FragColor = vec4(hot * (1.35 + 0.65 * uBoost), clamp(a, 0.0, 1.0));
        ${output}
      }
    `
  });
  const trailsLine = new THREE.LineSegments(trailGeo, trailMat);
  trailsLine.name = '飞行器尾迹';
  trailsLine.frustumCulled = false;
  trailsLine.renderOrder = 7;
  squadronGroup.add(trailsLine);

  // 3) 单条 Points 合批航行闪烁灯 + 尾焰光晕（每架 3 颗灯：左翼红闪、右翼青闪、尾焰核心，共 1 DrawCall）
  const lightCount = totalCount * 3;
  const lightPos = new Float32Array(lightCount * 3);
  const lightColor = new Float32Array(lightCount * 3);
  const lightMeta = new Float32Array(lightCount * 3); // (blinkPhase, kind: 0=strobeL,1=strobeR,2=thruster, activeVis)
  const colRed = new THREE.Color('#ff3b3b');
  const colCyan = new THREE.Color('#52f2ff');
  const colGold = new THREE.Color('#ffbe55');
  for (let i = 0; i < totalCount; i++) {
    const sp = specs[i];
    const base = i * 3;
    colRed.toArray(lightColor, base * 3);
    colCyan.toArray(lightColor, (base + 1) * 3);
    (sp.hueBias > 0.5 ? colGold : colCyan).toArray(lightColor, (base + 2) * 3);
    lightMeta[base * 3] = sp.blinkPhase;
    lightMeta[base * 3 + 1] = 0;
    lightMeta[(base + 1) * 3] = (sp.blinkPhase + 0.5) % 1;
    lightMeta[(base + 1) * 3 + 1] = 1;
    lightMeta[(base + 2) * 3] = sp.blinkPhase;
    lightMeta[(base + 2) * 3 + 1] = 2;
  }
  const lightGeo = new THREE.BufferGeometry();
  const lightPosAttr = new THREE.BufferAttribute(lightPos, 3);
  const lightMetaAttr = new THREE.BufferAttribute(lightMeta, 3);
  lightPosAttr.setUsage(THREE.DynamicDrawUsage);
  lightMetaAttr.setUsage(THREE.DynamicDrawUsage);
  lightGeo.setAttribute('position', lightPosAttr);
  lightGeo.setAttribute('color', new THREE.BufferAttribute(lightColor, 3));
  lightGeo.setAttribute('aLightMeta', lightMetaAttr);

  const lightMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uBoost: { value: 0 } },
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute vec3 aLightMeta;
      uniform float uTime;
      uniform float uBoost;
      varying vec3 vColor;
      varying float vIntensity;
      void main() {
        vColor = color;
        float phase = aLightMeta.x;
        float kind = aLightMeta.y;
        float vis = aLightMeta.z;
        float cycle = fract(uTime * 1.55 + phase);
        // 双脉冲航空防撞频闪灯（翼尖锐利闪烁）vs 尾部持续脉动喷焰
        float doubleFlash = smoothstep(0.0, 0.04, cycle) * (1.0 - smoothstep(0.09, 0.18, cycle))
                          + smoothstep(0.22, 0.26, cycle) * (1.0 - smoothstep(0.31, 0.40, cycle));
        float strobe = 0.50 + 1.15 * doubleFlash;
        float thruster = (0.78 + 0.26 * sin(uTime * 14.0 + phase * 6.283)) * (1.0 + 0.75 * uBoost);
        vIntensity = vis * (kind > 1.5 ? thruster : strobe);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        // 收敛点光尺寸：翼尖红/青航行灯锐利晶亮、尾焰光晕克制不糊机身
        float baseSz = kind > 1.5 ? (10.5 + 5.0 * uBoost) : (9.2 + 6.4 * doubleFlash);
        gl_PointSize = vis > 0.01 ? clamp(baseSz * 52.0 / max(10.0, -mv.z), 2.5, 15.5) : 0.0;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vIntensity;
      void main() {
        if (vIntensity <= 0.01) discard;
        vec2 d = abs(gl_PointCoord - 0.5);
        float r = length(d);
        float core = exp(-r * r * 42.0) * 1.28;
        float flare = exp(-d.y * 48.0 - d.x * 8.0) * 0.42;
        float alpha = (core + flare) * (1.0 - smoothstep(0.30, 0.5, r)) * clamp(vIntensity, 0.0, 1.4);
        gl_FragColor = vec4(mix(vColor, vec3(1.0), core * 0.24) * 1.12, alpha);
        ${output}
      }
    `
  });
  const lightsPoints = new THREE.Points(lightGeo, lightMat);
  lightsPoints.name = '飞行器航行灯';
  lightsPoints.frustumCulled = false;
  lightsPoints.renderOrder = 8;
  squadronGroup.add(lightsPoints);

  // 复用临时向量，避免每帧 GC 分配
  const _pos = new THREE.Vector3();
  const _posNext = new THREE.Vector3();
  const _tan = new THREE.Vector3();
  const _right = new THREE.Vector3();
  const _up = new THREE.Vector3();
  const _worldUp = V(0, 1, 0);
  const _basis = new THREE.Matrix4();
  const _quat = new THREE.Quaternion();
  const _scale = new THREE.Vector3();
  const _mat = new THREE.Matrix4();
  const _tail = new THREE.Vector3();
  const _wingL = new THREE.Vector3();
  const _wingR = new THREE.Vector3();
  const _trailPt = new THREE.Vector3();
  const _trailPrev = new THREE.Vector3();

  // 常驻双环避障描述（供飞行器编队 Boids 群动精确绕避环圈，绝不穿环穿楼）
  const portalObstacles = [
    { cx: -1.6, cy: 46.8, cz: -5.6, r: 10.2, nx: 0.23, ny: -0.21, nz: 0.95 },
    { cx: 3.0,  cy: 42.2, cz: -2.6, r: 8.0,  nx: -0.23, ny: -0.16, nz: 0.96 }
  ];

  // 障碍平滑排斥场：保护主楼幕墙、停机坪、周边高层建筑屋顶与常驻金青双环
  function applyObstacleAvoidance(p, isFormation) {
    // 1) 主楼包络圆柱 + 塔尖避让
    if (p.y < 54.0) {
      const towerR = p.y < 29.0 ? 11.4 : p.y < 43.0 ? 9.6 : 6.4;
      const dHoriz = Math.hypot(p.x, p.z);
      if (dHoriz < towerR) {
        const safeD = Math.max(0.01, dHoriz);
        const push = towerR - dHoriz;
        p.x += (p.x / safeD) * push;
        p.z += (p.z / safeD) * push;
      }
    }
    // 2) 停机坪 (6.3, 31.78, 4.1) 球形净空避让
    const hdx = p.x - 6.3, hdy = p.y - 31.78, hdz = p.z - 4.1;
    const hd = Math.hypot(hdx, hdy, hdz);
    if (hd < 6.0 && hd > 0.01) {
      const push = (6.0 - hd) / hd;
      p.x += hdx * push; p.y += hdy * push; p.z += hdz * push;
    }
    // 3) 周边城市高楼净空底线（杜绝任何飞行器穿楼）
    const radialDist = Math.hypot(p.x, p.z);
    const cityFloor = radialDist < 36 ? 25.5 : radialDist < 52 ? 36.5 : 40.0;
    if (p.y < cityFloor) p.y += (cityFloor - p.y) * 0.92;
    // 4) 常驻双环环体管壁排斥（巡航机避开整片双环柱面，编队机仅避开环体金属等离子管圈不擦碰）
    for (let k = 0; k < portalObstacles.length; k++) {
      const ob = portalObstacles[k];
      const rx = p.x - ob.cx, ry = p.y - ob.cy, rz = p.z - ob.cz;
      const planeD = rx * ob.nx + ry * ob.ny + rz * ob.nz;
      const px = rx - planeD * ob.nx, py = ry - planeD * ob.ny, pz = rz - planeD * ob.nz;
      const rad = Math.hypot(px, py, pz);
      const tubeGap = Math.hypot(rad - ob.r, planeD);
      const minGap = isFormation ? 2.1 : 3.2;
      if (tubeGap < minGap) {
        const push = minGap - tubeGap;
        if (Math.abs(planeD) > 0.35 || !isFormation) {
          const sgn = planeD >= 0 ? 1 : -1;
          p.x += ob.nx * sgn * push;
          p.y += ob.ny * sgn * push;
          p.z += ob.nz * sgn * push;
        } else if (rad > 0.01) {
          const dirR = rad < ob.r ? -1 : 1;
          p.x += (px / rad) * dirR * push;
          p.y += (py / rad) * dirR * push;
          p.z += (pz / rad) * dirR * push;
        }
      }
    }
    // 5) 最终主楼包络复核（防止双环排斥将编队推近塔身，严保零穿楼零穿环）
    if (p.y < 54.0) {
      const towerR = p.y < 29.0 ? 11.4 : p.y < 43.0 ? 9.6 : 6.4;
      const dHoriz = Math.hypot(p.x, p.z);
      if (dHoriz < towerR) {
        const safeD = Math.max(0.01, dHoriz);
        const push = towerR - dHoriz + 0.15;
        p.x += (p.x / safeD) * push;
        p.z += (p.z / safeD) * push;
      }
    }
  }

  // 解析轨迹采样 + 群体协同偏移（确定性 Boids 分离/对齐/凝聚 + 障碍规避，任意时间跳转稳定零抖动）
  const _basePos = Array.from({ length: totalCount }, () => new THREE.Vector3());
  const _baseVel = Array.from({ length: totalCount }, () => new THREE.Vector3());
  const _boidsOff = Array.from({ length: totalCount }, () => new THREE.Vector3());
  const _boidsVis = new Float32Array(totalCount);

  function sampleCruiseRaw(sp, tVal, active, u, outPos) {
    const boost = active ? smoothstep(0.05, 0.85, u) : 0;
    const ang = tVal * sp.speed + sp.phase + boost * sp.dir * 0.85;
    const inward = 1 - 0.12 * boost;
    const x = sin(ang) * sp.radiusX * inward;
    const z = cos(ang) * sp.radiusZ * inward + 3.2 * sin(ang * 2) * 0.25;
    const y = Math.max(26.8, sp.baseY + sin(ang * 2.0 + sp.phase) * sp.ampY + boost * 2.8);
    outPos.set(x, y, z);
    applyObstacleAvoidance(outPos, false);
    return 1.0;
  }

  function sampleFormationRaw(sp, uSample, outPos) {
    const raw = (uSample - sp.delay) / sp.duration;
    if (raw <= 0 || raw >= 1) {
      outPos.set(0, -100, 0);
      return 0;
    }
    const s = clamp(0.24 * raw + 0.76 * raw * raw, 0.001, 0.999);
    sp.path.getPoint(s, outPos);
    sp.path.getTangent(s, _tan).normalize();
    _right.crossVectors(_tan, _worldUp).normalize();
    _up.crossVectors(_right, _tan).normalize();
    const spread = 0.72 + 0.50 * smoothstep(0.32, 0.78, s);
    outPos.addScaledVector(_right, sp.latOff * spread);
    outPos.addScaledVector(_up, sp.vertOff * spread);
    applyObstacleAvoidance(outPos, true);
    return smoothstep(0.0, 0.10, raw) * (1 - smoothstep(0.86, 1.0, raw));
  }

  // 计算整支编队在指定时刻的 Boids 分离/对齐/凝聚自然队形偏移
  function evaluateSquadronBoids(tVal, active, uVal, countLimit) {
    for (let i = 0; i < countLimit; i++) {
      const sp = specs[i];
      _boidsOff[i].set(0, 0, 0);
      if (sp.kind === 'cruise') {
        _boidsVis[i] = sampleCruiseRaw(sp, tVal, active, uVal, _basePos[i]);
        sampleCruiseRaw(sp, tVal + 0.05, active, uVal, _posNext);
        _baseVel[i].subVectors(_posNext, _basePos[i]).multiplyScalar(20);
      } else if (active) {
        _boidsVis[i] = sampleFormationRaw(sp, uVal, _basePos[i]);
        if (_boidsVis[i] > 0.002) {
          sampleFormationRaw(sp, Math.min(0.999, uVal + 0.012), _posNext);
          _baseVel[i].subVectors(_posNext, _basePos[i]).multiplyScalar(80);
        }
      } else {
        _boidsVis[i] = 0;
      }
    }
    for (let i = 0; i < countLimit; i++) {
      if (_boidsVis[i] <= 0.002) continue;
      const pi = _basePos[i], vi = _baseVel[i];
      const isForm = specs[i].kind === 'formation';
      const sepRadius = isForm ? 2.45 : 4.6;
      const neighRadius = isForm ? 7.2 : 14.5;
      let sx = 0, sy = 0, sz = 0, cx = 0, cy = 0, cz = 0, ax = 0, ay = 0, az = 0, n = 0;
      for (let j = 0; j < countLimit; j++) {
        if (i === j || _boidsVis[j] <= 0.002) continue;
        const dx = pi.x - _basePos[j].x, dy = pi.y - _basePos[j].y, dz = pi.z - _basePos[j].z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < neighRadius * neighRadius && d2 > 1e-4) {
          const d = Math.sqrt(d2);
          n++;
          cx += _basePos[j].x; cy += _basePos[j].y; cz += _basePos[j].z;
          ax += _baseVel[j].x; ay += _baseVel[j].y; az += _baseVel[j].z;
          if (d < sepRadius) {
            const w = (sepRadius - d) / sepRadius;
            sx += (dx / d) * w * 1.45;
            sy += (dy / d) * w * 0.95;
            sz += (dz / d) * w * 1.45;
          }
        }
      }
      if (n > 0) {
        // 凝聚与速度对齐带来的自然微间距波动（不破坏穿环通道，同时让队形有呼吸弹性）
        const cohW = isForm ? 0.06 : 0.08;
        const aliW = isForm ? 0.015 : 0.025;
        sx += ((cx / n - pi.x) * cohW) + ((ax / n - vi.x) * aliW);
        sy += ((cy / n - pi.y) * cohW) + ((ay / n - vi.y) * aliW);
        sz += ((cz / n - pi.z) * cohW) + ((az / n - vi.z) * aliW);
      }
      _boidsOff[i].set(clamp(sx, -2.6, 2.6), clamp(sy, -1.6, 1.6), clamp(sz, -2.6, 2.6));
      _basePos[i].add(_boidsOff[i]);
      applyObstacleAvoidance(_basePos[i], isForm);
    }
  }

  function sampleCruise(sp, tVal, active, u, outPos) {
    return sampleCruiseRaw(sp, tVal, active, u, outPos);
  }

  function sampleFormation(sp, uSample, outPos) {
    return sampleFormationRaw(sp, uSample, outPos);
  }

  let formationCleared = false;
  let squadronTick = 0;
  function update(t, active, u, stride = 1) {
    const boost = active ? smoothstep(0.05, 0.26, u) * (1 - smoothstep(0.84, 1.0, u)) : 0;
    craftMat.uniforms.uTime.value = t;
    craftMat.uniforms.uPortalBoost.value = boost;
    trailMat.uniforms.uBoost.value = boost;
    lightMat.uniforms.uTime.value = t;
    lightMat.uniforms.uBoost.value = boost;

    // 保留全部 45 架飞行器不减数量；帧预算吃紧且平时巡航时按 particleStride 降频刷新 CPU 实例/尾迹缓冲，
    // 触碰穿环期间全帧率更新，航行灯与喷焰闪烁仍由 GPU 着色器每帧驱动。
    const step = active ? 1 : Math.max(1, stride | 0);
    const shouldUpdateCpu = squadronTick === 0 || active || !formationCleared || (squadronTick % step === 0);
    squadronTick++;
    if (!shouldUpdateCpu) return;

    const visibleCount = active ? totalCount : cruiseCount;
    trailGeo.setDrawRange(0, visibleCount * trailSegs * 2);
    lightGeo.setDrawRange(0, visibleCount * 3);
    const updateCount = !active && formationCleared ? cruiseCount : totalCount;
    formationCleared = !active;
    evaluateSquadronBoids(t, active, u, updateCount);
    for (let i = 0; i < updateCount; i++) {
      const sp = specs[i];
      let vis = _boidsVis[i];
      let bankAngle = 0;

      if (sp.kind === 'cruise') {
        _pos.copy(_basePos[i]);
        sampleCruise(sp, t + 0.05, active, u, _posNext);
        _posNext.add(_boidsOff[i]);
        applyObstacleAvoidance(_posNext, false);
        _tan.subVectors(_posNext, _pos);
        if (_tan.lengthSq() < 1e-6) _tan.set(0, 0, 1);
        else _tan.normalize();
        bankAngle = -0.34 * sp.dir * (1 + 0.55 * boost);
      } else if (active && vis > 0.002) {
        _pos.copy(_basePos[i]);
        sampleFormation(sp, Math.min(0.999, u + 0.012), _posNext);
        _posNext.add(_boidsOff[i]);
        applyObstacleAvoidance(_posNext, true);
        _tan.subVectors(_posNext, _pos);
        if (_tan.lengthSq() < 1e-6) _tan.set(0, 0, -1);
        else _tan.normalize();
        bankAngle = sp.side * 0.42 * sin(clamp((u - sp.delay) / sp.duration, 0, 1) * PI);
      }

      const lBase = i * 3;
      const tBase = i * trailSegs * 2;

      if (vis <= 0.002) {
        _mat.makeScale(0.0001, 0.0001, 0.0001).setPosition(0, -100, 0);
        craftMesh.setMatrixAt(i, _mat);
        for (let k = 0; k < 3; k++) {
          lightPos[(lBase + k) * 3] = 0;
          lightPos[(lBase + k) * 3 + 1] = -100;
          lightPos[(lBase + k) * 3 + 2] = 0;
          lightMeta[(lBase + k) * 3 + 2] = 0;
        }
        for (let s = 0; s < trailSegs * 2; s++) {
          trailFade[tBase + s] = 0;
        }
        continue;
      }

      // 构建沿切线朝前的本地坐标系 + 滚转倾侧
      _right.crossVectors(_worldUp, _tan);
      if (_right.lengthSq() < 1e-5) _right.set(1, 0, 0);
      else _right.normalize();
      _up.crossVectors(_tan, _right).normalize();
      const cb = cos(bankAngle), sb = sin(bankAngle);
      const rx = _right.x * cb + _up.x * sb;
      const ry = _right.y * cb + _up.y * sb;
      const rz = _right.z * cb + _up.z * sb;
      _up.set(_up.x * cb - _right.x * sb, _up.y * cb - _right.y * sb, _up.z * cb - _right.z * sb);
      _right.set(rx, ry, rz);

      _basis.makeBasis(_right, _up, _tan);
      _quat.setFromRotationMatrix(_basis);
      const sc = sp.scale * vis;
      _scale.set(sc, sc, sc * 1.85); // 高速运动拉伸刷过感
      _mat.compose(_pos, _quat, _scale);
      craftMesh.setMatrixAt(i, _mat);

      // 更新 3 颗航行/尾焰灯世界坐标（严格对齐翼尖灯舱与喷口后方，绝不糊罩机身）
      _wingL.copy(_pos).addScaledVector(_right, -1.64 * sc).addScaledVector(_tan, -.68 * sc).addScaledVector(_up, .09 * sc);
      _wingR.copy(_pos).addScaledVector(_right, 1.64 * sc).addScaledVector(_tan, -.68 * sc).addScaledVector(_up, .09 * sc);
      _tail.copy(_pos).addScaledVector(_tan, -1.24 * sc);

      lightPos[lBase * 3] = _wingL.x; lightPos[lBase * 3 + 1] = _wingL.y; lightPos[lBase * 3 + 2] = _wingL.z;
      lightMeta[lBase * 3 + 2] = vis;
      lightPos[(lBase + 1) * 3] = _wingR.x; lightPos[(lBase + 1) * 3 + 1] = _wingR.y; lightPos[(lBase + 1) * 3 + 2] = _wingR.z;
      lightMeta[(lBase + 1) * 3 + 2] = vis;
      lightPos[(lBase + 2) * 3] = _tail.x; lightPos[(lBase + 2) * 3 + 1] = _tail.y; lightPos[(lBase + 2) * 3 + 2] = _tail.z;
      lightMeta[(lBase + 2) * 3 + 2] = vis;

      // 更新合批尾迹：沿航迹向后采样平滑长拖尾（带同步群动偏移与避障对齐，清晰可读航迹）
      _trailPrev.copy(_tail);
      const stepDt = sp.kind === 'formation' ? 0.016 : (0.17 + 0.06 * boost);
      for (let s = 0; s < trailSegs; s++) {
        let segVis = 0;
        if (sp.kind === 'cruise') {
          segVis = sampleCruise(sp, t - (s + 1) * stepDt, active, u, _trailPt);
          _trailPt.add(_boidsOff[i]);
          applyObstacleAvoidance(_trailPt, false);
        } else {
          segVis = sampleFormation(sp, u - (s + 1) * stepDt, _trailPt);
          if (segVis > 0.002) {
            _trailPt.add(_boidsOff[i]);
            applyObstacleAvoidance(_trailPt, true);
          } else {
            _trailPt.copy(_trailPrev);
          }
        }
        const f0 = (1 - s / trailSegs) * vis * (sp.kind === 'formation' ? 1.0 : (0.85 + 0.15 * boost));
        const f1 = (1 - (s + 1) / trailSegs) * vis * (segVis > 0.002 ? 1 : 0) * (sp.kind === 'formation' ? 1.0 : (0.85 + 0.15 * boost));
        const idx0 = tBase + s * 2;
        const idx1 = idx0 + 1;
        trailPos[idx0 * 3] = _trailPrev.x; trailPos[idx0 * 3 + 1] = _trailPrev.y; trailPos[idx0 * 3 + 2] = _trailPrev.z;
        trailPos[idx1 * 3] = _trailPt.x;   trailPos[idx1 * 3 + 1] = _trailPt.y;   trailPos[idx1 * 3 + 2] = _trailPt.z;
        trailFade[idx0] = f0;
        trailFade[idx1] = f1;
        _trailPrev.copy(_trailPt);
      }
    }

    craftMesh.instanceMatrix.needsUpdate = true;
    trailPosAttr.needsUpdate = true;
    trailFadeAttr.needsUpdate = true;
    lightPosAttr.needsUpdate = true;
    lightMetaAttr.needsUpdate = true;
  }

  return {
    group: squadronGroup,
    craftMesh,
    trailsLine,
    lightsPoints,
    counts: { total: totalCount, cruise: cruiseCount, formation: formationCount, trailSegs },
    update
  };
}

function buildDistantMountains(group, portalEnergy, economy) {
  const mtnAlbedo = loadTowerMap('mountain-albedo.webp', '#182236');
  mtnAlbedo.colorSpace = THREE.SRGBColorSpace;
  const mtnNormal = loadTowerMap('mountain-normal.webp', '#8080ff');
  const mtnMask = loadTowerMap('mountain-mask.webp', '#b0d860');

  const segs = economy ? 88 : 144;
  const rows = economy ? 9 : 14;
  const geos = [];
  // Two 360-degree concentric alpine ranges framing the twilight metropolis inside the 190-radius sky dome.
  const rings = [
    { rInner: 122, rMid: 136, rOuter: 150, baseH: 20, maxH: 43, phase: 0.65, tier: 0.0 },
    { rInner: 148, rMid: 166, rOuter: 183, baseH: 26, maxH: 62, phase: 2.35, tier: 1.0 },
  ];
  for (const ring of rings) {
    const pos = [], uvs = [], meta = [], idx = [];
    for (let r = 0; r <= rows; r++) {
      const t = r / rows;
      // Asymmetric ridge profile peaking at t = 0.56 with terraced benches on the city-facing slope.
      const slopeEnv = t < 0.56
        ? Math.pow(t / 0.56, 1.08)
        : Math.pow(Math.max(0, (1.0 - t) / 0.44), 1.15);
      const rad = t < 0.56
        ? ring.rInner + (ring.rMid - ring.rInner) * (t / 0.56)
        : ring.rMid + (ring.rOuter - ring.rMid) * ((t - 0.56) / 0.44);
      const bench = 0.055 * sin(t * PI * 6.0 + ring.phase) * sin(t * PI);
      for (let s = 0; s <= segs; s++) {
        const u = s / segs;
        const a = u * TAU;
        const dx = sin(a), dz = cos(a);
        // Ridged multifractal alpine skyline silhouette with sharp aretes & canyon saddles.
        const rA = 1.0 - Math.abs(sin(a * 3.0 + ring.phase + t * 0.42));
        const rB = 1.0 - Math.abs(cos(a * 5.0 - ring.phase * 1.3 - t * 0.65));
        const rC = 1.0 - Math.abs(sin(a * 9.0 + ring.phase * 0.7 + t * 0.85));
        const rD = 0.5 + 0.5 * cos(a * 15.0 - t * 1.4 + ring.phase);
        const ridge = 0.46 * Math.pow(rA, 1.35) + 0.30 * Math.pow(rB, 1.45) + 0.16 * rC + 0.08 * rD;
        // Keep a natural western saddle near the moon sightline (-0.98, -1.0) so the moon stays framed above peaks.
        const moonDot = clamp(-dx * 0.70 - dz * 0.71, 0, 1);
        const moonSaddle = 1.0 - 0.30 * Math.pow(moonDot, 6.0);
        const gullyRaw = 1.0 - Math.abs(cos(a * 7.0 + ring.phase * 1.1 + t * 1.2));
        const gully = smoothstep(0.56, 0.96, gullyRaw) * sin(t * PI) * (1.0 - rA * 0.45);
        const crestH = (ring.baseH + (ring.maxH - ring.baseH) * ridge) * moonSaddle;
        const radialJut = (ridge - 0.45) * 6.5 * sin(t * PI) - gully * 3.8;
        const rFinal = rad + radialJut;
        const y = -2.0 + Math.max(0, slopeEnv + bench - gully * 0.14) * (crestH + 2.0);
        const hNorm = clamp((y + 2.0) / (ring.maxH + 2.0), 0, 1);
        pos.push(dx * rFinal, y, dz * rFinal);
        uvs.push(u * 14.0 + ring.tier * 0.37, t);
        meta.push(hNorm, ridge, gully, ring.tier);
        if (r > 0 && s > 0) {
          const k = r * (segs + 1) + s;
          const prev = k - (segs + 1);
          idx.push(prev - 1, k - 1, k, prev - 1, k, prev);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setAttribute('aMtnMeta', new THREE.Float32BufferAttribute(meta, 4));
    g.setIndex(idx);
    g.computeVertexNormals();
    geos.push(g);
  }
  const merged = mergeGeometries(geos, false);
  geos.forEach(g => g.dispose());

  const uTime = { value: 0 };
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uAlbedo: { value: mtnAlbedo },
      uNormal: { value: mtnNormal },
      uMask: { value: mtnMask },
      uTime,
      portalEnergy,
    },
    vertexShader: `
      attribute vec4 aMtnMeta;
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying vec2 vUv;
      varying vec4 vMeta;
      void main() {
        vUv = uv;
        vMeta = aMtnMeta;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        vNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform sampler2D uAlbedo;
      uniform sampler2D uNormal;
      uniform sampler2D uMask;
      uniform float uTime;
      uniform float portalEnergy;
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying vec2 vUv;
      varying vec4 vMeta;

      float hash21(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.5);
        return fract(p.x * p.y);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
                   mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
      }

      void main() {
        vec3 nBase = normalize(vNormal);
        vec3 tAxis = normalize(abs(nBase.y) < 0.94 ? cross(vec3(0.0, 1.0, 0.0), nBase) : vec3(1.0, 0.0, 0.0));
        vec3 bAxis = cross(nBase, tAxis);

        vec2 uvMacro = vec2(vUv.x * 1.15, vWorld.y * 0.045 + vUv.y * 0.35);
        vec2 uvDet = vec2(vUv.x * 3.4 + vWorld.z * 0.008, vWorld.y * 0.13);
        vec3 rockA = texture2D(uAlbedo, uvMacro).rgb;
        vec3 rockB = texture2D(uAlbedo, uvDet).rgb;
        vec3 rockCol = mix(rockA, rockA * (0.72 + 0.56 * rockB.r), 0.44);

        vec3 n1 = texture2D(uNormal, uvMacro).xyz * 2.0 - 1.0;
        vec3 n2 = texture2D(uNormal, uvDet).xyz * 2.0 - 1.0;
        vec3 nP = normalize(vec3(n1.xy * 0.85 + n2.xy * 0.38, 1.0));
        vec3 n = normalize(nBase + tAxis * nP.x * 0.72 + bAxis * nP.y * 0.72);

        vec3 m1 = texture2D(uMask, uvMacro).rgb;
        vec3 m2 = texture2D(uMask, uvDet).rgb;
        float ao = clamp(m1.r * (0.78 + 0.22 * m2.r), 0.22, 1.0);
        float rough = clamp(mix(m1.g, m2.g, 0.35), 0.36, 0.96);
        float ledgeCatch = clamp(m1.b * 0.72 + m2.b * 0.28, 0.0, 1.0);

        float hNorm = vMeta.x;
        float ridge = vMeta.y;
        float gully = vMeta.z;
        float tier = vMeta.w;
        float slopeUp = clamp(n.y, 0.0, 1.0);

        // Snow-dusted high alpine shoulders above y ~ 34 while steep faces keep dark stratified basalt.
        float snowLine = smoothstep(30.0, 50.0, vWorld.y + (ledgeCatch - 0.45) * 14.0 + gully * 8.0);
        float snowMask = clamp(snowLine * smoothstep(0.24, 0.66, slopeUp + ledgeCatch * 0.30 + gully * 0.22 - ridge * 0.14), 0.0, 1.0);
        // 深蓝月夜高山轮廓 + 蓝紫云海 + 都市冷青/暖金微光反射（去粉红暮色水洗）
        vec3 snowCol = mix(vec3(0.20, 0.34, 0.56), vec3(0.36, 0.54, 0.78), smoothstep(-0.35, 0.72, -vWorld.x / 150.0));
        vec3 albedo = max(mix(rockCol, snowCol, snowMask * 0.72), vec3(0.10, 0.16, 0.30) * (0.55 + 0.45 * ridge));
        float surfRough = mix(rough, 0.80 - 0.12 * ledgeCatch, snowMask);

        vec3 moonDir = normalize(vec3(-0.76, 0.22, -0.64));
        vec3 coolDir = normalize(vec3(0.55, 0.65, 0.52));
        vec3 viewDir = normalize(cameraPosition - vWorld);
        vec3 horDir = normalize(vWorld);
        float nightAz = smoothstep(-0.35, 0.72, -horDir.x * 0.78 - horDir.z * 0.62);

        float nMoon = max(0.0, dot(n, moonDir));
        float nCool = max(0.0, dot(n, coolDir));
        float hemi = 0.5 + 0.5 * n.y;

        vec3 lit = albedo * vec3(0.06, 0.11, 0.26) * (0.45 + 0.55 * hemi) * ao;
        lit += albedo * mix(vec3(0.24, 0.42, 0.78), vec3(0.46, 0.56, 0.92), nightAz) * pow(max(1e-4, nMoon), 0.92) * (0.52 + 0.48 * ao);
        lit += albedo * vec3(0.16, 0.38, 0.78) * nCool * 0.46 * ao;

        // 都市霓虹夜色蓝紫与微金光晕映亮山脚
        float cityBounce = exp(-max(0.0, vWorld.y - 2.0) * 0.075) * (1.0 - tier * 0.42);
        lit += albedo * mix(vec3(0.12, 0.36, 0.72), vec3(0.42, 0.22, 0.58), nightAz) * cityBounce * (0.55 + 0.45 * (1.0 - slopeUp));

        vec3 hVec = normalize(moonDir + viewDir);
        float specPow = mix(8.0, 36.0, 1.0 - surfRough);
        float spec = pow(max(1e-4, dot(n, hVec)), specPow) * (1.0 - surfRough) * 0.22;
        lit += mix(vec3(0.32, 0.68, 0.98), vec3(0.62, 0.76, 1.0), nightAz) * spec * ao;

        float rim = pow(max(1e-4, 1.0 - clamp(dot(n, viewDir), 0.0, 1.0)), 2.8) * smoothstep(0.15, 0.85, hNorm);
        vec3 rimTint = mix(vec3(0.10, 0.42, 0.82), vec3(0.38, 0.26, 0.76), nightAz);
        lit += rimTint * rim * (0.34 + 0.24 * tier);

        // 午夜深蓝紫云海 + 传送环金青反光
        vec2 cUv = vec2(vUv.x * 1.4 - uTime * 0.012, vWorld.y * 0.055 + tier * 2.1);
        float cWave = vnoise(cUv) * 0.62 + vnoise(cUv * 2.3 + vec2(3.7, -1.9)) * 0.38;
        float cb = (vWorld.y - (18.5 + tier * 6.5)) / (10.5 + tier * 3.5);
        float cloudBand = exp(-cb * cb);
        float lowSea = exp(-max(0.0, vWorld.y - 4.0) * 0.095);
        float cloudMask = clamp((cloudBand * (0.45 + 0.75 * smoothstep(0.28, 0.78, cWave)) + lowSea * 0.75 + gully * 0.28 * cloudBand), 0.0, 0.90);
        vec3 cloudBase = mix(vec3(0.028, 0.058, 0.155), vec3(0.095, 0.058, 0.215), nightAz * 0.85);
        vec3 cloudCrest = mix(vec3(0.095, 0.22, 0.48), vec3(0.22, 0.16, 0.46), nightAz);
        vec3 portalTint = mix(vec3(0.04, 0.62, 0.94), vec3(0.98, 0.56, 0.14), smoothstep(-0.35, 0.45, horDir.x));
        vec3 cloudCol = mix(cloudBase, cloudCrest, smoothstep(0.35, 0.82, cWave)) + portalTint * portalEnergy * 0.36;
        vec3 col = mix(lit, cloudCol, cloudMask * (0.56 + 0.24 * tier));

        float dist = length(vWorld - cameraPosition);
        vec3 farSky = mix(vec3(0.022, 0.054, 0.158), vec3(0.088, 0.052, 0.205), nightAz * nightAz * 0.85);
        farSky += portalTint * portalEnergy * 0.20;
        float farHaze = clamp(smoothstep(95.0, 215.0, dist) * (0.40 + 0.32 * tier), 0.0, 0.78);
        col = mix(col, farSky, farHaze);
        col = max(col, vec3(0.020, 0.045, 0.110));

        gl_FragColor = vec4(col, 1.0);
        ${output}
      }
    `
  });
  const mesh = new THREE.Mesh(merged, mat);
  mesh.name = '远景山峦 · 云海山脊';
  mesh.renderOrder = 5;
  group.add(mesh);
  return { mesh, update(t) { uTime.value = t; } };
}

export function buildTower(options) {
  const steps = buildTowerSteps(options);
  let result = steps.next();
  while (!result.done) result = steps.next();
  return result.value;
}

export function* buildTowerSteps({ economy = false, particleScale = 1 } = {}) {
  const pScale = economy ? Math.max(0.5, Math.min(1, particleScale)) : 1;
  const group = new THREE.Group();
  group.name = '潮汐塔';
  let seed = 79543;
  const random = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296);
  const windows = loadTowerMap('office-light.webp', '#010307');

  const portalEnergy = { value: 0 };
  const horizonLift = { value: 0 };
  buildSky(group, random, portalEnergy, horizonLift, economy);
  yield;
  const activeLandmarks = economy ? SKYLINE_PLAN.filter((p) => p.tier === 0) : SKYLINE_PLAN;
  yield* citySteps(group, random, windows, economy, activeLandmarks);
  yield;
  buildSkylineLandmarks(group, random, portalEnergy, economy);
  yield;
  const distantMountains = buildDistantMountains(group, portalEnergy, economy);
  yield;

  // Blender 烘焙的航天钛合金结构法线 + ORM 贴图接入钢架与停机坪
  const trimMaps = {
    normal: loadTowerMap('tower-trim-normal.webp', '#8080ff'),
    orm: loadTowerMap('tower-trim-orm.webp', '#ff65c0')
  };
  const envMap = loadTowerEnv();

  trimMaps.normal.repeat.set(3,3);
  trimMaps.orm.repeat.set(3,3);
  const wave = { value: -10 };
  const facade = buildFacade(windows, wave, portalEnergy);
  yield;
  const frame = yield* structureSteps(trimMaps, economy, envMap);
  yield;
  const beacon = buildBeacon();
  const volFog = buildVolumetricFog(portalEnergy, economy);
  const lead = shuttle(envMap), escort = lead.clone(), patrol = lead.clone();
  lead.scale.setScalar(1.15);
  escort.scale.setScalar(1.18);
  patrol.scale.setScalar(0.96);
  group.add(facade, frame, beacon, volFog.group, lead, escort, patrol);

  // 贾维斯扫描重构：触碰时扫描环自下而上扫过幕墙并扩散
  const scanRing = new THREE.Mesh(
    new THREE.TorusGeometry(1, .035, 8, 72).rotateX(Math.PI / 2),
    new THREE.MeshBasicMaterial({
      color: '#39d6ff', transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false
    }));
  scanRing.name = '扫描重构环';
  group.add(scanRing);

  yield;
  // 金青传送环群（常驻双环 + 触碰触发：生成、扩张、双环隧道交叠、地球弧线光晕）
  const portalSwarm = buildPortalSwarm(random, economy, pScale);
  group.add(portalSwarm.ambientGroup, portalSwarm.group);

  yield;
  // 编队飞行器群（平时少量巡航，触碰传送环时编队穿环加速，合批绘制兼顾帧率）
  // Strict star budget share: 400 crisp urban night stars above city haze & moon
  const towerStarCount = 400;
  const tStarPos = new Float32Array(towerStarCount * 3);
  const tStarCol = new Float32Array(towerStarCount * 3);
  const tPalette = [new THREE.Color('#ffffff'), new THREE.Color('#cfe4ff'), new THREE.Color('#ffe9c4')];
  for (let i = 0; i < towerStarCount; i++) {
    const theta = random() * TAU;
    const phi = 0.08 + random() * 0.92; // upper sky dome
    const r = 135 + random() * 35;
    tStarPos[i * 3] = Math.sin(phi) * Math.cos(theta) * r;
    tStarPos[i * 3 + 1] = 24 + Math.cos(phi) * r;
    tStarPos[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * r;
    const tc = tPalette[i % tPalette.length];
    tStarCol[i * 3] = tc.r; tStarCol[i * 3 + 1] = tc.g; tStarCol[i * 3 + 2] = tc.b;
  }
  const tStarGeo = new THREE.BufferGeometry();
  tStarGeo.setAttribute('position', new THREE.BufferAttribute(tStarPos, 3));
  tStarGeo.setAttribute('color', new THREE.BufferAttribute(tStarCol, 3));
  const towerStars = new THREE.Points(tStarGeo, new THREE.PointsMaterial({
    size: 0.72, vertexColors: true, transparent: true, opacity: 0.78, depthWrite: false, fog: false, sizeAttenuation: true
  }));
  towerStars.name = 'tower-stars';
  towerStars.userData.starCount = towerStarCount;
  group.add(towerStars);
  group.userData.aircraftCount = 45;
  group.userData.starCount = 400;
  const squadron = buildAircraftSquadron(random, economy);
  group.add(squadron.group);

  const rim = new THREE.DirectionalLight('#ffac45', 2.1);
  rim.position.set(-34, 19, -23);
  const key = new THREE.DirectionalLight('#4ec2ff', 2.5);
  key.position.set(21, 13, 19);
  group.add(new THREE.HemisphereLight('#78aeff', '#1b2b6b', 0.98), rim, key);
  const launch = new THREE.PointLight('#27dfff', 0, 8);
  launch.position.copy(deck).y += 2;
  group.add(launch);
  const portalLight = new THREE.PointLight('#ffae38', 18, 62);
  portalLight.position.set(2.0, 41.0, 12.0);
  group.add(portalLight);
  const portalCyanLight = new THREE.PointLight('#2ae4ff', 22, 60);
  portalCyanLight.position.set(-4.0, 44.0, 8.0);
  group.add(portalCyanLight);

  const animState = { active: false, u: 0 };
  // 拖动时冻结漂移相位而非归零，起拖与松手都不产生画面跳变。
  let driftOffset = 0, dragStartT = null, lastDriftT = 0;

  function tick(t, dt, ride, pulse, opts) {
    const active = pulse?.kind === 'tower' && pulse.age < 3.2;
    const u = active ? Math.max(0, pulse.age / 3.2) : 0;
    const stride = opts?.particleStride || 1;
    animState.active = active;
    animState.u = u;

    const thrust = sin(u * PI) ** 2;
    wave.value = active ? 70 * u - 11 : -11;
    scanRing.position.set(1.2, Math.max(0, wave.value), 0);
    const ringR = 6.5 + 3.5 * Math.sin(u * Math.PI);
    scanRing.scale.set(ringR, 1, ringR * .72);
    scanRing.visible = active;
    scanRing.material.opacity = active ? .85 * Math.sin(u * Math.PI) : 0;
    beacon.material.uniforms.energy.value = thrust;
    beacon.material.uniforms.uTime.value = t;
    volFog.update(t);
    distantMountains.update(t);
    launch.intensity = 12 + 105 * thrust;

    // 同步驱动金青传送环群、天空云海映光与地球弧线光晕（待机即保持 0.38 金青双色传送环辉光映照）
    const pOut = portalSwarm.update(t, active, u, stride);
    portalEnergy.value = Math.max(0.38, pOut.portalEnergy);
    horizonLift.value = pOut.horizonLift;
    portalLight.intensity = 18 + pOut.portalEnergy * 44;
    portalCyanLight.intensity = 22 + pOut.portalEnergy * 38;

    // 同步驱动巡航机与穿环编队（含尾迹与闪烁航行灯）
    squadron.update(t, active, u, stride);

    // 原版动效 100% 保留：主穿梭机升空倾侧回落，护航/巡逻机持续环绕
    const turn = (u - sin(u * TAU) / TAU) * TAU;
    const side = sin(turn);
    lead.position.set(deck.x + thrust * 3.55 + 1.6 * side,
      deck.y + 1.36 + .14 * sin(t * 1.63) + 6.1 * thrust, deck.z + 6.4 * side);
    const yaw = Math.atan2(3.55 * sin(u * TAU) + 6.4 * thrust * cos(turn),
      25.6 * thrust * cos(turn));
    const lift = THREE.MathUtils.smoothstep(thrust, 0, .19);
    lead.rotation.set(-.28 * side, 1.37 + lift * (yaw - 1.37), -.58 * thrust, 'YXZ');
    for (const [ship, a, r, h] of [[escort, t * .18 + 1.55, 17.6, 36.2], [patrol, -t * .13 - .28, 21.8, 32.0]]) {
      const x = sin(a) * r, z = cos(a) * r * .76;
      ship.position.set(x, h + 2.1 * sin(2 * a) + thrust * 2, z);
      ship.rotation.set(-.11 * cos(2 * a), Math.atan2(cos(a), -.72 * sin(a)) + (ship === patrol ? PI : 0),
        -.32 - .22 * sin(a), 'YXZ');
    }
  }
  tick(0, 0);
  return {
    group, tick, hitTargets: [facade, frame, lead, escort, patrol, portalSwarm.ringsMesh, portalSwarm.ambientRings, squadron.craftMesh],
    squadronCounts: squadron.counts,
    // 电影运镜：手机构图完整框住主体大厦+悬挑停机坪+金青传送环；平时 20 秒缓慢弧线漂移；
    // 拖动时绕主体大厦 360° 环视不丢失主体；触碰触发穿环推进 + 拉远展现地球弧线。
    camera: (aspect, state) => {
      const base = aspect < .9 ?
        { position: [18, 38, 64], target: [0.2, 33.5, 0], fov: 54 } :
        { position: [11.6, 39.4, 36], target: [1.2, 34.2, 0], fov: 58 };
      const [bx, by, bz] = base.position, [tx, ty, tz] = base.target;
      let cx = bx, cy = by, cz = bz;
      let ttx = tx, tty = ty, ttz = tz;
      let fov = base.fov;
      const az = state?.az || 0;
      let drift = 0;
      if (state) {
        const t = state.t ?? 0;
        if (state.dragging) {
          if (dragStartT === null) dragStartT = t;
        } else {
          if (dragStartT !== null) {
            driftOffset += t - dragStartT;
            dragStartT = null;
          }
          lastDriftT = t - driftOffset;
        }
        drift = Math.sin(lastDriftT * Math.PI / 10) * .045;
      }
      const angle = drift + az;
      if (angle !== 0) {
        const dx = cx - tx, dz = cz - tz;
        cx = tx + dx * Math.cos(angle) - dz * Math.sin(angle);
        cz = tz + dx * Math.sin(angle) + dz * Math.cos(angle);
      }
      if (state) {
        cy += Math.sin(lastDriftT * Math.PI / 10 + 1.2) * .8;
        if (!state.dragging && animState.active) {
          const u = animState.u;
          // 前中段穿环推进（深入双环隧道），后段拉远俯仰拉高展现地球弧线地平线，首尾平滑归零
          const env = Math.sin(u * PI);
          const surge = Math.sin(clamp(u / 0.62, 0, 1) * PI) * (1 - smoothstep(0.55, 0.78, u));
          const pullback = smoothstep(0.56, 0.80, u) * (1 - smoothstep(0.88, 1.0, u));
          const surgeScale = aspect < .9 ? 0.65 : 1.0;
          cx += (-3.6 * surge + 4.2 * pullback) * surgeScale;
          cy += -1.6 * surge + 5.6 * pullback;
          cz += (-9.8 * surge + 11.5 * pullback) * surgeScale;
          ttx += 0.6 * surge;
          tty += 3.0 * surge + 4.2 * pullback;
          ttz += 2.2 * surge;
          fov += 6.0 * surge + 4.5 * pullback * env;
        }
      }
      base.position = [cx, cy, cz];
      base.target = [ttx, tty, ttz];
      base.fov = fov;
      base.orbitAroundTarget = true;
      return base;
    },
    background: '#050b1f', fog: ['#0b1638', 62, 185], exposure: 1.16
  };
}
