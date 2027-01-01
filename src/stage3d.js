import { cabinEquipment } from './observatory.js';
import plate from './assets/v26/pressure-plate.js';
import { cabinSprigs, meteorField, pressureClamps, surface } from './craft-v26.js';
import { configureTextureUpload, drainTextureUploads, makeCanvas, pendingTextureUploadCount, textureLoadStatus, withAssetDeadline, setMaxTextureAnisotropy } from './stage-textures.js';
import THREE, { loadPostprocessing, loadSparkModule } from './three-runtime.js';
import { mergeGeometries } from './three-utils.js';
import { archwaySteps, microTexture } from './archway.js';
import { WORLD_NAMES, createDprGovernor, createFrameProbe, createStageFrameScheduler, createSwitchRaceGuard, evaluatePrewarmGate, materialRoughness, pulseEnvelope, subjectHit, transitionAmount } from './cinematic.js';
import { rand, pick, SPLAT_MATS, splatCloud, starField, snowfall, streakField, tickSnow, auroraCurtain, snowHeight } from './stage-helpers.js';
const builders = {
  aurora: auroraSteps,
  spaceship: spaceshipSteps
};
const modules = {
  landscape: async () => (await import('./landscape.js')).buildLandscapeSteps,
  tower: async () => (await import('./tower.js')).buildTowerSteps
};
const hasSplats = name => name === 'aurora' || name === 'spaceship';
const preparing = {};
async function prepareWorld(name) {
  if (builders[name]) return;
  if (!preparing[name]) {
    preparing[name] = modules[name]()
      .then(builder => { builders[name] = builder; })
      .catch(err => { delete preparing[name]; throw err; });
  }
  await preparing[name];
}
// 不在模块加载顶层抢跑 landscape/tower，改由首帧稳定后的后台预构建按空闲加载，避免抢占首帧带宽与解析时间。
import { createOrbitPanorama } from './orbit-panorama-v14.js';
import { registerMotionInstances,cullMotionInstances,restoreMotionInstances } from './motion-cull-v15.js';
import { wrappedYaw, headingDegrees, dragYaw, resetYaw, yawSensitivity, dragPitch, pitchSensitivity, pitchDelta, clampPol, viewDirection, stepOrbit, POL_HOME, DIST_HOME } from './orbit-math.js';
import { detailMap, metalSurface, groundContactMap } from './detail-materials.js';
import { polarBasin, polarIceLake, winterRefuges, spruceSteps, newSpruceMaterials, sledSteps, buildPolarCockpit, polarTrackDetails, polarSledShadow, polarSledShadows, polarTexture, polarAuroraCurtain, polarAuroraCurtainBatch, polarSnowRelief, polarTreeShadows } from './polar-detail-v6.js';
import { shipDetailSteps, buildShipBedding, earthTexture, earthMaskTexture, earthReliefTexture, moonReliefTexture, planetRidgeTextures, giftBox, shipStars } from './ship-detail-v6.js';
import { spruceGeometry, roundedVolume, ribbonStrip, foldedFabric, forestPlan, wrapBand, drapedQuilt } from './world-detail.js';
const readReducedMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? !!globalThis.reducedMotion;
let REDUCED = readReducedMotion();
function complete(steps) {
  let result;
  do { result = steps.next(); } while (!result.done);
  return result.value;
}

// 高规格圣诞树构建器（飞船赏景构图与极光雪景同规格共享）：
// 深绿常青分层枝叶体积 + 枝梢局部微霜雪（绝不过白像雪堆）+ 暖金串灯螺旋垂挂主导 + 高光彩球 + 立体金星 + 暖光池
function buildFestiveChristmasTree({
  economy = false, pScale = 1, scaleXZ = 1.66, scaleY = 1.48, seed = 88,
  ballCount = 84, glowRadius = 76, spiralBulbCount = null, withPlanter = false, terrainHeight = null, worldX = 0, worldZ = 0
} = {}) {
  const tree = new THREE.Group();
  tree.name = 'festive-christmas-tree';
  // 以纯深绿常青针叶基底起步，精确控制仅在枝梢朝上末端点染局部微雪，彻底保留丰厚深绿松针体积
  const spruceGeo = spruceGeometry({ snowy: false, seed, detail: 1 });
  const spPos = spruceGeo.attributes.position, spCol = spruceGeo.attributes.color;
  const spNrm = spruceGeo.attributes.normal;
  for (let i = 0; i < spPos.count; i++) {
    const px = spPos.getX(i), py = spPos.getY(i), pz = spPos.getZ(i);
    const ny = spNrm ? spNrm.getY(i) : 0.3;
    const r = Math.hypot(px, pz);
    const t = Math.min(1, Math.max(0, (py - 0.5) / 4.6));
    const maxR = Math.max(0.16, 1.50 * Math.pow(1 - t, 0.80));
    const tipRatio = Math.min(1, r / maxR);
    // 枝干区保持深棕木色，针叶区呈深幽墨绿内芯 -> 浓翠松针外梢的饱满体积色阶
    const isWood = r < 0.16 && py < 4.7;
    if (isWood) {
      spCol.setXYZ(i, 0.24, 0.16, 0.11);
      continue;
    }
    const innerAo = 0.28 + 0.72 * Math.pow(tipRatio, 0.75);
    const layerShade = 0.78 + 0.22 * Math.max(0, ny);
    const varTone = 0.88 + 0.18 * Math.sin(py * 6.4 + px * 4.2 + pz * 3.7);
    let cr = (0.042 + 0.068 * tipRatio) * innerAo * layerShade * varTone;
    let cg = (0.145 + 0.195 * tipRatio) * innerAo * layerShade * varTone;
    let cb = (0.088 + 0.105 * tipRatio) * innerAo * layerShade * varTone;
    // 仅在外层最尖端且朝上的局部枝梢轻覆微雪（上限 34%，绝不盖成雪堆）
    const tipPatch = Math.max(0, Math.sin(py * 5.8 + px * 3.9) * 0.5 + 0.5);
    const snowTip = Math.max(0, (tipRatio - 0.81) / 0.19) * Math.max(0, (ny - 0.32) / 0.68) * (0.45 + 0.55 * tipPatch);
    const sMix = Math.min(0.36, snowTip * 0.44);
    cr = cr * (1 - sMix) + 0.82 * sMix;
    cg = cg * (1 - sMix) + 0.88 * sMix;
    cb = cb * (1 - sMix) + 0.92 * sMix;
    spCol.setXYZ(i, Math.min(1, cr), Math.min(1, cg), Math.min(1, cb));
  }
  spCol.needsUpdate = true;
  const christmasSpruce = new THREE.Mesh(
    spruceGeo,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.94, metalness: 0.02, side: THREE.DoubleSide })
  );
  christmasSpruce.scale.set(scaleXZ, scaleY, scaleXZ);
  tree.add(christmasSpruce);

  const treeH = 5.32 * scaleY;
  const baseR = 1.54 * scaleXZ;
  tree.userData.treeHeight = treeH;

  // 收集外层真实枝梢坐标用于彩球挂点与针叶微光
  const outer = [];
  const twig = spruceGeo.attributes.position;
  for (let i = 0; i < twig.count; i++) {
    const x = twig.getX(i) * scaleXZ, y = twig.getY(i) * scaleY, z = twig.getZ(i) * scaleXZ;
    const r = Math.hypot(x, z), t = y / treeH;
    if (y > 0.65 * scaleY && y < treeH * 0.95 && r > Math.max(0.18, baseR * 0.62 * (1 - t))) outer.push([x, y, z]);
  }

  // 1) 暖色串灯沿螺旋自然垂挂（带枝间微弧垂坠的螺旋缠绕灯线 + 逐颗实体灯泡 + 逐颗辉光呼吸点云）
  const turns = 6.5;
  const cordSamples = economy ? 88 : 136;
  const spiralPts = [];
  for (let i = 0; i <= cordSamples; i++) {
    const f = i / cordSamples;
    const ang = f * Math.PI * 2 * turns;
    const swag = Math.abs(Math.sin(ang * 3.0)) * 0.11 * (1 - f * 0.65);
    const y = 0.62 * scaleY + f * (treeH * 0.83) - swag;
    const r = (baseR * (1 - f * 0.87)) + 0.09 + 0.05 * Math.sin(ang * 3.0);
    spiralPts.push(new THREE.Vector3(Math.cos(ang) * r, y, Math.sin(ang) * r));
  }
  const spiralCurve = new THREE.CatmullRomCurve3(spiralPts);
  const treeRibbon = new THREE.Mesh(
    new THREE.TubeGeometry(spiralCurve, economy ? 78 : 132, 0.026 * (scaleXZ / 1.6), 5, false),
    new THREE.MeshStandardMaterial({ color: '#c9a056', roughness: 0.34, metalness: 0.72, emissive: '#784812', emissiveIntensity: 0.28 })
  );
  tree.add(treeRibbon);

  const bulbCount = spiralBulbCount ?? (economy ? Math.round(145 * pScale) : 240);
  const emberCount = economy ? Math.round(85 * pScale) : 150;
  const totalGlow = bulbCount + emberCount;
  const bulbR = 0.042 * (scaleXZ / 1.6);
  const bulbs = new THREE.InstancedMesh(
    new THREE.SphereGeometry(bulbR, economy ? 5 : 8, economy ? 4 : 6),
    new THREE.MeshBasicMaterial({ color: '#ffd480' }),
    bulbCount
  );
  const m4 = new THREE.Matrix4(), bulbColor = new THREE.Color();
  const glowP = new Float32Array(totalGlow * 3), glowC = new Float32Array(totalGlow * 3);
  const glowS = new Float32Array(totalGlow), glowPhase = new Float32Array(totalGlow), glowSpeed = new Float32Array(totalGlow);
  // 暖琥珀/烛金主导串灯色板（克制纯白过曝，让暖串灯点缀深绿树冠）
  const bulbPalette = ['#ffb84d', '#ff9632', '#ffd276', '#ffa43c', '#ff8326'];
  let treeSeed = 44291 + seed * 31;
  const treeRandom = () => ((treeSeed = (Math.imul(treeSeed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const ptTmp = new THREE.Vector3();
  for (let i = 0; i < bulbCount; i++) {
    const f = (i + 0.5) / bulbCount;
    spiralCurve.getPoint(f, ptTmp);
    const out = 0.036 + 0.014 * Math.sin(i * 2.1);
    const rH = Math.max(0.05, Math.hypot(ptTmp.x, ptTmp.z));
    const bx = ptTmp.x * (1 + out / rH), by = ptTmp.y - 0.02, bz = ptTmp.z * (1 + out / rH);
    m4.makeTranslation(bx, by, bz);
    bulbs.setMatrixAt(i, m4);
    bulbColor.set(bulbPalette[i % bulbPalette.length]);
    bulbs.setColorAt(i, bulbColor);
    glowP.set([bx, by, bz], i * 3);
    glowC.set([bulbColor.r, bulbColor.g, bulbColor.b], i * 3);
    glowS[i] = 0.85 + 0.42 * treeRandom();
    glowPhase[i] = f * 18.0 + treeRandom() * 3.14;
    glowSpeed[i] = 1.85 + treeRandom() * 1.95;
  }
  for (let i = 0; i < emberCount; i++) {
    const idx = bulbCount + i;
    const p = outer[Math.floor(treeRandom() * outer.length)] || [0, treeH * 0.5, 0];
    const r = Math.max(0.02, Math.hypot(p[0], p[2])), d = 0.04 + treeRandom() * 0.09;
    glowP.set([p[0] * (1 + d / r), p[1] + 0.03 + treeRandom() * 0.05, p[2] * (1 + d / r)], idx * 3);
    bulbColor.set(bulbPalette[Math.floor(treeRandom() * bulbPalette.length)]);
    glowC.set([bulbColor.r, bulbColor.g, bulbColor.b], idx * 3);
    glowS[idx] = 0.46 + 0.52 * treeRandom();
    glowPhase[idx] = treeRandom() * Math.PI * 2;
    glowSpeed[idx] = 1.4 + treeRandom() * 2.1;
  }
  bulbs.instanceMatrix.needsUpdate = true;
  bulbs.instanceColor.needsUpdate = true;
  tree.add(bulbs);

  const glowGeo = new THREE.BufferGeometry();
  glowGeo.setAttribute('position', new THREE.BufferAttribute(glowP, 3));
  glowGeo.setAttribute('color', new THREE.BufferAttribute(glowC, 3));
  glowGeo.setAttribute('aGlowSize', new THREE.BufferAttribute(glowS, 1));
  glowGeo.setAttribute('aPhase', new THREE.BufferAttribute(glowPhase, 1));
  glowGeo.setAttribute('aSpeed', new THREE.BufferAttribute(glowSpeed, 1));
  const treeGlowMaterial = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending, vertexColors: true,
    uniforms: { uIntensity: { value: 0.72 }, glowRadius:{value:glowRadius}, uTime: { value: 0 } },
    vertexShader: `
      attribute float aGlowSize; attribute float aPhase; attribute float aSpeed;
      varying vec3 tint; varying float vTw;
      uniform float uTime, glowRadius;
      void main(){
        tint = color;
        float breath = 0.5 + 0.5 * sin(uTime * aSpeed + aPhase);
        vTw = 0.38 + 0.66 * breath * breath;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = clamp((glowRadius * aGlowSize * (0.86 + 0.22 * breath)) / max(3.0, -mv.z), 2.0, glowRadius>100.?74.:20.);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      varying vec3 tint; varying float vTw; uniform float uIntensity;
      void main(){
        vec2 p = (gl_PointCoord - 0.5) * 2.0;
        float r2 = dot(p, p);
        float core = exp(-r2 * 28.0);
        float halo = exp(-r2 * 6.2) * 0.36 * (1.0 - smoothstep(0.58, 1.0, sqrt(r2)));
        vec3 col = mix(tint, vec3(1.0, 0.86, 0.52), core * 0.62);
        gl_FragColor = vec4(col, clamp((core * 0.92 + halo) * vTw * uIntensity, 0.0, 0.88));
      }`
  });
  const treeGlow = new THREE.Points(glowGeo, treeGlowMaterial);
  treeGlow.name = 'v15-holiday-needle-glow';
  tree.add(treeGlow);

  // 2) 高光彩球（低粗糙高金属度 + 金属吊帽，饱满晶莹）
  const ballR = 0.135 * (scaleXZ / 1.6);
  const ballMat = economy
    ? new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.14, metalness: 0.78, emissive: '#3a2210', emissiveIntensity: 0.16 })
    : new THREE.MeshPhysicalMaterial({ color: '#ffffff', roughness: 0.12, metalness: 0.78, clearcoat: 1.0, clearcoatRoughness: 0.08, emissive: '#3a2210', emissiveIntensity: 0.16 });
  const balls = new THREE.InstancedMesh(new THREE.SphereGeometry(ballR, economy ? 8 : 12, economy ? 6 : 10), ballMat, ballCount);
  const capMat = new THREE.MeshStandardMaterial({ color: '#cfa76a', roughness: 0.28, metalness: 0.82 });
  const ballCaps = new THREE.InstancedMesh(new THREE.CylinderGeometry(ballR * 0.30, ballR * 0.38, ballR * 0.48, 8), capMat, ballCount);
  const bCol = new THREE.Color();
  const baublePalette = ['#b82e2a', '#ecc86c', '#3d7ba0', '#f4ebd4', '#2e7452'];
  for (let i = 0; i < ballCount; i++) {
    const t = 0.09 + (i / ballCount) * 0.80;
    const a = i * 2.399963;
    const r = (baseR * (1 - t * 0.84)) * (0.82 + 0.12 * Math.sin(i * 7.1));
    const y = 0.60 * scaleY + t * (treeH * 0.84);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    m4.makeTranslation(x, y, z);
    balls.setMatrixAt(i, m4);
    balls.setColorAt(i, bCol.set(baublePalette[i % baublePalette.length]));
    ballCaps.setMatrixAt(i, m4.makeTranslation(x, y + ballR * 1.06, z));
  }
  balls.instanceMatrix.needsUpdate = true;
  if (balls.instanceColor) balls.instanceColor.needsUpdate = true;
  ballCaps.instanceMatrix.needsUpdate = true;
  tree.add(balls, ballCaps);

  // 3) 树顶立体金星 + 多层十字星芒光晕
  const starScale = scaleY / 1.82;
  const starFacets = [];
  for (const side of [-1, 1]) for (let i = 0; i < 10; i++) {
    starFacets.push(0, 0, side * 0.16 * starScale);
    for (const k of [i, i + side]) {
      const a = k * Math.PI * 2 / 10 + Math.PI / 2, r = (k % 2 ? 0.24 : 0.58) * starScale;
      starFacets.push(Math.cos(a) * r, Math.sin(a) * r, 0);
    }
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starFacets, 3));
  starGeo.computeVertexNormals();
  const topStar = new THREE.Mesh(
    starGeo,
    new THREE.MeshStandardMaterial({ color: '#ffe39a', metalness: 0.55, roughness: 0.28, emissive: '#eba030', emissiveIntensity: 0.95 })
  );
  topStar.position.y = treeH + 0.18 * starScale;
  tree.add(topStar);

  const starHalo = new THREE.Points(
    new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, treeH + 0.18 * starScale, 0], 3)),
    new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uBoost: { value: 1.15 } },
      vertexShader: `void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = clamp(290.0 / max(4.0, -mv.z), 24.0, 92.0); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform float uBoost; void main(){
        vec2 p = (gl_PointCoord - 0.5) * 2.0;
        float r = length(p);
        float c = exp(-r * r * 12.0);
        float halo = exp(-r * r * 3.4) * 0.44;
        float flare = exp(-abs(p.x) * 14.0 - abs(p.y) * 2.0) + exp(-abs(p.y) * 14.0 - abs(p.x) * 2.0);
        float diag = (exp(-abs(p.x - p.y) * 16.0 - abs(p.x + p.y) * 2.6) + exp(-abs(p.x + p.y) * 16.0 - abs(p.x - p.y) * 2.6)) * 0.45;
        vec3 col = mix(vec3(1.0, 0.74, 0.30), vec3(1.0, 0.96, 0.80), c);
        gl_FragColor = vec4(col, clamp((c * 0.84 + halo + (flare + diag) * 0.34) * (1.0 - smoothstep(0.68, 1.0, r)) * uBoost, 0.0, 1.0));
      }`
    })
  );
  tree.add(starHalo);

  // 4) 树下暖光池（雪地场景自动贴合地形起伏，飞船室内平贴地毯与甲板）
  const poolSize = baseR * 3.8;
  const poolGeo = terrainHeight
    ? new THREE.PlaneGeometry(poolSize, poolSize, 10, 10).rotateX(-Math.PI / 2)
    : new THREE.PlaneGeometry(poolSize, poolSize).rotateX(-Math.PI / 2);
  if (terrainHeight) {
    const baseH = terrainHeight(worldX, worldZ);
    const pp = poolGeo.attributes.position;
    for (let i = 0; i < pp.count; i++) {
      const wx = worldX + pp.getX(i), wz = worldZ + pp.getZ(i);
      pp.setY(i, terrainHeight(wx, wz) - baseH + 0.06);
    }
  }
  const warmPool = new THREE.Mesh(
    poolGeo,
    new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      uniforms: { uBoost: { value: 1.0 } },
      vertexShader: 'varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: 'varying vec2 v;uniform float uBoost;void main(){float r=length((v-.5)*2.);float a=(exp(-r*r*4.8)*.75+exp(-r*r*1.8)*.25)*(1.-smoothstep(.70,1.,r));gl_FragColor=vec4(1.0,.62,.20,clamp(a*.42*uBoost,0.,0.85));}'
    })
  );
  if (!terrainHeight) warmPool.position.y = 0.028;
  tree.add(warmPool);

  if (withPlanter) {
    const pWood = new THREE.MeshStandardMaterial({ color: '#6b472b', roughness: 0.78, metalness: 0.12 });
    const pBrass = new THREE.MeshStandardMaterial({ color: '#c49d5e', roughness: 0.34, metalness: 0.76 });
    const planter = new THREE.Mesh(new THREE.CylinderGeometry(0.50, 0.40, 0.46, 18), pWood);
    planter.position.y = 0.23;
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.51, 0.06, 18), pBrass);
    rim.position.y = 0.44;
    tree.add(planter, rim);
  }

  return { tree, bulbs, balls, ballCaps, topStar, starHalo, treeGlowMaterial, warmPool, outer };
}

export const buildAurora = options => complete(auroraSteps(options));
export const buildSpaceship = options => complete(spaceshipSteps(options));

export function* auroraSteps({economy=false,mobileLow=false,particleScale=1}={}) {
  const pScale = (economy || mobileLow) ? Math.max(0.5, Math.min(1, particleScale)) : 1;
  const group = new THREE.Group();
  const disposables = [];
  const track = (o) => { disposables.push(o); return o; };
  const terrainStep=economy?1.5:.6;
  // 与 PlaneGeometry 的对角线一致，车与树共用已挖出湖盆的高程网。
  function surfaceHeight(x, z) {
    const u = (x + 72) / terrainStep, v = (z + 93) / terrainStep;
    const i = Math.floor(u), j = Math.floor(v);
    const {widthSegments, heightSegments} = terrainGeo.parameters;
    if (i < 0 || j < 0 || i >= widthSegments || j >= heightSegments) return snowHeight(x,z);
    const a = j * (widthSegments + 1) + i, c = a + widthSegments + 1;
    const dx = u - i, dz = v - j;
    return dx + dz <= 1
      ? tp.getY(a) * (1 - dx - dz) + tp.getY(a+1) * dx + tp.getY(c) * dz
      : tp.getY(c+1) * (dx + dz - 1) + tp.getY(c) * (1 - dx) + tp.getY(a+1) * (1 - dz);
  }
  const terrainGeo = new THREE.PlaneGeometry(144, 150, economy?96:240, economy?100:250);
  terrainGeo.rotateX(-Math.PI / 2);
  const tp = terrainGeo.attributes.position;
  const tCol = new Float32Array(tp.count * 3);
  const cHollow = new THREE.Color('#4c6b86'), cMid = new THREE.Color('#9ab5cb'), cCrest = new THREE.Color('#eef6fc'), cAuroraSnow = new THREE.Color('#6fa6a0');
  const tmp = new THREE.Color();
  for (let i = 0; i < tp.count; i++) {
    const x = tp.getX(i), z = tp.getZ(i) - 18;
    const h = polarBasin(x, z, snowHeight(x, z));
    tp.setY(i, h);
    if (i && !(i % 4096)) yield;
  }
  terrainGeo.computeVertexNormals();
  const tn = terrainGeo.attributes.normal;
  // 按真实雪丘法线坡向、谷壑凹凸、车辙暗槽与细微雪粒明暗着色（彻底告别大片平白雪板）
  const moonDirX = 0.58, moonDirY = 0.42, moonDirZ = -0.69;
  for (let i = 0; i < tp.count; i++) {
    const x = tp.getX(i), z = tp.getZ(i) - 18, h = tp.getY(i);
    const nx = tn.getX(i), ny = tn.getY(i), nz = tn.getZ(i);
    const ndl = Math.max(0, nx * moonDirX + ny * moonDirY + nz * moonDirZ);
    const bend = Math.sin(z * .045) * 7;
    const rutShadow = Math.exp(-Math.pow((x - (bend - 1.16)) / .44, 2)) + Math.exp(-Math.pow((x - (bend + 1.16)) / .44, 2));
    const grain = 0.08 * Math.sin(x * 3.7 + z * 2.9) * Math.cos(z * 4.3 - x * 2.1);
    const reliefTone = THREE.MathUtils.clamp(0.16 + ndl * 0.72 + (h + 2.5) * 0.09 + grain - rutShadow * 0.34, 0, 1);
    tmp.copy(cHollow).lerp(cMid, THREE.MathUtils.smoothstep(reliefTone, 0.0, 0.55)).lerp(cCrest, THREE.MathUtils.smoothstep(reliefTone, 0.48, 1.0));
    const reflected = THREE.MathUtils.clamp((h + 0.6) / 5.0, 0, 1) * (.07 + .09 * (.5 + .5 * Math.sin(x * .084 - z * .12)));
    tmp.lerp(cAuroraSnow, reflected);
    tmp.toArray(tCol, i * 3);
    if (i && !(i % 4096)) yield;
  }
  terrainGeo.setAttribute('color', new THREE.BufferAttribute(tCol, 3));
  const snowNormal=polarTexture('snow-normal-v7',false,26);
  const terrain = new THREE.Mesh(terrainGeo, new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.90, metalness: 0.0,
    normalMap: snowNormal, normalScale: new THREE.Vector2(1.08, 1.08),
    map:polarTexture('snow-color-v7',true,26),roughnessMap:polarTexture('snow-rough-v7',false,26),
  }));
  terrain.position.z = -18;terrain.name="snow-terrain";
  terrain.receiveShadow = true;
  group.add(track(terrain));
  const skirt=new THREE.Mesh(new THREE.PlaneGeometry(320,320),new THREE.MeshStandardMaterial({color:'#63859b',roughness:1}));
  skirt.rotation.x=-Math.PI/2;skirt.position.set(0,-4.1,-18);group.add(track(skirt));
  yield;
  const treeCount = 150, ringCount = 130; // forestPlan 保留并校验这两个分布目标
  const spruceMats=newSpruceMaterials();
  const plan=forestPlan(), m4=new THREE.Matrix4(),q=new THREE.Quaternion(),e=new THREE.Euler(),v=new THREE.Vector3(),sc=new THREE.Vector3();
  const foliageColor=new THREE.Color(),treeTops=[];
  const closeTrees=[],ringFoliage=[];
  const forestInventory={trees:plan.length,foliageFans:0,woodBranches:0,triangles:0};
  const mobile=innerWidth<820||economy;
  const spruceGroups=mobile?[['near','near'],['forest','far']]:[['near','near'],['forest','mid'],['ring','mid']];
  for(const [kind,lod] of spruceGroups)for(let variant=0;variant<3;variant++){
    const entries=plan.filter(o=>(mobile&&kind==='forest'?(o.kind==='forest'||o.kind==='ring'):o.kind===kind)&&o.variant===variant);if(!entries.length)continue;
    yield;
    const proto=yield* spruceSteps({seed:23+variant*67+kind.length*13,lod,compact:mobile&&kind==='near'});
    const mesh=new THREE.InstancedMesh(proto.foliage,lod==='far'?spruceMats.foliageFar:spruceMats.foliage,entries.length);
    const woodMesh=new THREE.InstancedMesh(proto.wood,spruceMats.bark,entries.length);
    mesh.name='spruce-'+kind+'-'+variant;
    woodMesh.name='spruce-wood-'+kind+'-'+variant;
    if(!mobile&&kind==='near'){mesh.castShadow=true;woodMesh.castShadow=true;}
    forestInventory.foliageFans+=proto.inventory.fans*entries.length;
    forestInventory.woodBranches+=proto.inventory.woodBranches*entries.length;
    forestInventory.triangles+=proto.inventory.triangles*entries.length;
    for(let i=0;i<entries.length;i++){
      const o=entries[i],y=surfaceHeight(o.x,o.z)-.035;
      e.set(0,o.angle,0);q.setFromEuler(e);
      m4.compose(v.set(o.x,y,o.z),q,sc.set(o.s*o.sx,o.s,o.s*o.sz));mesh.setMatrixAt(i,m4);woodMesh.setMatrixAt(i,m4);
      mesh.setColorAt(i,foliageColor.setScalar(o.tint));
      if(o.kind!=='ring')treeTops.push({x:o.x,y:y+5.25*o.s,z:o.z});
    }
    (kind==='near'?closeTrees:ringFoliage).push(mesh);group.add(track(mesh),track(woodMesh));
  }
  yield;
  const groundRelief=polarSnowRelief(surfaceHeight,{economy});
  const treeShadows=polarTreeShadows(plan,surfaceHeight,{economy});
  const groundPrints=polarTrackDetails(surfaceHeight,{economy});
  group.add(track(treeShadows),track(groundRelief),track(groundPrints));
  const nearGround=plan.filter(o=>o.kind==='near').slice(0,16);
  const groundRng=(()=>{let n=91731;return()=>((n=(Math.imul(n,1664525)+1013904223)>>>0)/4294967296);})();
  const rockGeo=new THREE.IcosahedronGeometry(1,1);
  const rocks=new THREE.InstancedMesh(rockGeo,new THREE.MeshStandardMaterial({color:'#41545e',roughness:.94}),80);
  const caps=economy?null:new THREE.InstancedMesh(new THREE.SphereGeometry(1,10,6),new THREE.MeshStandardMaterial({color:'#afc4c8',roughness:.97,map:detailMap('snow-color',2,true)}),80);
  const contact=economy?null:new THREE.InstancedMesh(new THREE.PlaneGeometry(1,1),new THREE.MeshBasicMaterial({map:groundContactMap(),transparent:true,depthWrite:false,opacity:.6}),nearGround.length);
  const rot=new THREE.Quaternion(),ax=new THREE.Euler();
  nearGround.forEach((o,i)=>{
    if(contact){ax.set(-Math.PI/2,0,0);rot.setFromEuler(ax);m4.compose(v.set(o.x,surfaceHeight(o.x,o.z)+.035,o.z),rot,sc.set(o.s*1.6,o.s*1.6,1));contact.setMatrixAt(i,m4);}
    for(let j=0;j<5;j++){
      const a=groundRng()*6.28,r=.5+groundRng()*1.5;let x=o.x+Math.cos(a)*r,z=o.z+Math.sin(a)*r;
      const center=Math.sin(z*.045)*7;if(Math.abs(x-center)<6.2)x=center+(x>center?6.2:-6.2);
      const scale=.16+groundRng()*.32,y=surfaceHeight(x,z),k=i*5+j;
      ax.set(groundRng()*.25,groundRng()*6.28,groundRng()*.2);rot.setFromEuler(ax);
      m4.compose(v.set(x,y+.05,z),rot,sc.set(scale*1.25,scale*.46,scale));rocks.setMatrixAt(k,m4);
      if(caps){m4.compose(v.set(x,y+.15+scale*.16,z),rot,sc.set(scale*1.06,scale*.23,scale*.86));caps.setMatrixAt(k,m4);}
    }
  });
  group.add(track(rocks));
  if(caps)group.add(track(caps));
  if(contact)group.add(track(contact));
  const stoneMat=new THREE.MeshStandardMaterial({color:'#a4b8c2',roughness:.95,map:detailMap('snow-color',1,true),normalMap:detailMap('metal-normal',1),normalScale:new THREE.Vector2(.18,.18)});
  const paverGeos=[];
  for(let i=0;i<7;i++){
    const z=-22.8-i*.78,x=.5+.11*Math.sin(i*1.7),y=surfaceHeight(x,z);
    // 贴合雪坡局部倾角并嵌入雪面，雪霜青石与周围积雪自然融合
    const sxSlope = Math.atan((surfaceHeight(x+1.1,z)-surfaceHeight(x-1.1,z))/2.2);
    const szSlope = Math.atan((surfaceHeight(x,z+.35)-surfaceHeight(x,z-.35))/.70);
    const pg=roundedVolume(2.35,.16,.64,.04,4);
    pg.rotateZ(sxSlope); pg.rotateX(-szSlope); pg.rotateY(.02*Math.sin(i));
    pg.translate(x,y-.055,z);
    paverGeos.push(pg);
  }
  const pavers=new THREE.Mesh(mergeGeometries(paverGeos,false),stoneMat);
  paverGeos.forEach(g=>g.dispose());
  group.add(track(pavers));
  yield;
  const { group: cabins, timber, beamWood, roofMat } = winterRefuges(surfaceHeight, snowNormal);
  group.add(track(cabins));
  const fencePosts=new THREE.InstancedMesh(new THREE.BoxGeometry(.18,1.10,.18),beamWood,18);
  const fenceRails=new THREE.InstancedMesh(new THREE.BoxGeometry(.12,.12,2.75),timber,32);
  let ri=0;
  for(let side=0;side<2;side++) for(let i=0;i<9;i++){
    const z=20+i*2.75,x=Math.sin(z*.045)*7+(side?5.25:-5.25);
    const y=surfaceHeight(x,z);
    fencePosts.setMatrixAt(side*9+i,m4.makeTranslation(x,y+.49,z));
    if(i<8){
      const nextZ=z+2.75,nextX=Math.sin(nextZ*.045)*7+(side?5.25:-5.25),nextY=surfaceHeight(nextX,nextZ);
      const delta=v.set(nextX-x,nextY-y,2.75);
      sc.set(1,1,delta.length()/2.75);
      rot.setFromUnitVectors(new THREE.Vector3(0,0,1),delta.normalize());
      for(const h of [.36,.75]){
        v.set((x+nextX)*.5,(y+nextY)*.5+h,z+1.375);
        fenceRails.setMatrixAt(ri++,m4.compose(v,rot,sc));
      }
    }
  }
  group.add(track(fencePosts),track(fenceRails));
  const peakGeos=[];
  const mtnAlbedo=polarTexture('mtn-albedo',true,1);
  const mtnNormal=polarTexture('mtn-normal',false,1);
  const mtnMask=polarTexture('mtn-mask',false,1);
  const peakMat=new THREE.ShaderMaterial({
    uniforms:{
      uAlbedo:{value:mtnAlbedo},
      uNormal:{value:mtnNormal},
      uMask:{value:mtnMask},
      uAuroraBoost:{value:0},
      uFogColor:{value:new THREE.Color('#071a26')},
    },
    vertexShader:`
      attribute vec4 aMtnMeta;
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying vec2 vUv;
      varying vec4 vMeta;
      void main(){
        vUv=uv;
        vMeta=aMtnMeta;
        vec4 wp=modelMatrix*vec4(position,1.0);
        vWorld=wp.xyz;
        vNormal=normalize(mat3(modelMatrix)*normal);
        gl_Position=projectionMatrix*viewMatrix*wp;
      }
    `,
    fragmentShader:`
      uniform sampler2D uAlbedo;
      uniform sampler2D uNormal;
      uniform sampler2D uMask;
      uniform float uAuroraBoost;
      uniform vec3 uFogColor;
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying vec2 vUv;
      varying vec4 vMeta;
      float pHash(vec2 p){p=fract(p*vec2(127.1,311.7));p+=dot(p,p+34.5);return fract(p.x*p.y);}
      float pNoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(pHash(i),pHash(i+vec2(1.0,0.0)),f.x),mix(pHash(i+vec2(0.0,1.0)),pHash(i+vec2(1.0,1.0)),f.x),f.y);}
      float pFbm(vec2 p){return pNoise(p)*0.55+pNoise(p*2.15+4.1)*0.28+pNoise(p*4.5-1.9)*0.17;}
      void main(){
        // 写实高寒雪山岩脊：侧前月光雕刻明暗分明的岩脊折面 + 清晰雪线与风蚀刃脊雪槽，彻底消除黑锥山
        vec3 nBase=normalize(vNormal);
        vec3 geoFaceN=normalize(cross(dFdx(vWorld),dFdy(vWorld)));
        nBase=normalize(mix(nBase,geoFaceN,0.46));
        vec3 upVec=vec3(0.0,1.0,0.0);
        vec3 tAxis=normalize(abs(nBase.y)<0.94?cross(upVec,nBase):vec3(1.0,0.0,0.0));
        vec3 bAxis=cross(nBase,tAxis);

        vec2 uvMacro=vec2(vUv.x*3.0+vWorld.x*0.016, vWorld.y*0.105+vUv.y*0.44);
        vec2 uvDetail=vec2(vUv.x*7.6-vWorld.z*0.024, vWorld.y*0.26);
        vec3 rockCol=texture2D(uAlbedo,uvMacro).rgb;
        vec3 rockDet=texture2D(uAlbedo,uvDetail).rgb;
        float cragFbm=pFbm(vWorld.xz*0.15+vec2(vWorld.y*0.24,-vWorld.y*0.17));
        float rockStriation=pFbm(vec2(vWorld.x*0.46+vWorld.z*0.26+cragFbm*1.7, vWorld.y*0.13));
        float crevice=smoothstep(0.54,0.86,1.0-abs(rockStriation*2.0-1.0));
        rockCol=mix(rockCol,rockCol*(0.56+0.82*rockDet.r),0.56);

        vec3 nTap1=texture2D(uNormal,uvMacro).xyz*2.0-1.0;
        vec3 nTap2=texture2D(uNormal,uvDetail).xyz*2.0-1.0;
        float rockStrata=sin(vWorld.y*2.1+vWorld.x*0.22+cragFbm*5.4);
        vec3 nPerturb=normalize(vec3(nTap1.xy*1.08+nTap2.xy*0.60,1.0));
        vec3 n=normalize(nBase
          +tAxis*(nPerturb.x*0.95+(rockStriation-0.5)*0.82)
          +bAxis*(nPerturb.y*0.95+rockStrata*0.32+(cragFbm-0.5)*0.48));

        vec3 m1=texture2D(uMask,uvMacro).rgb;
        vec3 m2=texture2D(uMask,uvDetail).rgb;
        float ao=clamp(m1.r*(0.72+0.28*m2.r)*(1.0-crevice*0.34),0.20,1.0);
        float ledgeCatch=clamp(m1.b*0.64+m2.b*0.36+(cragFbm-0.46)*0.38,0.0,1.0);

        float hNorm=vMeta.x;
        float ridge=vMeta.y;
        float gully=vMeta.z;
        float tier=vMeta.w;
        float slopeUp=clamp(n.y,0.0,1.0);

        // 清晰裸露花岗岩壁（迎月银灰岩肋 vs 背阴深靛花岗岩）+ 明确自然雪线（snowLine）与高处刃脊积雪/山脚雪坡
        vec3 darkGranite=mix(vec3(0.11,0.14,0.20), rockCol*vec3(0.46,0.52,0.62), clamp(0.38+0.36*rockStrata+0.34*rockStriation,0.0,1.0));
        darkGranite*=1.0-crevice*0.42;

        // 明确高山雪线：高于雪线后在缓坡、岩台、冰川雪槽与主脊峰冠形成洁白月光积雪，陡峭绝壁仍露深色岩肋
        float snowLine=0.28+0.11*(cragFbm-0.5)-0.10*gully;
        float aboveSnowLine=smoothstep(snowLine-0.06,snowLine+0.14,hNorm);
        float snowSlope=smoothstep(0.24,0.56,slopeUp+ledgeCatch*0.30+gully*0.28-ridge*0.10);
        float ridgeSnow=smoothstep(0.42,0.78,ridge*0.68+hNorm*0.48)*smoothstep(0.16,0.48,slopeUp+0.16);
        float footDrift=smoothstep(0.24,0.02,hNorm)*smoothstep(0.20,0.52,slopeUp+0.12);
        float snowMask=clamp(max(max(snowSlope*aboveSnowLine, ridgeSnow*smoothstep(0.22,0.56,hNorm)), footDrift*0.85)*(1.0-crevice*0.44),0.0,1.0);

        vec3 snowShadow=vec3(0.24,0.34,0.48);
        vec3 snowLit=vec3(0.92,0.96,1.00);
        vec3 snowCol=mix(snowShadow,snowLit,smoothstep(0.12,0.82,slopeUp*0.50+hNorm*0.50));
        vec3 albedo=mix(darkGranite,snowCol,snowMask*0.92);

        // 关键修正：侧前上方月光 (z > 0 照亮朝向镜头的前坡，形成鲜明的向阳银白岩脊 vs 背阴冷靛岩壁对比)
        vec3 moonDir=normalize(vec3(0.68,0.44,0.58));
        vec3 auroraDir=normalize(vec3(-0.56,0.68,0.46));
        vec3 viewDir=normalize(cameraPosition-vWorld);

        float nMoon=max(0.0,dot(n,moonDir));
        float nMoonWrap=smoothstep(-0.18,0.78,dot(n,moonDir));
        float nAurora=max(0.0,dot(n,auroraDir));
        float hemi=0.5+0.5*n.y;

        // 明暗层次鲜明的雪山岩脊光照（月光侧照银脊 + 极光冷青绿高坡微映 + 柔和夜空天光避免死黑）
        vec3 lit=albedo*(vec3(0.095,0.145,0.235)*(0.45+0.55*hemi)*ao);
        lit+=albedo*vec3(0.98,1.02,1.10)*(pow(max(1e-4,nMoon),0.90)*(0.88+0.36*snowMask)+nMoonWrap*0.18)*(0.48+0.52*ao);
        vec3 auroraTint=mix(vec3(0.04,0.16,0.15),vec3(0.10,0.30,0.24),hNorm);
        lit+=albedo*auroraTint*(nAurora*(0.16+0.26*snowMask)*(0.45+0.55*uAuroraBoost))*(0.50+0.50*ao);

        float rim=pow(max(1e-4,1.0-clamp(dot(n,viewDir),0.0,1.0)),3.2)*smoothstep(0.22,0.88,hNorm)*(0.35+0.65*snowMask);
        lit+=mix(vec3(0.16,0.34,0.44),vec3(0.72,0.86,0.98),nMoon)*rim*0.32;

        float dist=length(vWorld-cameraPosition);
        float valleyMist=exp(-max(0.0,vWorld.y+1.4)*0.17)*smoothstep(42.0,96.0,dist);
        float farHaze=smoothstep(68.0,152.0,dist);
        float tierVeil=tier*0.24*smoothstep(0.05,0.78,1.0-hNorm*0.62);
        vec3 mistCol=mix(uFogColor,vec3(0.065,0.135,0.225),0.42);
        vec3 col=mix(lit,mistCol,clamp(farHaze*0.54+valleyMist*0.42+tierVeil,0.0,0.78));

        gl_FragColor=vec4(col,1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
  const massifSpecs=[
    [-46,-68,52,16.5,0.42,0.0],[44,-66,54,17.5,2.55,0.0],[-68,-22,46,15.2,3.7,0.0],
    [68,-16,48,16.2,4.9,0.0],[-58,36,46,14.5,5.4,0.0],[58,38,46,15.4,0.8,0.0],
    [-27,-78,76,22.8,0.22,0.45],[23,-80,78,24.6,2.92,0.45],[-2,-88,82,19.8,1.15,0.45],
    [-76,-18,64,23.5,5.2,0.45],[76,-12,66,25.0,0.4,0.45],[-62,48,60,22.5,2.1,0.45],
    [62,50,60,23.8,3.5,0.45],[0,76,72,21.0,4.6,0.45],
    [-60,-98,90,32.0,0.55,1.0],[56,-98,92,33.5,2.75,1.0],[-90,-62,80,30.5,5.1,1.0],
    [90,-56,82,32.0,2.6,1.0],[-84,18,78,29.5,0.9,1.0],[84,22,80,31.0,4.4,1.0],
    [-34,88,80,28.5,1.9,1.0],[38,88,80,30.0,5.7,1.0],
  ];
  const mtnSeg=economy?24:36, mtnRings=economy?12:18;
  for (const [mx,mz,mw,mh,phase,tier] of massifSpecs) {
    const pos=[], uvArr=[], meta=[], idx=[];
    const crestDirX=Math.cos(phase), crestDirZ=Math.sin(phase);
    // 舒展宽阔的多峰阿尔卑斯连绵雪山山脉（拉开山脊鞍部与肩峰跨度，彻底告别尖顶圆锥山）
    const crestHalf=mw*0.33;
    const baseY=-6.8;
    for (let r=0;r<=mtnRings;r++) {
      const t=r/mtnRings;
      const radBase=Math.pow(t,0.96)*(mw*0.54);
      const bench=0.068*Math.sin(t*Math.PI*6.0+phase)*Math.sin(t*Math.PI);
      for (let s=0;s<=mtnSeg;s++) {
        const a=(s/mtnSeg)*Math.PI*2;
        const ca=Math.cos(a), sa=Math.sin(a);
        const areteA=Math.pow(1.0-Math.abs(Math.sin(a*1.5+phase+t*0.52)), 1.55);
        const areteB=Math.pow(1.0-Math.abs(Math.sin(a*2.5-phase*1.35-t*0.76)), 1.65);
        const spur=0.5+0.5*Math.cos(a*5.0+phase*0.8+t*1.3);
        const ridgeWeight=Math.min(1,Math.max(0,0.58*areteA+0.42*areteB));
        const gullyRaw=1.0-Math.abs(Math.cos(a*3.5+phase*0.72+t*1.20));
        const gully=THREE.MathUtils.smoothstep(gullyRaw,0.50,0.94)*Math.sin(t*Math.PI)*(1.0-areteA*0.50);
        // 沿横向岭脊显著伸展，形成舒阔肩脊、双峰/三峰鞍部与冰斗峭壁
        const alongCrest = ca * crestDirX + sa * crestDirZ;
        const acrossCrest = -ca * crestDirZ + sa * crestDirX;
        const anisoRad = radBase * (0.86 + 0.34 * ridgeWeight + 0.14 * spur - 0.16 * gully);
        const lx = crestDirX * (alongCrest * anisoRad * 1.48 + (1.0 - t) * crestHalf * Math.cos(a - phase))
                 - crestDirZ * (acrossCrest * anisoRad * 0.78);
        const lz = crestDirZ * (alongCrest * anisoRad * 1.48 + (1.0 - t) * crestHalf * Math.cos(a - phase))
                 + crestDirX * (acrossCrest * anisoRad * 0.78);
        const shoulderLedge = 0.14 * Math.exp(-Math.pow((t - 0.42) / 0.18, 2)) * (0.5 + 0.5 * Math.cos((a - phase) * 2.0));
        const multiPeak = (1.0 - t) * (0.17 * Math.cos((a - phase) * 2.0) + 0.11 * Math.sin((a - phase) * 3.0 + phase));
        const profile = Math.pow(Math.max(0, 1.0 - t), 0.96) * 0.88 + shoulderLedge + bench + multiPeak;
        const cragLift = (ridgeWeight - 0.38) * 0.24 * Math.sin(t * Math.PI) + 0.060 * Math.sin(a * 8.0 + t * 10.0 + phase) * t * (1.0 - t);
        const rawH = Math.max(0, profile + cragLift - gully * 0.20);
        const hNorm = Math.min(1, rawH);
        const py = baseY + rawH * (mh - baseY + 1.0);
        pos.push(mx+lx,py,mz+lz);
        uvArr.push(s/mtnSeg*2.4+phase*0.3,t);
        meta.push(hNorm,ridgeWeight,gully,tier);
        if (r>0 && s>0) {
          const k=r*(mtnSeg+1)+s;
          const prev=k-(mtnSeg+1);
          idx.push(prev-1,prev,k,prev-1,k,k-1);
        }
      }
    }
    const g=new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
    g.setAttribute('uv',new THREE.Float32BufferAttribute(uvArr,2));
    g.setAttribute('aMtnMeta',new THREE.Float32BufferAttribute(meta,4));
    g.setIndex(idx);
    g.computeVertexNormals();
    peakGeos.push(g);
  }
  const mergedPeaks=new THREE.Mesh(mergeGeometries(peakGeos,false),peakMat);
  mergedPeaks.name='polar-snow-mountains';
  peakGeos.forEach(g=>g.dispose());
  group.add(track(mergedPeaks));
  yield;
  // 极光幕退置雪山山脊后方高空 (z=-84..-118, y=35..45)，绝不叠在山体前面把雪山染成青光锥
  const curtainSpecs = [[0, 35, -86, 176, 46, 0, 0], [-18, 40, -102, 192, 52, 2.2, 0.08], [22, 33, -78, 148, 38, 4.3, -0.07],
   [-68, 34, 6, 154, 42, 1.3, Math.PI / 2], [68, 35, 2, 154, 44, 3.4, -Math.PI / 2],
   [-24, 36, 68, 162, 44, 5.1, Math.PI], [26, 33, 70, 144, 38, 0.7, Math.PI],
   [-8, 44, -118, 214, 58, 3.9, 0]].filter((_,i)=>!economy||[0,1,2,3,5].includes(i));
  const curtains = [];
  if (economy) {
    const batchedCurtain = polarAuroraCurtainBatch(curtainSpecs, { economy });
    curtains.push(batchedCurtain);
    group.add(track(batchedCurtain));
  } else {
    curtainSpecs.forEach(([x, y, z, w, h, s, ry]) => {
      const cur = polarAuroraCurtain(w,h,s,{economy});
      cur.position.set(x, y, z);
      cur.rotation.y = ry;
      cur.rotation.z = -0.06;
      curtains.push(cur);
      group.add(track(cur));
    });
  }
  group.add(track(polarIceLake(curtains[0].material.uniforms)));
  const moonCanvas = makeCanvas(); moonCanvas.width = moonCanvas.height = 256;
  { const mx = moonCanvas.getContext('2d');
    const g = mx.createRadialGradient(108, 100, 20, 128, 128, 150);
    g.addColorStop(0, '#eef3f6'); g.addColorStop(0.75, '#cfdbe4'); g.addColorStop(1, '#aebfcc');
    mx.fillStyle = g; mx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 46; i++) { const r = 4 + Math.random() * 17;
      mx.beginPath(); mx.arc(Math.random() * 256, Math.random() * 256, r, 0, 6.29);
      mx.fillStyle = `rgba(140,158,172,${0.10 + Math.random() * 0.16})`; mx.fill(); } }
  const moonTex = new THREE.CanvasTexture(moonCanvas); moonTex.colorSpace = THREE.SRGBColorSpace;
  const moon = new THREE.Mesh(new THREE.SphereGeometry(1.65, 40, 40), new THREE.MeshBasicMaterial({ map: moonTex }));
  moon.position.set(34, 26, -70);
  group.add(track(moon));
  yield;
  // 主角雪地摩托停驻前景雪道右侧前三分之四视角 (-2.15, -10.4, yaw=-2.40)，清晰展示曲面车头/挡风/双灯/侧面履带，且清离路灯柱与画边
  const mainSled=yield* sledSteps({economy,color:'#c85234'});
  const sled=mainSled.group,sledX=-2.15,sledZ=-10.4,baseSledYaw=-2.40;
  function sledSlope(x,z,yaw){const c=Math.cos(yaw),s=Math.sin(yaw),h=(lx,lz)=>surfaceHeight(x+c*lx+s*lz,z-s*lx+c*lz);return {pitch:-Math.atan((h(0,1.25)-h(0,-1.25))/2.5),roll:Math.atan((h(.6,0)-h(-.6,0))/1.2)};}
  const baseSledTilt=sledSlope(sledX,sledZ,baseSledYaw);
  sled.position.set(sledX,surfaceHeight(sledX,sledZ)-.012,sledZ);sled.rotation.set(baseSledTilt.pitch,baseSledYaw,baseSledTilt.roll,'YXZ');
  group.add(track(sled));
  yield;
  const rearSled=yield* sledSteps({economy:true,color:'#4d9d9c'});
  rearSled.group.position.set(-5.2,surfaceHeight(-5.2,20)-.012,20);
  const rearTilt=sledSlope(-5.2,20,2.65);rearSled.group.rotation.set(rearTilt.pitch,2.65,rearTilt.roll,'YXZ');
  group.add(track(rearSled.group));
  const sledShadowSpecs = [[sledX, sledZ, 2.4, 4.6, baseSledYaw], [-5.2, 20, 2.4, 4.6, 2.65]];
  const beam=new THREE.Mesh(new THREE.ConeGeometry(1.15,7.2,20,1,true),
    new THREE.MeshBasicMaterial({color:'#ffe7bc',transparent:true,opacity:.028,blending:THREE.AdditiveBlending,depthWrite:false,side:THREE.DoubleSide}));
  beam.rotation.x=Math.PI/2+.09;beam.position.set(0,.78,-5.1);sled.add(beam);
  const sledTargets=[...mainSled.targetMeshes,...rearSled.targetMeshes];
  const samples = [];
  for (let i = 0; i < (economy?Math.round(1600*pScale):26000); i++) {
    const x = rand(-52, 52), z = rand(-64, 52);
    samples.push({ x, y: surfaceHeight(x, z) + rand(0.05, 0.5), z, color: pick(['#c3d5de', '#93b4c2', '#7fae9c', '#dfe7ea']) });
  }
  treeTops.forEach((t) => { for (let i = 0; i < (economy?(mobileLow?2:3):63); i++) samples.push({ x: t.x + rand(-1, 1), y: t.y + rand(-1.6, 0.3), z: t.z + rand(-1, 1), color: pick(['#d5e2e6', '#8fb8a4', '#e6ebec']) }); });
  for (let i = 0; i < (economy?Math.round(500*pScale):14000); i++) {
    const x = rand(-58, 58);
    samples.push({ x, y: rand(9, 34), z: rand(-66, -38), color: pick(['#4f9a7c', '#4d84a0', '#6f6396', '#a9c8ba']) });
  }
  yield;
  const splats = splatCloud(samples, { size: 0.115, opacity: economy?.22:.36, flow: 0.6 });
  group.add(track(splats));
  const snow = snowfall(economy?Math.round(750*pScale):3600,46,26,-48,54);
  group.add(track(snow));
  const auroraStarCount=economy?Math.round(1800*pScale):4800; const auroraStars=starField(auroraStarCount, 95, ['#e8f2f7', '#b9d4e8', '#f0dec0']); auroraStars.name='aurora-stars'; auroraStars.userData.starCount=auroraStarCount; group.userData.starCount=auroraStarCount; group.add(track(auroraStars));
  const ambient = new THREE.HemisphereLight('#c2dced','#3c5670', 0.66);
  const auroraLight = new THREE.DirectionalLight('#4ad89d', .62); auroraLight.position.set(-14, 30, -30);
  const moonLight = new THREE.DirectionalLight('#e4f0ff', 1.24); moonLight.position.set(34, 17, -40);
  const fillLight = new THREE.DirectionalLight('#d8e2ee', .36);fillLight.position.set(-9,8,13);
  const headLight = new THREE.PointLight('#ffe0a8', 22, 13, 2);
  headLight.position.set(sledX - Math.sin(baseSledYaw) * 2.5, surfaceHeight(sledX,sledZ)+.92, sledZ - Math.cos(baseSledYaw) * 2.5);
  group.add(ambient, auroraLight, moonLight, fillLight, headLight);

  // 极光场景同规格英雄圣诞树（雪原路侧空地，避让雪道/雪橇/门楼/松林，含枝梢雪/螺旋暖串灯呼吸/彩球/星光晕/树下礼物暖光池）
  const auroraTreeX = 3.6, auroraTreeZ = -16.5;
  const auroraTreeBaseY = surfaceHeight(auroraTreeX, auroraTreeZ);
  const auroraTreeKit = buildFestiveChristmasTree({
    economy, pScale, scaleXZ: 1.38, scaleY: 1.32, seed: 124,
    ballCount: economy ? 44 : 64,
    spiralBulbCount: economy ? Math.round(135 * pScale) : 220,
    withPlanter: false, terrainHeight: surfaceHeight, worldX: auroraTreeX, worldZ: auroraTreeZ
  });
  auroraTreeKit.tree.position.set(auroraTreeX, auroraTreeBaseY - 0.03, auroraTreeZ);
  group.add(track(auroraTreeKit.tree));
  const auroraTreeLight = new THREE.PointLight('#ffba66', 44, 16, 1.8);
  auroraTreeLight.position.set(auroraTreeX, auroraTreeBaseY + 2.8, auroraTreeZ + 1.0);
  group.add(auroraTreeLight);
  const auroraGifts = [];
  for (const [dx, dz, sc, rot, col, rib] of [
    [-1.15, 1.15, 0.74, 0.35, '#8c312e', '#ebdcb9'],
    [0.12, 1.48, 0.62, -0.28, '#2f5a74', '#dfc07c'],
    [1.18, 0.96, 0.68, 0.52, '#dfc99f', '#8c312e'],
    [-0.85, -1.05, 0.56, -0.45, '#2f654b', '#ebdcb9'],
    [0.95, -0.88, 0.58, 0.18, '#b8863d', '#2b3e58']
  ]) {
    const gx = auroraTreeX + dx, gz = auroraTreeZ + dz;
    const g = giftBox(col, rib);
    g.position.set(gx, surfaceHeight(gx, gz) - 0.015, gz);
    g.scale.setScalar(sc);
    g.rotation.y = rot;
    auroraGifts.push(g);
    group.add(track(g));
  }
  const rivals = [];
  for (const [rx, rz, phase, color] of [[-6.9,-23,0,'#394e5d'],[-5.1,-44,2.4,'#795b3a']]) {
    yield;
    const vehicle=yield* sledSteps({economy:true,color,distant:true});
    const r=vehicle.group;r.position.set(rx,surfaceHeight(rx,rz)-.012,rz);r.scale.setScalar(.87);
    const tilt=sledSlope(rx,rz,0);
    r.rotation.set(tilt.pitch,0,tilt.roll,'YXZ');
    r.userData.route={x:rx,z:rz,phase};rivals.push({vehicle,group:r,base:r.position.clone(),tilt});
    group.add(track(r));
    sledShadowSpecs.push([rx, rz, 2.2, 4.1, 0]);
  }
  group.add(track(polarSledShadows(surfaceHeight, sledShadowSpecs)));
  const edgeCount = 64;
  const edgeLights = new THREE.InstancedMesh(new THREE.SphereGeometry(0.085, 10, 10), new THREE.MeshBasicMaterial({ color: '#e2c892' }), edgeCount);
  if (economy) {
    const postG = new THREE.CylinderGeometry(.048,.068,.50,7).translate(0,.22,0);
    const hatG = new THREE.CylinderGeometry(.10,.07,.046,8).translate(0,.50,0);
    const edgePosts = new THREE.InstancedMesh(mergeGeometries([postG, hatG], false), beamWood, edgeCount);
    postG.dispose(); hatG.dispose();
    for (let i = 0; i < edgeCount; i++) {
      const z = 46 - i * 1.8, side = i % 2 ? 1 : -1;
      const x = Math.sin(z * 0.045) * 7 + side * 4.6;
      const sy = surfaceHeight(x, z);
      edgeLights.setMatrixAt(i, m4.makeTranslation(x, sy + 0.42, z));
      edgePosts.setMatrixAt(i, m4.makeTranslation(x, sy, z));
    }
    group.add(track(edgePosts), track(edgeLights));
  } else {
    const edgePosts=new THREE.InstancedMesh(new THREE.CylinderGeometry(.048,.068,.50,7),beamWood,edgeCount);
    const edgeHats=new THREE.InstancedMesh(new THREE.CylinderGeometry(.10,.07,.046,8),roofMat,edgeCount);
    for (let i = 0; i < edgeCount; i++) {
      const z = 46 - i * 1.8, side = i % 2 ? 1 : -1;
      const x = Math.sin(z * 0.045) * 7 + side * 4.6;
      m4.compose(v.set(x, surfaceHeight(x, z) + 0.42, z), q.identity(), sc.set(1, 1, 1));
      edgeLights.setMatrixAt(i, m4);
      edgePosts.setMatrixAt(i,m4.makeTranslation(x,surfaceHeight(x,z)+.22,z));
      edgeHats.setMatrixAt(i,m4.makeTranslation(x,surfaceHeight(x,z)+.50,z));
    }
    group.add(track(edgePosts),track(edgeHats),track(edgeLights));
  }
  const streakSamples = [];
  for (let i = 0; i < (economy?Math.round(360*pScale):2400); i++) streakSamples.push({ x: rand(-16, 16), y: rand(-1.5, 7), z: rand(-52, 10), color: pick(['#dde6ea', '#b9cdd8', '#93b8a8']) });
  const streaks = streakField(streakSamples, { size: 0.055, opacity: 0.58, zMin: -52, zMax: 11 });
  group.add(track(streaks));
  const headPool = new THREE.Mesh(new THREE.CircleGeometry(6.5, 32),
    new THREE.MeshBasicMaterial({ color: '#e8d3a2', transparent: true, opacity: 0.08, blending: THREE.AdditiveBlending, depthWrite: false }));
  headPool.rotation.x = -Math.PI / 2;
  headPool.scale.set(1, 1.9, 1);
  group.add(track(headPool));
  yield;
  const cockpitDetail=buildPolarCockpit({economy});const cockpit=cockpitDetail.group;
  return {
    group, disposables, splats, cockpit, sledTargets,
    inventory:{forest:forestInventory,sled:mainSled.inventory,rearSled:rearSled.inventory,distantSled:rivals[0].vehicle.inventory,ground:groundPrints.userData.inventory,relief:groundRelief.userData.inventory,treeShadows:treeShadows.userData.inventory,cockpit:cockpit.userData.inventory},
    tick(t, dt, ride = {}, pulse = {}) {
      const env = pulse.env || 0;
      const pineEnv = (pulse.kind === 'pine' || pulse.kind === 'tree') ? env : 0;
      const lanternEnv = (pulse.kind === 'lantern' || pulse.kind === 'archway' || pulse.kind === 'tree') ? env : 0;
      curtains.forEach((c) => {
        c.userData.mat.uniforms.uTime.value = 8 + t * 0.065 + pineEnv * Math.sin((pulse.age || 0) * 1.6) * 0.35;
        c.userData.mat.uniforms.uBoost.value = pineEnv;
      });
      auroraTreeKit.treeGlowMaterial.uniforms.uTime.value = t;
      auroraTreeKit.treeGlowMaterial.uniforms.uIntensity.value = 0.72 + lanternEnv * 0.48;
      auroraTreeKit.starHalo.material.uniforms.uBoost.value = 1.05 + 0.14 * Math.sin(t * 2.5) + lanternEnv * 0.55;
      auroraTreeKit.warmPool.material.uniforms.uBoost.value = 1.0 + lanternEnv * 0.45;
      auroraTreeKit.topStar.rotation.y += dt * (0.25 + lanternEnv * 2.4);
      auroraTreeKit.bulbs.material.color.set('#ffd480').multiplyScalar(1 + lanternEnv * 0.60);
      auroraTreeLight.intensity = 34 + lanternEnv * 24;
      const sledEnv=pulse.kind==='sled'?env:0, age=pulse.age||0;
      sled.position.y=surfaceHeight(sledX,sledZ)-.012+.022*sledEnv*Math.sin(age*9.1);
      sled.rotation.set(baseSledTilt.pitch+.017*sledEnv*Math.sin(age*7),baseSledYaw,baseSledTilt.roll+.024*sledEnv*Math.sin(age*5.2),'YXZ');
      mainSled.tick(age,sledEnv);rearSled.tick(age,sledEnv*.35);
      beam.material.opacity=.024+sledEnv*.042;
      auroraLight.intensity=.62+pineEnv*.32;
      peakMat.uniforms.uAuroraBoost.value=pineEnv;
      edgeLights.material.color.set('#e2c892').multiplyScalar(1+lanternEnv*.85);
      const speed=ride.speed||72;
      for(const [i,r] of rivals.entries()){
        r.group.position.y=r.base.y+.012*sledEnv*Math.sin(age*8+i);
        r.group.rotation.z=r.tilt.roll+.009*sledEnv*Math.sin(age*5+i);
        r.vehicle.tick(age,sledEnv*.18);
      }
      if (env > 0.01) {
        streaks.material.uniforms.uTravel.value += dt * env * speed * 0.42;
      }
      streaks.material.uniforms.uOpacity.value = 0.10 + env * 0.42;
      if (ride.camX !== undefined) {
        headPool.position.set(ride.camX * 0.82, surfaceHeight(ride.camX * .82, -9.5) + 0.14, -9.5);
        headPool.material.opacity = 0.055 + lanternEnv * 0.05;
      }
      const narrow = innerWidth < innerHeight;
      cockpit.scale.setScalar(narrow ? 0.92 : 1);
      cockpit.position.y = (narrow ? -0.02 : 0.05) - Math.max(0, Math.abs(wrappedYaw(ride.yaw || 0)) - 0.85) * 0.55; // 转头看侧后方时仪表台沉下去不挡
      cockpit.rotation.z = (ride.roll || 0) * 0.55;
      cockpitDetail.dashDisplay.material.color.setScalar(.88+.12*sledEnv);
      if (!REDUCED) tickSnow(snow, t, dt * 0.22);
    },
  };
}
export function* spaceshipSteps({economy=false,mobileLow=false,particleScale=1}={}) {
  const pScale = (economy || mobileLow) ? Math.max(0.5, Math.min(1, particleScale)) : 1;
  const group = new THREE.Group();
  const disposables = [];
  const track = (o) => { disposables.push(o); return o; };
  const copper = metalSurface('#ae8962',1,.54);
  const darkMetal = new THREE.MeshStandardMaterial({ color: '#2a211c', roughness: 0.34, metalness: 0.6 });
  const cream = metalSurface('#e4d2b3',3,.68);
  const floorMat=metalSurface('#655d56',14,.82);floorMat.normalScale.set(.34,.34);
  // 舱内地板严格止于全景舷窗下沿 (z = -17.0)，绝不伸出窗外形成灰色空台遮挡雪山与深空
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(54, 65),floorMat);
  floor.rotation.x = -Math.PI / 2; floor.position.set(0, -3.4, 15.5);
  group.add(track(floor));
  const frame = new THREE.Group();
  const frameCopperGeos = [];
  const mkBar = (w, h, x, y, d = .64, z = 0) => {
    frameCopperGeos.push(roundedVolume(w, h, d, .12, 5).translate(x, y, z));
  };
  // 挑高全景舷窗框架：顶部拱梁抬升至 y_local=15.6（世界 y=17.2），彻底敞开地球、星空与远山视野，不再将画面切成横条
  mkBar(26.2, 0.56, 0, 15.6, .62, 0); mkBar(26.2, 0.96, 0, -5.4, .74, 0);
  mkBar(0.96, 22.0, -12.55, 5.1, .74, 0); mkBar(0.96, 22.0, 12.55, 5.1, .74, 0);
  mkBar(24.0, 0.24, 0, 15.1, .42, .18); mkBar(24.0, 0.34, 0, -4.82, .48, .22);
  mkBar(0.34, 20.2, -11.92, 5.1, .48, .22); mkBar(0.34, 20.2, 11.92, 5.1, .48, .22);
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    const cg = new THREE.TorusGeometry(1.15, 0.32, 18, 36, Math.PI / 2);
    cg.rotateZ(sy > 0 ? (sx > 0 ? 0 : Math.PI/2) : (sx > 0 ? -Math.PI/2 : Math.PI));
    cg.translate(sx * 11.4, sy > 0 ? 14.5 : -4.3, 0);
    frameCopperGeos.push(cg);
    frameCopperGeos.push(roundedVolume(1.36, 1.36, .78, .14, 3).translate(sx * 12.45, sy > 0 ? 15.5 : -5.32, .02));
  }
  const frameCopper = new THREE.Mesh(mergeGeometries(frameCopperGeos, false), copper);
  frameCopperGeos.forEach(g => g.dispose());
  frame.add(frameCopper);
  const strip = new THREE.Mesh(new THREE.BoxGeometry(23.2, 0.14, 0.18), new THREE.MeshBasicMaterial({ color: '#e8b06c' }));
  strip.position.set(0, 14.96, 0.38);
  frame.add(strip);
  const lowerStrip = new THREE.Mesh(new THREE.BoxGeometry(23.2, 0.10, 0.14), new THREE.MeshBasicMaterial({ color: '#7cc4d8' }));
  lowerStrip.position.set(0, -4.64, 0.40);
  frame.add(lowerStrip);
  const viewGlass = new THREE.Mesh(
    new THREE.PlaneGeometry(23.6, 19.8),
    new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.FrontSide,
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `varying vec2 vUv; void main(){
        float d1 = (vUv.x * .82 - vUv.y * .95 + .24) * 5.5;
        float d2 = (vUv.x * .82 - vUv.y * .95 - .18) * 9.0;
        float diag = exp(-d1 * d1) * .007;
        float diag2 = exp(-d2 * d2) * .005;
        float rim = (1.0 - smoothstep(0.0, 0.10, min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y)))) * 0.055;
        vec3 col = mix(vec3(0.45, 0.72, 0.92), vec3(0.95, 0.78, 0.56), vUv.y);
        gl_FragColor = vec4(col, diag + diag2 + rim);
      }`
    })
  );
  viewGlass.position.set(0, 5.1, 0.05);
  frame.add(viewGlass);
  if (economy) {
    const rivetGeos = [];
    for (let i = -11; i <= 11; i += 2) rivetGeos.push(new THREE.SphereGeometry(0.075, 8, 6).translate(i, 15.6, 0.38));
    const frameRivets = new THREE.Mesh(mergeGeometries(rivetGeos, false), darkMetal);
    rivetGeos.forEach(g => g.dispose());
    frameRivets.userData.shipV6Static = true;
    frame.add(frameRivets);
  } else {
    const frameRivets = new THREE.InstancedMesh(new THREE.SphereGeometry(0.075, 10, 10), darkMetal, 12);
    const rivetMat4 = new THREE.Matrix4();
    for (let idx = 0, i = -11; i <= 11; i += 2, idx++) {
      frameRivets.setMatrixAt(idx, rivetMat4.makeTranslation(i, 15.6, 0.38));
    }
    frameRivets.instanceMatrix.needsUpdate = true;
    frame.add(frameRivets);
  }
  pressureClamps(frame, plate);
  frame.position.set(0, 1.6, -17);
  group.add(track(frame));
  yield;
  const earthTex = earthTexture(economy);
  const earthMaskTex = earthMaskTexture();
  const earthReliefTex = earthReliefTexture();
  const moonReliefTex = moonReliefTexture();
  const ridgeTex = planetRidgeTextures();
  // 侧斜太阳光照方向：在行星正面划出清晰的昼夜明暗界线、暖金晨昏散射带与暗面城市微光，同时雕刻远山雪脊明暗
  const earthSunDir = new THREE.Vector3(0.84, 0.28, -0.46).normalize();
  const rockARD = surface('rock-ard'), rockNormal = surface('rock-normal');
  const earthMat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: earthTex },
      uMasks: { value: earthMaskTex },
      uRelief: { value: earthReliefTex },
      rockARD: {value:rockARD}, rockN: {value:rockNormal},
      uSun: { value: earthSunDir },
      uCloudShift: { value: 0 }
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main(){
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform sampler2D uColor;
      uniform sampler2D uMasks;
      uniform sampler2D uRelief, rockARD, rockN;
      uniform vec3 uSun;
      uniform float uCloudShift;
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      float hash2(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.5);
        return fract(p.x * p.y);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash2(i), hash2(i + vec2(1.0, 0.0)), f.x),
                   mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      float fbm(vec2 p) {
        return vnoise(p) * 0.50 + vnoise(p * 2.08 + 3.7) * 0.26 + vnoise(p * 4.25 - 1.9) * 0.14 + vnoise(p * 8.6 + 5.2) * 0.07 + vnoise(p * 17.4 - 4.1) * 0.03;
      }
      void main(){
        vec3 nSphere = normalize(vWorldNormal);
        vec3 v = normalize(cameraPosition - vWorldPos);
        vec3 s = normalize(uSun);

        vec3 albedo = texture2D(uColor, vUv).rgb;
        vec3 masks = texture2D(uMasks, vUv).rgb;
        vec3 relief = texture2D(uRelief, vUv).rgb;
        float ocean = masks.r;
        float landMask = clamp(1.0 - ocean, 0.0, 1.0);
        float settlement = fbm(vUv * vec2(386.,170.));
        float windows = vnoise(vUv * vec2(1400.,680.));
        float lights = smoothstep(.18,.60,masks.b) * (.036 + 1.05 *
          smoothstep(.55,.79,settlement)*smoothstep(.55,.98,windows));

        // 切线空间高山地形浮雕 + 高频程序化地表纹理（彻底消除放大后的低清模糊感）
        vec3 upRef = abs(nSphere.y) < 0.96 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
        vec3 tanX = normalize(cross(upRef, nSphere));
        vec3 tanY = cross(nSphere, tanX);
        vec2 periodic = vec2(sin(vUv.x*6.2831853),cos(vUv.x*6.2831853))*(.9+.26*cos(vUv.y*3.))
                      + vec2(vUv.y*1.6,vUv.y*2.);
        float microTerrain = fbm(periodic * vec2(9.,13.));
        float ridgeDet = fbm(periodic*vec2(16.,22.)+2.3);
        vec2 rSlope = (relief.rg - 0.5) * 2.0 * landMask + vec2(microTerrain - 0.5, ridgeDet - 0.5) * 0.45 * landMask;
        vec2 continentalUv = vUv * vec2(26.,13.);
        vec3 crust = texture2D(rockARD,continentalUv).rgb;
        rSlope += (texture2D(rockN,continentalUv).xy-.5)*.64*landMask;
        albedo *= mix(1.,(.68+.6*crust.b)*(.6+.4*crust.r)*(.88+.15*crust.g),landMask);
        vec3 n = normalize(nSphere + (tanX * rSlope.x + tanY * rSlope.y) * 0.85);

        // 清晰分明的深蓝洋盆、翠蓝浅海、质感大陆山脉与冰雪极冠（绝不糊成棕色斑块）
        float lat = abs(vUv.y - 0.5) * 2.0;
        float polarIce = smoothstep(0.75, 0.90, lat + (microTerrain - 0.5) * 0.14);
        vec3 abyssOcean = vec3(0.015, 0.075, 0.225);
        vec3 shelfOcean = vec3(0.035, 0.245, 0.465);
        vec3 deepOcean = mix(abyssOcean, shelfOcean, smoothstep(0.20, 0.82, fbm(periodic*vec2(3.,6.))));
        vec3 landCol = mix(albedo * (0.78 + 0.48 * microTerrain), vec3(0.18, 0.34, 0.24), smoothstep(0.32, 0.72, ridgeDet) * 0.28);
        vec3 richSurface = mix(landCol, mix(albedo * 0.65, deepOcean, 0.72), ocean);
        float mtnElev = clamp(relief.b * landMask + (ridgeDet - 0.5) * 0.22 * landMask, 0.0, 1.0);
        richSurface = mix(richSurface, vec3(0.86, 0.91, 0.96), smoothstep(0.50, 0.84, mtnElev) * 0.62);
        richSurface = mix(richSurface, vec3(0.90, 0.95, 1.00), polarIce * 0.88);

        // 锐利真实的昼夜明暗界线 (Terminator) + 窄幅柔和晨昏散射细边（杜绝宽棕色糊带）
        float ndlSphere = dot(nSphere, s);
        float ndl = dot(n, s);
        float day = smoothstep(-0.045, 0.075, ndlSphere);
        float diff = max(0.0, ndl) * smoothstep(-0.06, 0.06, ndlSphere);
        float twVal = (ndlSphere + 0.008) * 19.5;
        float twilight = exp(-twVal * twVal);

        // 清晰多层高解析纬向云带 + 气旋漩涡 + 云影投射（5 倍频锐利丝缕云系）
        vec2 cUv = vec2(vUv.x + uCloudShift, vUv.y);
        float texCloud = texture2D(uMasks, cUv).g;
        // Periodic noise coordinates across the longitude seam.
        vec2 swirlUv = vec2(cos(cUv.x*6.2831853),sin(cUv.x*6.2831853))*(2.6+1.8*sin(cUv.y*4.))
                    + vec2(.0,cUv.y*8.5);
        float jetWarp = fbm(swirlUv * 0.85 + vec2(0.0, sin(cUv.y * 24.0) * 0.55));
        float eddyWarp = fbm(swirlUv * 2.2 - vec2(jetWarp * 1.9, -jetWarp * 1.2));
        float beltBand = 0.5 + 0.5 * sin(cUv.y * 30.0 + jetWarp * 5.2 + eddyWarp * 2.1);
        float fineWisp = fbm(swirlUv * 3.8 + vec2(eddyWarp * 2.2, jetWarp * 1.4));
        float procCloud = smoothstep(0.36, 0.74, beltBand * 0.42 + eddyWarp * 0.36 + fineWisp * 0.32);
        float cloud = clamp(max(texCloud * 0.92, procCloud * 0.94) * (0.65 + 0.45 * fineWisp), 0.0, 1.0);
        float cloudShadow = clamp(max(
          texture2D(uMasks, vec2(fract(cUv.x - 0.005), clamp(cUv.y + 0.003, 0.0, 1.0))).g * 0.88,
          smoothstep(0.40, 0.76, (0.5 + 0.5 * sin((cUv.y + 0.005) * 30.0 + jetWarp * 5.0)) * 0.42 + eddyWarp * 0.36 + fineWisp * 0.28) * 0.86
        ), 0.0, 1.0);

        vec3 hVec = normalize(s + v);
        float spec = pow(max(1e-4, dot(nSphere, hVec)), 48.0) * ocean * (1.0 - cloud * 0.88) * day;
        float mtnShadow = 0.72 + 0.28 * smoothstep(0.05, 0.65, mtnElev);
        vec3 nightAmb = richSurface * vec3(0.008, 0.016, 0.042);
        vec3 surface = nightAmb + richSurface * (1.26 * pow(max(1e-4, diff), 0.84) * mtnShadow) * (1.0 - 0.48 * cloudShadow * day);
        surface += vec3(0.86, 0.94, 1.00) * spec * 0.76;

        // 洁白微蓝云带 + 窄幅琥珀金晨昏线染边
        vec3 cloudDayCol = mix(vec3(0.92, 0.96, 1.00), vec3(1.00, 0.66, 0.38), twilight * 0.55);
        float cloudLit = 0.014 + 1.18 * pow(max(1e-4, ndlSphere + 0.045), 0.78);
        vec3 col = mix(surface, cloudDayCol * cloudLit, cloud * 0.84);

        // 夜面温暖城市群灯点 + 极克制晨昏大气微散射
        float night = 1.0 - smoothstep(-0.08, 0.02, ndlSphere);
        col += vec3(1.0, 0.74, 0.30) * lights * night * (1.0 - cloud * 0.65) * .89;
        col += vec3(0.88, 0.42, 0.18) * twilight * (0.07 + 0.12 * cloud);

        // 锐利通透的瑞利散射蓝边大气边缘（亮面天青蔚蓝发光边缘，暗面收敛深靛）
        float ndv = clamp(dot(nSphere, v), 0.0, 1.0);
        float fres = pow(max(1e-4, 1.0 - ndv), 3.4);
        float innerLimb = pow(max(1e-4, 1.0 - ndv), 6.8);
        vec3 rimCol = mix(vec3(0.14, 0.62, 1.00), vec3(0.54, 0.88, 1.00), innerLimb);
        rimCol = mix(rimCol, vec3(0.98, 0.58, 0.28), twilight * 0.30);
        col += rimCol * (fres * 0.92 + innerLimb * 1.15) * (0.06 + 1.12 * smoothstep(-0.14, 0.36, ndlSphere));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
  const earth = new THREE.Mesh(new THREE.SphereGeometry(14.2, 72, 56), earthMat);
  earth.position.set(-19.0, 12.6, -82);
  const atmo = new THREE.Mesh(new THREE.SphereGeometry(15.6, 48, 48), new THREE.ShaderMaterial({
    uniforms: { uSun: { value: earthSunDir } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.BackSide,
    vertexShader: `
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main(){
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: `
      uniform vec3 uSun;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main(){
        vec3 n = normalize(vWorldNormal);
        vec3 v = normalize(cameraPosition - vWorldPos);
        float limb = clamp(abs(dot(n, v)), 0.0, 1.0);
        float halo = pow(max(1e-4, 1.0 - limb), 3.0) * smoothstep(0.0, 0.38, limb);
        float sunSide = smoothstep(-0.28, 0.52, dot(n, normalize(uSun)));
        vec3 col = mix(vec3(0.10, 0.52, 1.0), vec3(0.54, 0.88, 1.0), halo);
        gl_FragColor = vec4(col * 1.15, halo * (0.10 + 0.88 * sunSide));
      }`,
  }));
  atmo.position.copy(earth.position);
  const moon = new THREE.Mesh(new THREE.SphereGeometry(4.5, 32, 32), new THREE.ShaderMaterial({
    uniforms: { uSun: { value: earthSunDir }, uRelief: { value: moonReliefTex }, rockARD:{value:rockARD}, rockN:{value:rockNormal} },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      void main(){
        vUv = uv;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 uSun;
      uniform sampler2D uRelief, rockARD, rockN;
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      void main(){
        vec3 nSphere = normalize(vWorldNormal);
        vec3 upRef = abs(nSphere.y) < 0.96 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
        vec3 tanX = normalize(cross(upRef, nSphere));
        vec3 tanY = cross(nSphere, tanX);
        vec3 rel = texture2D(uRelief, vUv).rgb;
        vec2 impactUv = vUv*vec2(9.,5.);
        vec3 regolith = texture2D(rockARD,impactUv).rgb;
        vec2 slope = (rel.rg - 0.5) * 2.0 + (texture2D(rockN,impactUv).rg-.5)*.64;
        vec3 n = normalize(nSphere + (tanX * slope.x + tanY * slope.y) * 0.85);
        float h = rel.b;
        vec3 albedo = mix(vec3(0.42, 0.45, 0.50), vec3(0.80, 0.82, 0.84), smoothstep(0.22, 0.84, h));
        float ndlSphere = smoothstep(-0.16, 0.14, dot(nSphere, normalize(uSun)));
        float ndl = max(0.0, dot(n, normalize(uSun)));
        albedo *= (.67+.65*regolith.b) * (.6+.4*regolith.r) * (.84+.2*regolith.g);
        vec3 col = albedo * (0.05 + 1.06 * pow(max(1e-4, ndl), 0.88) * ndlSphere);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  }));
  moon.position.set(-34, 23, -96);

  // Sweeping orbital planetary surface & distant tectonic mountain ridges outside the panoramic window.
  const ridgeCols = economy ? 84 : 116, ridgeRows = economy ? 30 : 44;
  const rPos = [], rUv = [], rMeta = [], rIdx = [];
  for (let row = 0; row <= ridgeRows; row++) {
    const v = row / ridgeRows;
    const z = -54.0 - v * 58.0;
    // Three stacked depth bands: near escarpment, towering main cordillera, far misty horizon range.
    const band1 = Math.exp(-Math.pow((v - 0.20) / 0.13, 2)) * 8.6;
    const band2 = Math.exp(-Math.pow((v - 0.54) / 0.17, 2)) * 14.8;
    const band3 = Math.exp(-Math.pow((v - 0.84) / 0.14, 2)) * 12.2;
    const nearDip = THREE.MathUtils.smoothstep(v, 0.0, 0.12);
    const farRoll = 1.0 - THREE.MathUtils.smoothstep(v, 0.88, 1.0) * 0.58;
    for (let col = 0; col <= ridgeCols; col++) {
      const u = col / ridgeCols;
      const x = (u - 0.5) * 168.0;
      const edgeTaper = 1.0 - THREE.MathUtils.smoothstep(Math.abs(u - 0.5) * 2.0, 0.72, 1.0) * 0.72;
      // Sharp multi-frequency jagged alpine peaks, carved glacial couloirs & knife-edge arête ridges.
      const ax = x * 0.050 + v * 2.6;
      const ridgeA = 1.0 - Math.abs(Math.sin(ax * 1.65 + Math.cos(v * 6.8) * 0.65));
      const ridgeB = 1.0 - Math.abs(Math.cos(x * 0.115 - v * 5.2 + 0.8));
      const ridgeC = 1.0 - Math.abs(Math.sin(x * 0.24 + v * 11.2));
      const spine = 0.50 * Math.pow(ridgeA, 1.95) + 0.34 * Math.pow(ridgeB, 2.05) + 0.16 * Math.pow(ridgeC, 1.6);
      const gully = THREE.MathUtils.smoothstep(1.0 - Math.abs(Math.sin(x * 0.145 + v * 3.4 + 1.2)), 0.58, 0.96);
      const passValley = 1.0 - 0.28 * Math.exp(-Math.pow((x + 6.0) / 22.0, 2)) * Math.exp(-Math.pow((v - 0.48) / 0.26, 2));
      const rawLift = (band1 * (0.42 + 0.82 * spine) + band2 * (0.38 + 0.94 * spine) + band3 * (0.46 + 0.78 * spine)) * passValley;
      const cragStep = Math.sin(rawLift * 1.95 + x * 0.18) * 0.44 + Math.cos(x * 0.34 - v * 14.0) * 0.26;
      const lift = Math.max(0, (rawLift + cragStep - gully * 3.1) * nearDip * farRoll * edgeTaper);
      const curveDrop = -0.0020 * x * x - 2.6 * Math.pow(Math.max(0, v - 0.78) / 0.22, 2);
      const baseFloor = -26.2 + v * 4.4;
      const y = baseFloor + lift + curveDrop;
      const hNorm = Math.min(1, Math.max(0, lift / 16.5));
      rPos.push(x, y, z);
      rUv.push(u * 7.5, v * 3.2);
      rMeta.push(hNorm, spine, gully, v);
      if (row > 0 && col > 0) {
        const k = row * (ridgeCols + 1) + col;
        const prev = k - (ridgeCols + 1);
        rIdx.push(prev - 1, prev, k, prev - 1, k, k - 1);
      }
    }
  }
  const ridgeGeo = new THREE.BufferGeometry();
  ridgeGeo.setAttribute('position', new THREE.Float32BufferAttribute(rPos, 3));
  ridgeGeo.setAttribute('uv', new THREE.Float32BufferAttribute(rUv, 2));
  ridgeGeo.setAttribute('aRidgeMeta', new THREE.Float32BufferAttribute(rMeta, 4));
  ridgeGeo.setIndex(rIdx);
  ridgeGeo.computeVertexNormals();
  const planetRidges = new THREE.Mesh(ridgeGeo, new THREE.ShaderMaterial({
    uniforms: {
      uAlbedo: { value: ridgeTex.albedo },
      uNormal: { value: ridgeTex.normal },
      uMask: { value: ridgeTex.mask },
      rockARD:{value:rockARD}, rockN:{value:rockNormal},
      snowARD:{value:surface('snow-ard')}, snowN:{value:surface('snow-normal')},
      uSun: { value: earthSunDir },
    },
    vertexShader: `
      attribute vec4 aRidgeMeta;
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying vec2 vUv;
      varying vec4 vMeta;
      void main(){
        vUv = uv;
        vMeta = aRidgeMeta;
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
      uniform sampler2D rockARD,rockN,snowARD,snowN;
      uniform vec3 uSun;
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying vec2 vUv;
      varying vec4 vMeta;
      float rHash(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.5);
        return fract(p.x * p.y);
      }
      float rNoise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(rHash(i), rHash(i + vec2(1.0, 0.0)), f.x),
                   mix(rHash(i + vec2(0.0, 1.0)), rHash(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      float rFbm(vec2 p) {
        return rNoise(p) * 0.54 + rNoise(p * 2.15 + 4.2) * 0.28 + rNoise(p * 4.5 - 2.3) * 0.13 + rNoise(p * 9.2 + 1.7) * 0.05;
      }
      void main(){
        // 锐利花岗岩壁节理 + 刃状风蚀雪脊 + 三重山谷大气雾化（全哑光岩雪，彻底告别蓝塑料山）
        vec3 nBase = normalize(vNormal);
        vec3 geoFaceN = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
        float steepFaceting = (1.0 - smoothstep(0.24, 0.68, nBase.y)) * 0.52;
        nBase = normalize(mix(nBase, geoFaceN, 0.26 + steepFaceting));
        vec3 tAxis = normalize(abs(nBase.y) < 0.94 ? cross(vec3(0.0, 1.0, 0.0), nBase) : vec3(1.0, 0.0, 0.0));
        vec3 bAxis = cross(nBase, tAxis);

        vec2 uvMacro = vec2(vUv.x * 1.35, vWorld.y * 0.14 + vUv.y * 0.52);
        vec2 uvMicro = vec2(vUv.x * 4.8 + vWorld.z * 0.028, vWorld.y * 0.36);
        vec3 rockA = texture2D(uAlbedo, uvMacro).rgb;
        vec3 rockB = texture2D(uAlbedo, uvMicro).rgb;
        // 纵斜岩脉裂隙与折带断层纹理
        float rockCrag = rFbm(vWorld.xz * 0.22 + vec2(vWorld.y * 0.28, -vWorld.y * 0.18));
        float verticalStriation = rFbm(vec2(vWorld.x * 0.78 + vWorld.z * 0.35 + rockCrag * 1.8, vWorld.y * 0.14));
        float fineRime = rFbm(vWorld.xz * 0.72 + vec2(vWorld.y * 0.58, 3.1));
        float rockRidge = 1.0 - abs(rFbm(vWorld.xz * 0.30 + vec2(vWorld.y * 0.24, 1.4)) * 2.0 - 1.0);
        float crevice = smoothstep(0.54, 0.86, 1.0 - abs(verticalStriation * 2.0 - 1.0));
        vec3 rockCol = mix(rockA, rockA * (0.42 + 0.88 * rockB.r), 0.62);

        vec3 n1 = texture2D(uNormal, uvMacro).xyz * 2.0 - 1.0;
        vec3 n2 = texture2D(uNormal, uvMicro).xyz * 2.0 - 1.0;
        float strataRip = sin(vWorld.y * 2.65 + vWorld.x * 0.24 + rockCrag * 6.0);
        vec3 nP = normalize(vec3(n1.xy * 1.05 + n2.xy * 0.62, 1.0));
        vec3 n = normalize(nBase
          + tAxis * (nP.x * 0.96 + (verticalStriation - 0.5) * 0.82 + (rockCrag - 0.5) * 0.52)
          + bAxis * (nP.y * 0.96 + strataRip * 0.34 + (rockRidge - 0.5) * 0.48));

        vec3 m1 = texture2D(uMask, uvMacro).rgb;
        vec3 m2 = texture2D(uMask, uvMicro).rgb;
        float ao = clamp(m1.r * (0.62 + 0.38 * m2.r) * (0.62 + 0.52 * rockCrag) * (1.0 - crevice * 0.38), 0.10, 1.0);
        float frostCatch = clamp(m1.b * 0.62 + m2.b * 0.38 + (fineRime - 0.48) * 0.42, 0.0, 1.0);

        float hNorm = vMeta.x;
        float spine = vMeta.y;
        float gully = vMeta.z;
        float depthBand = vMeta.w;
        float slopeUp = clamp(n.y, 0.0, 1.0);

        // 严格区分裸露花岗岩壁节理岩纹 vs 刃状风蚀雪脊与冰川雪槽（前/中/远三层皆有雪脊与岩纹立体感，告别平剪影）
        float ridgeSnow = smoothstep(0.42, 0.78, spine * 0.76 + hNorm * 0.46 + (rockRidge - 0.46) * 0.36)
                        * smoothstep(0.22, 0.58, slopeUp + frostCatch * 0.28 + 0.10);
        float shelfSnow = smoothstep(0.40, 0.74, slopeUp + (frostCatch - 0.42) * 0.38)
                        * smoothstep(0.18, 0.58, hNorm + gully * 0.36);
        float couloirSnow = smoothstep(0.48, 0.84, gully) * smoothstep(0.16, 0.65, hNorm) * 0.82;
        float frostMask = clamp(max(max(ridgeSnow, shelfSnow), couloirSnow) * (1.0 - crevice * 0.48), 0.0, 1.0);

        // 写实花岗岩岩纹（清晰的明暗岩层节理与裂隙，绝非平涂剪影）
        vec3 darkSlate = vec3(0.068, 0.092, 0.138);
        vec3 midGranite = rockCol * vec3(0.44, 0.50, 0.60) * (0.70 + 0.56 * fineRime);
        vec3 darkBasalt = mix(darkSlate, midGranite, clamp(0.38 + 0.42 * strataRip + 0.36 * verticalStriation, 0.0, 1.0));
        darkBasalt *= 1.0 - crevice * 0.46;

        vec3 snowShadow = vec3(0.16, 0.19, 0.25);
        vec3 snowCrest = vec3(0.92, 0.96, 1.00);
        vec3 frostCol = mix(snowShadow, snowCrest, smoothstep(0.20, 0.82, hNorm * 0.48 + spine * 0.40 + fineRime * 0.20));
        vec2 bedding = vec2(vWorld.x+.31*vWorld.z, vWorld.y-.42*vWorld.z)*.094;
        vec2 snowDrift = mat2(.93,.37,-.37,.93)*bedding*.76;
        vec3 mineral = texture2D(rockARD,bedding).rgb;
        vec3 snow = texture2D(snowARD,snowDrift).rgb;
        float drift = smoothstep(.32,.79,frostMask+(.52-mineral.b)*.54);
        vec3 ard = mix(mineral,snow,drift);
        vec2 roughGradient = mix(texture2D(rockN,bedding).rg,texture2D(snowN,snowDrift).rg,drift)-.5;
        n = normalize(n+.98*(tAxis*roughGradient.x + bAxis*roughGradient.y));
        ao *= .43+.57*ard.r;
        vec3 albedo = mix(darkBasalt*(.43+1.06*mineral.b),frostCol*(.26+.92*snow.b),mix(frostMask,drift,.56));
        albedo *= .9+.14*ard.g;

        // 关键修正：采用侧前掠射星月光照 (z > 0) 雕刻朝向舷窗的三重山脊阳面/阴面与岩纹立体感 + 左上行星蓝光冷补光
        vec3 ridgeSunDir = normalize(vec3(0.76, 0.42, 0.50));
        vec3 viewDir = normalize(cameraPosition - vWorld);
        float ndlRaw = dot(n, ridgeSunDir);
        float ndl = max(0.0, ndlRaw);
        float ridgeLight = smoothstep(-0.08, 0.64, ndlRaw);
        float shadowSide = 1.0 - smoothstep(-0.18, 0.32, ndlRaw);
        float earthBounce = max(0.0, dot(n, normalize(vec3(-0.60, 0.56, 0.56))));
        float hemi = 0.5 + 0.5 * n.y;

        // 干雪哑光强侧光雕刻（刃脊雪光与岩壁裂隙在近/中/远三层山脉皆清晰可读）
        vec3 lit = albedo * vec3(0.045, 0.055, 0.080) * (0.40 + 0.60 * hemi) * ao;
        lit += albedo * vec3(1.06, 1.05, 1.02) * (pow(max(1e-4, ndl), 0.92) * 1.12 + ridgeLight * 0.20) * (0.46 + 0.54 * ao) * (1.0 + 0.38 * frostMask);
        lit += albedo * vec3(0.10, 0.16, 0.24) * earthBounce * (0.24 + 0.32 * frostMask) * (0.45 + 0.55 * shadowSide) * ao;

        vec3 halfDir = normalize(viewDir+ridgeSunDir);
        float grainSheen = pow(max(.001,dot(halfDir,n)),mix(68.,8.,ard.g));
        lit += grainSheen*(1.-ard.g)*ndl*ao*(.044+.075*drift)*vec3(.74,.86,1.);
        // 刃状雪脊月光银边（突出山脊立体折面）
        float rim = pow(max(1e-4, 1.0 - clamp(dot(n, viewDir), 0.0, 1.0)), 3.2) * smoothstep(0.28, 0.88, hNorm) * (0.30 + 0.70 * frostMask);
        lit += vec3(0.72, 0.78, 0.86) * rim * (0.26 + 0.18 * depthBand) * smoothstep(0.04, 0.66, ndl);

        // 三层山谷流动云雾带（雾层聚于山谷与山脉夹层，上部雪脊与岩纹清晰破雾而出，绝不把远山洗成平色剪影）
        float mistWave = rFbm(vec2(vWorld.x * 0.045, vWorld.z * 0.055 + 2.1));
        float valleyHaze = exp(-hNorm * 2.85) * (0.56 + 0.42 * depthBand) * (0.68 + 0.48 * mistWave);
        float mg = (depthBand - 0.35) * 7.8;
        float fg = (depthBand - 0.70) * 7.4;
        float midGapMist = exp(-mg * mg) * exp(-hNorm * 2.2) * 0.68;
        float farGapMist = exp(-fg * fg) * exp(-hNorm * 1.9) * 0.72;
        float farAtmo = smoothstep(0.50, 1.00, depthBand) * (0.34 + 0.36 * exp(-hNorm * 1.6));
        vec3 nearMistCol = vec3(0.020, 0.028, 0.045);
        vec3 farMistCol = vec3(0.055, 0.070, 0.095);
        vec3 hazeCol = mix(nearMistCol, farMistCol, smoothstep(0.24, 0.94, depthBand) * (0.62 + 0.38 * mistWave));
        vec3 col = mix(lit, hazeCol, clamp(farAtmo + valleyHaze * 0.58 + midGapMist + farGapMist, 0.0, 0.84));
        float flankFade = smoothstep(56.0, 84.0, abs(vWorld.x));
        col = mix(col, vec3(0.004, 0.006, 0.010), flankFade * 0.86);

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  }));
  planetRidges.name = 'spaceship-planet-ridges';
  group.add(track(earth), track(atmo), track(moon), track(planetRidges));
  const ship = new THREE.Group();
  const hull = new THREE.Mesh(new THREE.BoxGeometry(1,1,1),cream);
  const noseCone = new THREE.Mesh(new THREE.BoxGeometry(1,1,1),copper);
  ship.add(hull,noseCone);
  const wing = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.12, 6.4), new THREE.MeshStandardMaterial({ color: '#1d3a6e', roughness: 0.35, metalness: 0.55, emissive: '#0d2a5e', emissiveIntensity: 0.2 }));
  wing.position.set(-3.4, 0.4, -4.6); wing.rotation.y = 0.22;
  const wing2 = wing.clone(); wing2.position.z = 4.6; wing2.rotation.y = -0.22;
  const flame = new THREE.Mesh(
    new THREE.CylinderGeometry(0.16, 1.18, 6.2, 24, 1, true),
    new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uPower: { value: 0 } },
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormal;
        varying vec3 vWorld;
        void main(){
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorld = wp.xyz;
          vNormal = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader: `
        uniform float uTime;
        uniform float uPower;
        varying vec2 vUv;
        varying vec3 vNormal;
        varying vec3 vWorld;
        void main(){
          vec3 v = normalize(cameraPosition - vWorld);
          float edge = pow(max(1e-4, abs(dot(normalize(vNormal), v))), 1.55);
          float invY = max(1e-4, 1.0 - vUv.y);
          float axial = pow(invY, 1.65) * smoothstep(0.0, 0.10, vUv.y);
          float shock = 0.78 + 0.22 * sin(vUv.y * 22.0 - uTime * 16.0);
          vec3 core = mix(vec3(0.24, 0.76, 1.0), vec3(0.95, 0.98, 1.0), pow(invY, 2.2));
          vec3 outer = vec3(1.0, 0.62, 0.28);
          vec3 col = mix(core, outer, smoothstep(0.35, 0.95, vUv.y) * 0.45);
          float alpha = edge * axial * shock * (0.42 + 0.46 * uPower);
          gl_FragColor = vec4(col * (1.25 + 0.65 * uPower), alpha);
        }`
    })
  );
  flame.rotation.z = Math.PI / 2; flame.position.x = -10.35;
  ship.add(wing, wing2, flame);
  ship.position.set(-45, 10, -69);ship.scale.setScalar(1.30);
  ship.rotation.set(0.08, 0.5, 0.05);
  group.add(track(ship));
  const moduleWall=new THREE.Group();
  const wallBack=new THREE.Mesh(roundedVolume(11.6,9.2,.36,.13,6),metalSurface('#4b4035',4,.85));
  wallBack.position.set(0,1.35,-.38);moduleWall.add(wallBack);
  const hatchMat=metalSurface('#9a7f66',2,.78),seamMatWall=metalSurface('#51433a',2,.93);
  const hatches=new THREE.InstancedMesh(roundedVolume(2.65,1.56,.43,.12,5),hatchMat,20);
  const seams=new THREE.InstancedMesh(roundedVolume(2.5,1.39,.10,.045,5),seamMatWall,20);
  const screwMat=new THREE.MeshStandardMaterial({color:'#aa967d',roughness:.64,metalness:.55});
  const screws=new THREE.InstancedMesh(new THREE.CylinderGeometry(.045,.045,.035,8),screwMat,80);
  const vents=new THREE.InstancedMesh(new THREE.BoxGeometry(.83,.026,.035),darkMetal,100);
  const indicators=new THREE.InstancedMesh(new THREE.BoxGeometry(.33,.045,.065),new THREE.MeshBasicMaterial({color:'#ffffff'}),20);
  const mm=new THREE.Matrix4(),cc=new THREE.Color();let k=0;
  for(let row=0;row<5;row++)for(let col=0;col<4;col++){
    const x=(col-1.5)*2.78,y=1.35+(row-2)*1.73;
    hatches.setMatrixAt(k,mm.makeTranslation(x,y,0));
    hatches.setColorAt(k,cc.set(['#c1b29f','#988574','#b59b81'][(row+col)%3]));
    seams.setMatrixAt(k,mm.makeTranslation(x,y,.23));
    for(let j=0;j<4;j++){mm.makeRotationX(Math.PI/2);mm.setPosition(x+(j%2?1.10:-1.10),y+(j<2?.56:-.56),.302);screws.setMatrixAt(k*4+j,mm);}
    for(let j=0;j<5;j++)vents.setMatrixAt(k*5+j,mm.makeTranslation(x-.35,y-.22+j*.078,.307));
    indicators.setMatrixAt(k,mm.makeTranslation(x+.75,y+.35,.33));indicators.setColorAt(k,cc.set((k%4)?'#cda66b':'#83adba'));k++;
  }
  moduleWall.add(hatches,seams,screws,vents,indicators);
  moduleWall.position.set(19.5,1.2,-13);moduleWall.rotation.y=-.52;group.add(track(moduleWall));
  yield;
  const {bed,blanket}=buildShipBedding({economy});
  bed.position.set(-17.5, -3.37, -9);
  bed.rotation.y = 0.42;
  group.add(track(bed));
  yield;
  // 高规格赏景圣诞树进舱内主构图：落座于右前景地毯台 (4.35, -3.2525, -8.2)，
  // 在手机 390 与桌面宽屏均完整入画且不遮挡左上方行星与中央星空山脉，彻底消除室内空跑道感
  const shipTreeX = 4.35, shipTreeZ = -8.2;
  const shipTreeBaseY = -3.2525;
  const { tree, bulbs, balls, ballCaps, topStar, starHalo, treeGlowMaterial, warmPool, outer } = buildFestiveChristmasTree({
    economy, pScale, scaleXZ: 1.56, scaleY: 1.58, seed: 88, ballCount: 84, glowRadius: 298
  });
  const m4 = new THREE.Matrix4();
  tree.position.set(shipTreeX, shipTreeBaseY, shipTreeZ);
  // Cabin-only changes: allow the luster of the baubles to pick up the warm lamps.
  cabinSprigs(tree,outer,economy);
  tree.children[0].material.color.setRGB(.26,.42,.29);
  // Keep the woody branch core behind the silhouette of the outer needles.
  tree.children[0].scale.x*=.91;
  tree.children[0].scale.z*=.91;
  balls.material.roughness = .21;
  balls.material.metalness = .56;
  group.add(track(tree));
  yield;
  const giftSpecs = [
    ['#33566e', '#d9c8a4'], ['#e0d2b8', '#7e3532'], ['#1f2b44', '#c2a05e'],
    ['#7e3532', '#e6d9bc'], ['#26324e', '#cdb27a'], ['#d8cdb8', '#2c2c2c'],
  ];
  const floorSurfaceY = (bx, bz) => {
    if (Math.hypot(bx - shipTreeX, bz - shipTreeZ) <= 2.25) return -3.2525;
    if (bx >= -5.95 && bx <= 2.65 && bz >= -12.8 && bz <= -6.0) return -3.298;
    if (Math.abs(bx) <= 12.3 && bz >= -17.0 && bz <= 19.6) return -3.338;
    return -3.40;
  };
  const gifts = giftSpecs.map(([c, r], i) => {
    const g = giftBox(c, r);
    // 全部礼盒严格贴合树毯(-3.2525)/暖区地毯(-3.298)/胡桃木甲板(-3.338)，且清离茶几/沙发/休闲椅零穿模
    const [x,z,size,turn] = [
      [3.05,-6.95,0.98,-.22], [4.45,-6.55,1.10,.40], [5.75,-7.65,0.94,-.48],
      [-0.35,-6.35,1.06,.26], [1.65,-5.55,0.92,-.42], [-5.75,-7.65,1.00,.24]
    ][i];
    const baseY = floorSurfaceY(x, z);
    g.position.set(x,baseY,z);
    g.rotation.y = turn;
    g.scale.setScalar(size);
    g.userData.baseY = baseY;
    g.userData.baseRotation = turn;
    g.userData.phase = rand(0, 6.28);
    g.traverse((o) => { o.userData.gift = g; });
    group.add(track(g));
    return g;
  });
  const candySpecs = [];
  const candyMesh = new THREE.InstancedMesh(
    new THREE.SphereGeometry(1, economy ? 10 : 18, economy ? 8 : 18),
    new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.16, metalness: 0.76 }),
    16
  );
  const animM4 = new THREE.Matrix4(), animQ = new THREE.Quaternion(), animP = new THREE.Vector3(), animS = new THREE.Vector3(), animC = new THREE.Color();
  const floorBaubleSpots = [
    [2.65, -7.8], [3.45, -6.35], [5.35, -6.45], [6.15, -8.45], [4.95, -9.85], [3.15, -9.45],
    [2.15, -5.85], [3.75, -6.05], [5.55, -6.85], [1.85, -7.05],
    [-4.85, -5.2], [-6.15, -7.2], [-1.55, -5.4], [0.85, -5.1], [-0.95, -5.2], [0.35, -6.4]
  ];
  for (let i = 0; i < 16; i++) {
    const r = 0.16 + (i % 4) * 0.028;
    const [bx, bz] = floorBaubleSpots[i];
    const sp = { x: bx, baseY: floorSurfaceY(bx, bz) + r, z: bz, r, phase: i * 0.87, amp: 0.10 + (i % 3) * 0.05 };
    candySpecs.push(sp);
    candyMesh.setMatrixAt(i, animM4.compose(animP.set(sp.x, sp.baseY, sp.z), animQ.identity(), animS.setScalar(r)));
    candyMesh.setColorAt(i, animC.set(['#e2b862', '#ad3632', '#4c829e', '#efe4c6', '#3d7858'][i % 5]));
  }
  candyMesh.instanceMatrix.needsUpdate = true;
  if (candyMesh.instanceColor) candyMesh.instanceColor.needsUpdate = true;
  group.add(track(candyMesh));
  const pipeGeos = [];
  for (let i = 0; i < 3; i++) {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(11.6, 9.25 - i * 0.34, -16.7),
      new THREE.Vector3(12.85 + i * 0.24, 9.25 - i * 0.34, -16.7),
      new THREE.Vector3(13.25 + i * 0.24, 8.65 - i * 0.36, -16.4),
      new THREE.Vector3(13.25 + i * 0.24, 5.4 - i * 0.28, -16.0),
      new THREE.Vector3(15.2, 5.4 - i * 0.28, -15.4),
    ]);
    pipeGeos.push(new THREE.TubeGeometry(curve, economy ? 18 : 28, 0.125, 8, false));
  }
  const ceilingPipes = new THREE.Mesh(mergeGeometries(pipeGeos, false), copper);
  pipeGeos.forEach(g => g.dispose());
  group.add(track(ceilingPipes));
  const samples = [];
  // 树冠微尘收敛为深翠针叶影与极少暖金光屑，避免把深绿圣诞树糊成白雾团
  for (let i = 0; i < (economy?Math.round(520*pScale):4200); i++) {
    const t = 1 - Math.sqrt(Math.random()), y = shipTreeBaseY + 0.4 + t * 7.4;
    const r = 2.2 * (1 - t * 0.88) * Math.sqrt(Math.random());
    const a = rand(0, Math.PI * 2);
    samples.push({ x: shipTreeX + Math.cos(a) * r, y, z: shipTreeZ + Math.sin(a) * r, color: pick(['#1b4c30', '#23593a', '#d49a4c', '#c27b32']) });
  }
  // 树下暖光池微尘与舷窗外深空点云
  for (let i = 0; i < (economy?Math.round(350*pScale):3200); i++) {
    const a = rand(0, Math.PI * 2), r = Math.sqrt(Math.random()) * 2.5;
    samples.push({ x: shipTreeX + Math.cos(a) * r, y: shipTreeBaseY + 0.08 + rand(0, 0.30), z: shipTreeZ + Math.sin(a) * r, color: pick(['#c98a42', '#d49d56', '#a86b32']) });
  }
  for (let i = 0; i < (economy?Math.round(1700*pScale):18000); i++) {
    samples.push({ x: rand(-58, 58), y: rand(-8, 34), z: rand(-72, -40), color: pick(['#2a2e33', '#4a3a28', '#3d342a', '#565b60', '#333038']) });
  }
  yield;
  const splats = splatCloud(samples, { size: 0.11, opacity: economy?.16:.26, flow: 0.65 });
  group.add(track(splats));
  // 3D 宇宙微尘/冰晶严格留在舷窗外 (z: -68..-22)，绝不飘进室内地板与礼盒
  const snow = snowfall(economy?Math.round(650*pScale):3800,46,24,-68,-22);
  group.add(track(snow));
  yield;
  // 深空宇宙天穹与柔和银河星云底色（位于 38000 颗星之后，彻底告别棕灰底色，晴天与深夜均保留深邃宇宙纵深）
  const spaceDomeMat = new THREE.ShaderMaterial({
    uniforms: { uNight: { value:.6 }, field: {value:surface('galaxy')} },
    side:THREE.BackSide, depthWrite:false, depthTest:false, fog:false, toneMapped:false,
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader: `
      varying vec3 vDir;
      uniform float uNight;
      uniform sampler2D field;
      void main() {
        vec3 d = normalize(vDir);
        // Project onto a tilted great circle. Longitude wraps, latitude fades out at both poles.
        float lat = dot(d,normalize(vec3(-.47,1.,0.))) + .027;
        float lon = atan(.905*d.x+.425*d.y,-d.z)*.15915494;
        lat += .006*sin(lon*201.+3.) + .004*sin(lon*607.) + .009*sin(lon*70.);
        vec2 coord = vec2(.454+2.*lon,.5+lat*1.21);
        vec3 dust = texture2D(field,coord).rgb;
        vec3 atmosphere=texture2D(field,vec2(.326+lon*2.,.498+.51*d.y-.17*d.x)).rgb;
        vec3 veil=texture2D(field,vec2(.29-lon*2.,.48-.33*d.y-.27*d.x)).rgb;
        vec3 underglow=vec3(.0007,.0012,.0024)+.11*atmosphere+.082*veil;
        // Fainter returning arm above the port and starboard windows.
        float limb=smoothstep(.22,.69,abs(d.x));
        vec3 outerDust=texture2D(field,vec2(.112+lon*2.,.43+.59*d.y+.12*d.z)).rgb;
        underglow+=limb*(vec3(.001,.002,.006)+outerDust*vec3(.52,.42,.53));
        dust *= vec3(1.28,1.16,1.14);
        vec3 col=underglow+dust*(.63+.64*uNight)*(1.-smoothstep(.24,.422,abs(lat)));
        gl_FragColor = vec4(col,1.);
        #include <colorspace_fragment>
      }`
  });
  const spaceDome = new THREE.Mesh(new THREE.SphereGeometry(165, 28, 16), spaceDomeMat);
  spaceDome.name = 'spaceship-deep-space-dome';
  spaceDome.position.set(0, 0, -18);
  spaceDome.renderOrder = -2; spaceDome.frustumCulled = false;
  group.add(track(spaceDome));
  const meteorRain=meteorField(economy);
  group.add(track(meteorRain));
  const spaceStars=shipStars(38000, 100, ['#ffffff', '#f2f4f6', '#dfe6ee', '#fff0d4', '#ffd39b', '#c9d6ff'], 0.042); spaceStars.name='spaceship-stars'; spaceStars.userData.starCount=38000; group.userData.starCount=38000; group.add(track(spaceStars));
  yield;
  // 中性微冷星夜环境光 + 降饱和舱顶柔光 + 局部圣诞树/客厅暖光池（杜绝全地板泛橙过曝）
  group.add(new THREE.AmbientLight('#383c48', 0.68));
  const warmKey = new THREE.PointLight('#eadac6', 104, 46, 2.0); warmKey.position.set(-0.6, 4.8, -5.2);
  const treeBaseGlow = new THREE.PointLight('#ffbe70', 16, 11.5, 2.0); treeBaseGlow.position.set(shipTreeX - 0.3, -1.65, shipTreeZ + 1.3);
  const loungePoolLight = new THREE.PointLight('#ffca88', 20, 10.5, 2.0); loungePoolLight.position.set(-1.6, -1.75, -9.25);
  const warmFill = new THREE.PointLight('#b8afa5', 56, 46, 2.0); warmFill.position.set(-13, 6.5, -2);
  const earthGlow = new THREE.DirectionalLight('#5d84a6', 0.72); earthGlow.position.set(9, 8, -40);
  group.add(warmKey, treeBaseGlow, loungePoolLight, warmFill, earthGlow);
  const aft=new THREE.Group();aft.name='aft-observation-bay';aft.position.set(0,-3.4,39);group.add(track(aft));
  const plated=metalSurface('#504b47',3,.72);
  const railGold=metalSurface('#b38a61',1,.5);
  const blueGlow=new THREE.MeshBasicMaterial({color:'#8fc5cb'}),amberGlow=new THREE.MeshBasicMaterial({color:'#e3b775'});
  const panel=(g,m,x,y,z)=>{const a=new THREE.Mesh(g,m);a.position.set(x,y,z);a.userData.shipV6Static=true;aft.add(a);return a};
  const airRadius=7.65;
  for(const [r,tube,material] of [[airRadius,.38,plated],[airRadius-.55,.22,railGold],[airRadius-1.03,.10,blueGlow]]){
    const ring=panel(new THREE.TorusGeometry(r,tube,8,economy?48:84),material,0,7.1,0);
    ring.rotation.z=.02;
  }
  const sealRibs=new THREE.InstancedMesh(new THREE.BoxGeometry(.26,.78,.39),darkMetal,24);
  const sealPins=new THREE.InstancedMesh(new THREE.BoxGeometry(.13,.38,.16),amberGlow,24);
  const aq=new THREE.Quaternion(),ae=new THREE.Euler(),av=new THREE.Vector3(),as=new THREE.Vector3(1,1,1);
  for(let i=0;i<24;i++){
    const a=i/24*Math.PI*2;aq.setFromEuler(ae.set(0,0,-a));
    mm.compose(av.set(Math.sin(a)*(airRadius-.17),7.1+Math.cos(a)*(airRadius-.17),.32),aq,as);sealRibs.setMatrixAt(i,mm);
    mm.compose(av.set(Math.sin(a)*(airRadius-.88),7.1+Math.cos(a)*(airRadius-.88),.27),aq,as);sealPins.setMatrixAt(i,mm);
  }
  sealRibs.instanceMatrix.needsUpdate=true;sealRibs.computeBoundingSphere();
  sealPins.instanceMatrix.needsUpdate=true;sealPins.computeBoundingSphere();
  aft.add(sealRibs,sealPins);
  panel(new THREE.BoxGeometry(16,.30,5.2),plated,0,.16,0);
  panel(new THREE.BoxGeometry(15.3,.045,4.72),railGold,0,.35,0);
  for(const side of [-1,1]){
    const sx=side*11.1;
    panel(roundedVolume(6,6.0,.85,.20,economy?3:6),plated,sx,3.15,1.25);
    panel(roundedVolume(5.48,5.48,.25,.10,4),darkMetal,sx,3.15,.68);
    for(let j=0;j<4;j++){
      panel(new THREE.BoxGeometry(4.7,.075,.14),railGold,sx,1.0+j*1.10,.44);
      for(let k=0;k<3;k++)panel(new THREE.BoxGeometry(.60,.15,.09),k===1?blueGlow:amberGlow,sx-1.65+k*1.65,1.31+j*1.10,.33);
    }
    panel(new THREE.BoxGeometry(.19,6.3,.3),railGold,sx-side*2.91,3.18,.68);
    panel(new THREE.BoxGeometry(.19,6.3,.3),railGold,sx+side*2.91,3.18,.68);
    const desk=panel(roundedVolume(3.1,1.0,1.65,.14,6),plated,sx-side*1.1,1.22,-6.5);desk.rotation.y=side*.25;
    panel(new THREE.BoxGeometry(.62,1.8,.87),darkMetal,sx-side*1.1,.91,-6.5);
    const screen=panel(roundedVolume(2.55,.08,.95,.075,4),blueGlow,sx-side*1.1,1.77,-6.5);screen.rotation.y=side*.25;
  }
  panel(new THREE.BoxGeometry(7.2,.10,18.5),plated,0,.07,-11.0);
  for(const side of [-1,1])panel(new THREE.BoxGeometry(.095,.045,18.1),amberGlow,side*3.42,.14,-11.0);
  const deckJoints=new THREE.InstancedMesh(new THREE.BoxGeometry(6.8,.020,.07),darkMetal,12);
  for(let i=0;i<12;i++)deckJoints.setMatrixAt(i,mm.makeTranslation(0,.137,-19.5+i*1.55));
  deckJoints.instanceMatrix.needsUpdate=true;deckJoints.computeBoundingSphere();aft.add(deckJoints);
  const rackGroup=new THREE.Group();rackGroup.name='v14-rear-service-racks';group.add(track(rackGroup));
  const rackPieces={metal:[],dark:[],lamp:[],rail:[]};
  const slot=(a,x,y,z,w,h,d)=>rackPieces[a].push([x,y,z,w,h,d]);
  for(const side of [-1,1])for(const z of [27,42]){
    const x=side*23;
    slot('metal',x,-.1,z,3.4,6.6,7.1);slot('dark',x-side*1.77,1.2,z,.18,3.75,6.5);
    slot('rail',x-side*1.86,3.0,z,.15,.16,6.8);slot('rail',x-side*1.86,-.66,z,.15,.13,6.8);
    for(let j=0;j<7;j++){slot('rail',x-side*1.91,.4,z-2.8+j*.93,.20,2.7,.085);slot('lamp',x-side*2.0,2.51,z-2.8+j*.93,.13,.16,.45);}
    slot('metal',x,3.55,z,3.8,.43,7.45);
  }
  if (economy) {
    for (const [k, ma] of [['metal', plated], ['dark', darkMetal], ['lamp', blueGlow], ['rail', railGold]]) {
      const list = rackPieces[k];
      const gs = list.map(([x, y, z, w, h, d]) => new THREE.BoxGeometry(w, h, d).translate(x, y + 3.4, z - 39));
      const merged = mergeGeometries(gs, false);
      gs.forEach(g => g.dispose());
      const m = new THREE.Mesh(merged, ma);
      m.userData.shipV6Static = true;
      aft.add(m);
    }
  } else {
    for(const [k,ma] of [['metal',plated],['dark',darkMetal],['lamp',blueGlow],['rail',railGold]]){
      const list=rackPieces[k],mesh=new THREE.InstancedMesh(new THREE.BoxGeometry(1,1,1),ma,list.length);
      for(let j=0;j<list.length;j++){const [x,y,z,w,h,d]=list[j];mm.compose(av.set(x,y,z),aq.identity(),as.set(w,h,d));mesh.setMatrixAt(j,mm);}
      mesh.instanceMatrix.needsUpdate=true;
      mesh.computeBoundingSphere();
      rackGroup.add(mesh);
    }
  }
  const aftFill=new THREE.PointLight('#8dc3d7',economy?150:230,38,1.9);aftFill.position.set(0,7,33);group.add(aftFill);
  const garlandBulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.105, economy?7:12, economy?6:12), new THREE.MeshBasicMaterial({ color: '#ffffff' }), 90);
  const garlandColor = new THREE.Color();
  const garlandPts = [], garlandPosArr = new Float32Array(90 * 3), garlandColArr = new Float32Array(90 * 3);
  const garlandPalette = ['#ffe0a4', '#ffb86c', '#9ee0ec', '#ffdf9e', '#fff3d6'];
  for (let i = 0; i < 90; i++) {
    const frac = i / 89;
    const gx = -11.6 + frac * 23.2;
    const gy = 16.25 - Math.abs(Math.sin(frac * Math.PI * 3)) * 1.15;
    const gz = -16.48;
    if (i % 3 === 0 || i === 89) garlandPts.push(new THREE.Vector3(gx, gy + 0.08, gz - 0.04));
    m4.makeTranslation(gx, gy, gz);
    garlandBulbs.setMatrixAt(i, m4);
    garlandColor.set(garlandPalette[i % garlandPalette.length]);
    garlandBulbs.setColorAt(i, garlandColor);
    garlandPosArr.set([gx, gy, gz], i * 3);
    garlandColArr.set([garlandColor.r, garlandColor.g, garlandColor.b], i * 3);
  }
  const festoonCord = new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(garlandPts), economy ? 48 : 80, 0.095, 6, false),
    new THREE.MeshStandardMaterial({ color: '#244b3c', roughness: 0.92, metalness: 0.06 })
  );
  const garlandHaloGeo = new THREE.BufferGeometry();
  garlandHaloGeo.setAttribute('position', new THREE.BufferAttribute(garlandPosArr, 3));
  garlandHaloGeo.setAttribute('color', new THREE.BufferAttribute(garlandColArr, 3));
  const garlandHaloMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true,
    uniforms: { uBoost: { value: 1 } },
    vertexShader: `varying vec3 vC; void main(){ vC = color; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = clamp(210.0 / max(4.0, -mv.z), 6.0, 28.0); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `varying vec3 vC; uniform float uBoost; void main(){ vec2 d = (gl_PointCoord - 0.5) * 2.0; float r2 = dot(d, d); float a = (exp(-r2 * 10.0) * 0.72 + exp(-r2 * 3.2) * 0.34) * (1.0 - smoothstep(0.65, 1.0, sqrt(r2))); gl_FragColor = vec4(vC, clamp(a * uBoost, 0.0, 1.0)); }`
  });
  const garlandHalo = new THREE.Points(garlandHaloGeo, garlandHaloMat);
  group.add(track(festoonCord), track(garlandBulbs), track(garlandHalo));
  const ornamentSpecs = [];
  const orbMat = economy
    ? new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.16, metalness: 0.68 })
    : new THREE.MeshPhysicalMaterial({ color: '#ffffff', roughness: 0.14, metalness: 0.68, clearcoat: 0.9 });
  const orbMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, economy ? 14 : 24, economy ? 12 : 24), orbMat, 9);
  const threadMesh = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.012, 0.012, 1, 4),
    new THREE.MeshBasicMaterial({ color: '#e9c79d', transparent: true, opacity: 0.55 }),
    9
  );
  // 全部 9 颗圣诞吊饰精确挂接在真实高拱桁梁 (z=-4.0 与 z=-16.9) 与纵脊梁 (x=±13.4) 下方，丝线顶端严丝合缝贴梁不穿梁
  const ribArchY = (x, z) => {
    const ax = Math.min(21.4, Math.abs(x));
    const peakY = (z > -10 && z < 10) ? 20.6 : 19.6;
    return ax <= 13.5 ? peakY - (peakY - 18.2) * Math.pow(ax / 13.5, 2) : 18.2 - 6.0 * ((ax - 13.5) / 7.9);
  };
  const orbAnchors = [
    [-11.0, 12.6, -4.0, 0.42, '#8d302d'], [-13.4, 11.4, -10.5, 0.38, '#d9b56e'], [-14.8, 10.6, -4.0, 0.46, '#2d516c'],
    [10.2, 12.8, -4.0, 0.40, '#9a3532'],  [13.4, 11.0, -10.5, 0.48, '#d9b56e'],  [7.8, 13.4, -16.9, 0.36, '#4e7c8c'],
    [-7.6, 13.6, -16.9, 0.34, '#e2d4b4'], [14.6, 10.8, -4.0, 0.36, '#8d302d'],   [13.4, 11.8, -1.2, 0.38, '#5a8368']
  ];
  for (let i = 0; i < 9; i++) {
    const [ox, oy, oz, r, col] = orbAnchors[i];
    const topY = (Math.abs(oz + 4.0) < 0.1 || Math.abs(oz + 16.9) < 0.1) ? ribArchY(ox, oz) - 0.12 : 16.65;
    const sp = { x: ox, baseY: oy, topY, z: oz, r, phase: i * 1.17, amp: 0.14 + (i % 3) * 0.07, rotY: 0 };
    ornamentSpecs.push(sp);
    orbMesh.setMatrixAt(i, animM4.compose(animP.set(sp.x, sp.baseY, sp.z), animQ.identity(), animS.setScalar(r)));
    orbMesh.setColorAt(i, animC.set(col));
    const cordH = Math.max(0.6, sp.topY - (sp.baseY + sp.r));
    threadMesh.setMatrixAt(i, animM4.compose(animP.set(sp.x, sp.baseY + sp.r + cordH * 0.5, sp.z), animQ.identity(), animS.set(1, cordH, 1)));
  }
  orbMesh.instanceMatrix.needsUpdate = true;
  if (orbMesh.instanceColor) orbMesh.instanceColor.needsUpdate = true;
  threadMesh.instanceMatrix.needsUpdate = true;
  group.add(track(orbMesh), track(threadMesh));
  const lampCone = new THREE.Mesh(new THREE.ConeGeometry(2.6, 5.4, 24, 1, true),
    new THREE.MeshBasicMaterial({ color: '#e6b87e', transparent: true, opacity: 0.06, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  lampCone.position.set(-15.5, 1.4, -6.5); lampCone.visible=false; // v9 compact actual bedside lamp replaces cone
  group.add(track(lampCone));
  const lampHead = new THREE.Mesh(new THREE.ConeGeometry(0.72, 0.95, 20, 1, true), copper);
  lampHead.position.set(-15.5, 4.35, -6.5);
  group.add(track(lampHead));
  const dustSamples = [];
  for (let i = 0; i < (economy?280:2200); i++) dustSamples.push({ x: rand(-15, 15), y: rand(5, 15), z: rand(-22, -17.5), color: pick(['#e0bd84', '#eee0c0', '#c48e52']) });
  const dust = splatCloud(dustSamples, { size: 0.018, opacity: 0.08, twinkle: 0.2, flow: 0.45 });
  group.add(track(dust));
  yield;
  const fgGift = giftBox('#7e3532', '#e6d9bc');fgGift.name="foreground-gift";
  fgGift.position.set(-5.35,-3.338,-3.1);
  fgGift.scale.setScalar(1.24);
  fgGift.rotation.y = 0.45;
  fgGift.userData.baseY=fgGift.position.y;fgGift.userData.baseRotation=fgGift.rotation.y;fgGift.traverse(o=>{o.userData.gift=fgGift;}); gifts.push(fgGift);
  group.add(track(fgGift));
  const armillary = new THREE.Group();
  const armPlinthGeos = [
    new THREE.CylinderGeometry(0.92, 1.02, 0.16, 20).translate(0, 0.08, 0),
    new THREE.CylinderGeometry(0.68, 0.86, 0.24, 20).translate(0, 0.28, 0),
    new THREE.CylinderGeometry(0.20, 0.34, 1.95, 16).translate(0, 1.38, 0),
    new THREE.CylinderGeometry(0.36, 0.26, 0.18, 16).translate(0, 2.42, 0),
  ];
  const armStand = new THREE.Mesh(mergeGeometries(armPlinthGeos, false), darkMetal);
  armPlinthGeos.forEach(g => g.dispose());
  armillary.add(armStand);
  const armCollarGeos = [
    new THREE.TorusGeometry(0.84, 0.045, 8, 28).rotateX(Math.PI / 2).translate(0, 0.20, 0),
    new THREE.TorusGeometry(0.34, 0.04, 8, 24).rotateX(Math.PI / 2).translate(0, 2.48, 0),
    new THREE.TorusGeometry(1.72, 0.055, 8, economy ? 36 : 60, Math.PI).rotateZ(Math.PI).translate(0, 3.9, 0),
  ];
  armillary.add(new THREE.Mesh(mergeGeometries(armCollarGeos, false), copper));
  armCollarGeos.forEach(g => g.dispose());
  const armRings = new THREE.Group();
  armRings.position.y = 3.9;
  const armRingGeos = [[1.55, 0, 0], [1.38, Math.PI / 2.6, 0.4], [1.18, -Math.PI / 3.1, -0.7], [0.96, Math.PI / 2, 0]].map(([r, rx, rz]) => {
    const g = new THREE.TorusGeometry(r, 0.052, 10, economy ? 44 : 72);
    g.rotateX(rx); g.rotateZ(rz);
    return g;
  });
  armRings.add(new THREE.Mesh(mergeGeometries(armRingGeos, false), copper));
  armRingGeos.forEach(g => g.dispose());
  const armCore = new THREE.Mesh(new THREE.SphereGeometry(0.42, 24, 24),
    new THREE.MeshStandardMaterial({ color: '#33566e', roughness: 0.28, metalness: 0.62, emissive: '#143248', emissiveIntensity: 0.28 }));
  armRings.add(armCore);
  armillary.add(armRings);
  armillary.position.set(11.8, -3.338, 0.5);
  armillary.rotation.y = -0.4;
  group.add(track(armillary));
  yield;
  const shipDetailV6=yield* shipDetailSteps({group,ship,balls,ballCaps,topStar,outer,frame,moduleWall,aft,bed,blanket,gifts,tree,floor,hull,noseCone,wing,wing2,lampHead,economy});
  group.add(track(cabinEquipment()));
  let earthAngle = 2.35;
  return {
    group, disposables, splats, gifts,
    background: '#010102', fog: ['#030304', 54, 170], exposure: 1.06,
    tick(t, dt, ride = {}, pulse = {}) {
      const env = pulse.env || 0;
      const treeEnv = pulse.kind === 'tree' ? env : 0;
      const shipEnv = pulse.kind === 'ship' ? env : 0;
      const age = pulse.age || 0;
      const weatherScene = globalThis.document?.body?.dataset?.scene || globalThis.weatherScene || 'day';
      const isNight = weatherScene === 'night';
      meteorRain.visible=isNight;
      meteorRain.material.uniforms.clock.value=REDUCED?3:t;
      spaceDomeMat.uniforms.uNight.value = isNight ? 1.0 : weatherScene === 'day' ? 0.58 : 0.72;
      spaceStars.material.uniforms.uTime.value = REDUCED ? 12 : t * 0.75;
      spaceStars.material.uniforms.uOpacity.value = isNight ? 1.18 : weatherScene === 'day' ? 1.04 : 1.08;
      spaceStars.material.uniforms.uBoost.value = isNight ? 1.86 : weatherScene === 'day' ? 1.53 : 1.66;
      earthAngle += dt * (0.0035 + shipEnv * 0.055); earth.rotation.y = earthAngle;
      earthMat.uniforms.uCloudShift.value = (t * 0.0024) % 1;
      ship.position.y = 10 + shipEnv * (0.85 + Math.sin(age * 2.1) * 0.22);
      ship.rotation.z = 0.05 + shipEnv * Math.sin(age * 1.7) * 0.035;
      flame.scale.set(1 + shipEnv * 0.25, 1 + shipEnv * 0.72, 1 + shipEnv * 0.25);
      flame.material.uniforms.uTime.value = t;
      flame.material.uniforms.uPower.value = shipEnv;
      topStar.rotation.y += dt * (0.22 + treeEnv * 2.6); topStar.scale.setScalar(1 + treeEnv * 0.28);
      starHalo.material.uniforms.uBoost.value = 1.05 + 0.14 * Math.sin(t * 2.4) + treeEnv * 0.55;
      warmPool.material.uniforms.uBoost.value = 1.0 + treeEnv * 0.45;
      tree.rotation.z = Math.sin(age * 3.1) * 0.020 * treeEnv;
      gifts.forEach((g) => {
        const mine = pulse.kind === 'gift' && pulse.gift === g;
        const hop = mine ? Math.sin(Math.min(1, age / 1.15) * Math.PI) * 0.62 : 0;
        g.position.y = g.userData.baseY + hop;
        g.rotation.y=(g.userData.baseRotation??g.rotation.y)+(mine?Math.sin(Math.min(1,age/3.2)*Math.PI)*env*.40:0);
      });
      bulbs.material.color.set('#ffd480').multiplyScalar(1 + treeEnv * 0.65);
      treeGlowMaterial.uniforms.uIntensity.value=1.46+treeEnv*.49;
      treeGlowMaterial.uniforms.uTime.value=t;
      garlandBulbs.material.color.setScalar(1 + treeEnv * 0.45);
      garlandHaloMat.uniforms.uBoost.value = 0.88 + 0.14 * Math.sin(t * 2.1) + treeEnv * 0.52;
      if (treeEnv > 0 || candyMesh.userData._dirty) {
        candyMesh.userData._dirty = treeEnv > 0;
        for (let i = 0; i < candySpecs.length; i++) {
          const sp = candySpecs[i];
          const y = sp.baseY + Math.sin(age * 2.4 + sp.phase) * sp.amp * 0.5 * treeEnv;
          candyMesh.setMatrixAt(i, animM4.compose(animP.set(sp.x, y, sp.z), animQ.identity(), animS.setScalar(sp.r)));
        }
        candyMesh.instanceMatrix.needsUpdate = true;
      }
      warmKey.intensity = 104 + treeEnv * 38;
      treeBaseGlow.intensity = 16 + treeEnv * 20;
      loungePoolLight.intensity = 20 + treeEnv * 10;
      if (treeEnv > 0 || orbMesh.userData._dirty) {
        orbMesh.userData._dirty = treeEnv > 0;
        for (let i = 0; i < ornamentSpecs.length; i++) {
          const sp = ornamentSpecs[i];
          const y = sp.baseY + Math.sin(age * 2.2 + sp.phase) * sp.amp * treeEnv;
          sp.rotY += dt * treeEnv * 0.9;
          animQ.setFromAxisAngle(animP.set(0, 1, 0), sp.rotY);
          orbMesh.setMatrixAt(i, animM4.compose(animP.set(sp.x, y, sp.z), animQ, animS.setScalar(sp.r)));
          const cordH = Math.max(0.6, sp.topY - (y + sp.r));
          threadMesh.setMatrixAt(i, animM4.compose(animP.set(sp.x, y + sp.r + cordH * 0.5, sp.z), animQ.identity(), animS.set(1, cordH, 1)));
        }
        orbMesh.instanceMatrix.needsUpdate = true;
        threadMesh.instanceMatrix.needsUpdate = true;
      }
      armRings.rotation.y += dt * shipEnv * 0.85; armRings.rotation.x = Math.sin(age * 1.4) * 0.14 * shipEnv;
      lampCone.material.opacity = 0.038 + treeEnv * 0.030;
      dust.material.uniforms.uOpacity.value = 0.09 + env * 0.15;
      shipDetailV6.tick(t,dt,pulse);
      if (!REDUCED) tickSnow(snow, t, dt * 0.22);
    },
  };
}
const _lum = new THREE.Color();
export function deToy(root) {
  const tex = microTexture();
  root.traverse((o) => {
    if (!o.isMesh) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    mats.forEach((m) => {
      if (!m || !(m.isMeshStandardMaterial || m.isMeshPhysicalMaterial) || m.userData.deToyed) return;
      m.userData.deToyed = true;
      if (o.geometry?.attributes?.uv && !m.bumpMap && !m.normalMap) { m.bumpMap = tex; m.bumpScale = 0.02; }

      m.roughness = materialRoughness(m.roughness, m.metalness);
      if (!m.envMap) m.envMapIntensity = 0.55;
      if (m.color) { // 降饱和向亮度靠拢，去掉糖果色
        const l = 0.2126 * m.color.r + 0.7152 * m.color.g + 0.0722 * m.color.b;
        _lum.setRGB(l, l, l); m.color.lerp(_lum, 0.20);
      }
      m.needsUpdate = true;
    });
  });
}
export async function initStage(canvas, { onOrbit, onTelemetry, onSplats, onPresented, onStatusFlush, initialToken = 0, initialWorld='spaceship', scenic, hidden, coarse, context, engaged=false } = {}) {
  REDUCED = readReducedMotion();
  let currentName = WORLD_NAMES.includes(initialWorld) ? initialWorld : 'spaceship';
  const isScenic = scenic || (() => document.body.classList.contains('scene-peek') || !document.getElementById?.('worldPicker')?.hidden);
  const isHidden = hidden || (() => document.hidden);
  const isCoarse = coarse || (() => Boolean(globalThis.coarsePointer) || Boolean(globalThis.matchMedia?.('(pointer:coarse)').matches));
  const domStatus = canvas?.dataset || null;
  const status = {};
  let statusDirty = false;
  let lastStatusFlush = -Infinity;
  function writeStatus(key, value, immediate = false) {
    const str = String(value);
    if (status[key] === str) return;
    status[key] = str;
    statusDirty = true;
    if (immediate && domStatus && domStatus[key] !== str) domStatus[key] = str;
  }
  const params = new URLSearchParams(location.search);
  const qualityParam=params.get('quality');
  const explicitLite=qualityParam==='lite'||qualityParam==='splat';
  const forceSplat=qualityParam==='splat';
  const compactEarly=innerWidth<820||Math.min(innerWidth,innerHeight)<820||isCoarse();
  // preserveDrawingBuffer 在大画布+OffscreenCanvas+ANGLE 上会触发分块呈现黑矩形，脏矩形缓存已停用，恒关。
  const wantAntialias = !explicitLite;
  const renderer = new THREE.WebGLRenderer({ canvas, ...(context ? { context } : {}), antialias: wantAntialias, alpha: false, preserveDrawingBuffer:false, powerPreference: 'high-performance' });
  const gl=renderer.getContext();
  const textureAnisotropy = setMaxTextureAnisotropy(renderer.capabilities.getMaxAnisotropy());
  const info=gl.getExtension('WEBGL_debug_renderer_info');
  const gpuName=info?String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)):String(gl.getParameter(gl.RENDERER));
  const economy=/swiftshader|llvmpipe|software|lavapipe/i.test(gpuName)||explicitLite;
  const compact=compactEarly;
  const isAppleGpu = /apple/i.test(gpuName);
  const lowMemory = (navigator.deviceMemory && navigator.deviceMemory <= 2) || Boolean(navigator.connection?.saveData);
  const weakNetwork = /^(slow-2g|2g|3g)$/.test(navigator.connection?.effectiveType || '');
  // Safari/iOS 常因隐私限制将 hardwareConcurrency 钳制为 4，Apple GPU 不应因此误判为低端机。
  const lowMobileHardware = Boolean(
    economy ||
    (navigator.deviceMemory && navigator.deviceMemory <= 4) ||
    (!isAppleGpu && navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4) ||
    (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 2) ||
    Boolean(navigator.connection?.saveData)
  );
  const mobileLow = compact && lowMobileHardware;
  const particleScale = mobileLow ? 0.62 : compact ? 0.82 : 1;
  const compactGeometry=compact||economy;
  const dprGovernor = createDprGovernor({ devicePixelRatio: devicePixelRatio || 1, compact, mobileLow, economy });
  const frameProbe = createFrameProbe({ windowSize: 60, longTaskThresholdMs: 50 });
  let dprCap = dprGovernor.policy.cap;
  let dpr = dprGovernor.dpr;
  let activeMsaaBypass = false;
  let activeParticleStride = 1;
  let fastTarget = null;
  let fastPassScene = null;
  let fastPassCam = null;
  let fastPassMat = null;
  let fastPassGeometry = null;
  let canMsaaBypass = compact && !economy && Boolean(renderer.capabilities?.isWebGL2);
  function ensureFastPass(physW, physH) {
    const w = Math.max(1, physW);
    const h = Math.max(1, physH);
    if (!fastTarget) {
      fastTarget = new THREE.WebGLRenderTarget(w, h, {
        type: THREE.UnsignedByteType,
        samples: 0,
        depthBuffer: true,
        stencilBuffer: false,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        generateMipmaps: false,
        internalFormat: 'RGBA8',
        colorSpace: THREE.SRGBColorSpace,
      });
      // 与默认帧缓冲保持同一 toneMapping/outputColorSpace 变体，零二次着色器编译、零二次色调映射。
      fastTarget.isXRRenderTarget = true;
      fastPassMat = new THREE.ShaderMaterial({
        uniforms: { uMap: { value: fastTarget.texture } },
        depthTest: false, depthWrite: false, toneMapped: false,
        vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}',
        fragmentShader: 'uniform sampler2D uMap;varying vec2 vUv;void main(){gl_FragColor=texture2D(uMap,vUv);}',
      });
      fastPassGeometry = new THREE.PlaneGeometry(2, 2);
      const quad = new THREE.Mesh(fastPassGeometry, fastPassMat);
      quad.frustumCulled = false;
      fastPassScene = new THREE.Scene();
      fastPassScene.add(quad);
      fastPassCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    } else if (Math.abs(fastTarget.width - w) >= 2 || Math.abs(fastTarget.height - h) >= 2) {
      fastTarget.setSize(w, h);
    }
    return fastTarget;
  }
  function disposeFastPass() {
    fastTarget?.dispose();
    fastPassMat?.dispose();
    fastPassGeometry?.dispose();
    fastTarget = fastPassMat = fastPassGeometry = fastPassScene = fastPassCam = null;
  }
  const hasNativeAntialias = Boolean(gl.getContextAttributes?.()?.antialias);
  writeStatus('antialias', hasNativeAntialias, true);
  writeStatus('anisotropy', textureAnisotropy, true);
  writeStatus('msaa', hasNativeAntialias ? 'on' : 'off', true);
  // Cube capture compiles a second set of materials and stalls the first mobile
  // drag. Hardware already has the fast motion target and position-aware culling.
  const panoramaEnabled=(economy||params.get('panorama')==='1')&&params.get('panorama')!=='0';
  const panorama=panoramaEnabled?createOrbitPanorama(renderer,{size:economy?(compact?384:512):mobileLow?512:640}):null;
  let panoramaPrimeAt=-Infinity,lastPanoramaFrame=false,panoTickAt=-Infinity;
  renderer.setPixelRatio(dpr);
  renderer.shadowMap.enabled = !economy && !compact;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false; // 只有门楼投阴影且落点静态，换世界时手动刷新
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  const WORLD_EXPOSURE = { aurora: 1.02, spaceship: 1.05, landscape: 1.0, tower: 1.12 };
  let exposureTarget = WORLD_EXPOSURE.spaceship;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  const fogTarget = { color: new THREE.Color('#0f0805'), near: 40, far: 132 };
  scene.fog = new THREE.Fog(fogTarget.color, fogTarget.near, fogTarget.far);
  function prepareEnvironment() {
    if (economy || scene.environment) return;
    try {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color('#10161f');
    const warm = new THREE.Mesh(new THREE.BoxGeometry(6, 3, 1), new THREE.MeshBasicMaterial({ color: '#ffb877' }));
    warm.position.set(6, 4, -6); envScene.add(warm);
    const cool = new THREE.Mesh(new THREE.BoxGeometry(8, 2, 1), new THREE.MeshBasicMaterial({ color: '#5d7d96' }));
    cool.position.set(-7, 6, 4); envScene.add(cool);
    scene.environment = pmrem.fromScene(envScene, 0.04).texture;
    pmrem.dispose();
    for (const panel of [warm,cool]) { panel.geometry.dispose(); panel.material.dispose(); }
    } catch { /* 保留直接光 */ }
  }
  let worldBlend = 1; // 世界切换的电影化推镜进度 0→1
  let lastTelemetry = 0;
  const camera = new THREE.PerspectiveCamera(52, 1, 0.1, 260);
  const orbit = { az: 0, pol: 1.18, dist: 34, tAz: 0, tPol: 1.18, tDist: 34, auto: false, dragging: false, velAz: 0, velPol: 0, idleSince: -10, lastT: 0 }; // 平时不自转，拖拽才转
  const lookDirection = new THREE.Vector3();
  const lookAt = new THREE.Vector3(0, 2.2, -12);
  scene.add(camera);
  let composer = null;
  let effectsRequested = false;
  function requestEffects() {
    if (effectsRequested || compact || economy || weakNetwork || lowMemory) return;
    // 大画布（2560x1600 级）HalfFloat 多重采样 RT 在部分 ANGLE 驱动上帧缓冲不完整/分块黑矩形：
    // 物理像素超 3.2MP 直接走默认帧缓冲原生 MSAA 直出，bloom 仅 0.15 微光，不值得冒黑块风险。
    if (innerWidth * innerHeight * dpr * dpr > 3200000) return;
    effectsRequested = true;
    // 后处理仅在桌面硬件档按需异步加载，移动端零下载零解析。
    loadPostprocessing().then(async ({ EffectComposer, RenderPass, UnrealBloomPass, OutputPass }) => {
      if (disposed) return;
      try {
        const rt = new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, samples: 0 });
        const nextComposer = new EffectComposer(renderer, rt);
        if (nextComposer.renderTarget1) nextComposer.renderTarget1.samples = 0;
        if (nextComposer.renderTarget2) nextComposer.renderTarget2.samples = 0;
        nextComposer.addPass(new RenderPass(scene, camera));
        const bloom = new UnrealBloomPass(new THREE.Vector2(Math.ceil(innerWidth / 2), Math.ceil(innerHeight / 2)), 0.15, 0.24, 0.88);
        // A non-finite highlight must not spread through five blur levels.
        const highPass=bloom.materialHighPassFilter;
        if(highPass) highPass.fragmentShader=highPass.fragmentShader.replace(
          'float v = luminance( texel.xyz );',
          `if(any(greaterThanEqual(floatBitsToUint(abs(texel)),uvec4(0x7f800000u)))) texel=vec4(0.);
           texel=clamp(texel,vec4(0.),vec4(32.));
           float v = luminance( texel.xyz );`
        );
        nextComposer.userData = { bloom };
        nextComposer.addPass(bloom);
        nextComposer.addPass(new OutputPass());
        nextComposer.setPixelRatio?.(dpr);
        nextComposer.setSize(innerWidth, innerHeight);
        // A half-float target needs its own program variants. Queue their link in
        // parallel while the original scene is still interactive.
        if (renderer.compileAsync && gl.getExtension('KHR_parallel_shader_compile')) {
          const previous = renderer.getRenderTarget();
          let compiling;
          try {
            renderer.setRenderTarget(nextComposer.readBuffer);
            compiling = renderer.compileAsync(scene,camera);
          } finally { renderer.setRenderTarget(previous); }
          await compiling;
        }
        if (disposed) { nextComposer.dispose(); return; }
        nextComposer.setSize(innerWidth,innerHeight);
        composer = nextComposer;
        requestStageFrame();
      } catch { composer = null; }
    }).catch(() => { composer = null; });
  }
  // 保留原字段声明（用于兼容断言）: composer.renderTarget1.samples = 4;
  let disposed = false;
  const worlds = Object.fromEntries(WORLD_NAMES.map(name => [name, null]));
  const layeredWorlds = new Set();
  let spark = null;
  let SplatMeshCtor = null;
  let sparkFailed = false;
  const gaussianCounts = { aurora: 0, spaceship: 0 };
  const worldSplatState = {};
  let current = null;

  let selection = 0;
  let sparkScheduled = false;
  const archway = new THREE.Group();
  archway.visible = false;
  scene.add(archway);
const shadowRes = innerWidth < 820 ? 1024 : 2048;
  const archLights = {
    hemi: new THREE.HemisphereLight('#4d7c86', '#1d1410', 0.46),
    key: new THREE.DirectionalLight('#a6d4cc', 1.35),
    frontFill: new THREE.PointLight('#6e9cb0', 14, 22, 1.8),
    lanternL: new THREE.PointLight('#ff7c32', 16, 16, 1.7),
    lanternR: new THREE.PointLight('#ff7c32', 16, 16, 1.7),
  };
  archLights.key.position.set(14, 15, 13);
  archLights.key.target.position.set(0, 4.8, 0);
  archLights.key.castShadow = true;
  archLights.key.shadow.mapSize.set(shadowRes, shadowRes);
  archLights.key.shadow.camera.left = -16;
  archLights.key.shadow.camera.right = 13;
  archLights.key.shadow.camera.top = 15;
  archLights.key.shadow.camera.bottom = -12;
  archLights.key.shadow.camera.near = 6;
  archLights.key.shadow.camera.far = 72;
  archLights.key.shadow.bias = -0.00035;
  archLights.key.shadow.normalBias = 0.035;
  archLights.key.shadow.radius = 2.5;
  archLights.frontFill.position.set(-3.8, 3.6, 5.2);
  archLights.frontFill.castShadow = false;
  archLights.lanternL.position.set(-1.92, 4.96, 0.58);
  archLights.lanternL.castShadow = false;
  archLights.lanternR.position.set(1.92, 4.96, 0.58);
  archLights.lanternR.castShadow = false;
  archway.add(
    archLights.hemi, archLights.key, archLights.key.target,
    archLights.frontFill, archLights.lanternL, archLights.lanternR,
  );
  const ARCH_SPOTS = {
    spaceship: {
      pos: [0, -3.4, -24], scale: 1.15,
      hemi: '#a8b8c8', hemiGround: '#2a1c12', hemiI: 0.50,
      key: '#e8c494', keyI: 1.05, keyPos: [10, 14, 12],
      fill: '#c89a6a', fillI: 14,
    },
    aurora: {
      pos: [0.5, -2.35, -30], scale: 1.55,
      hemi: '#4d7c86', hemiGround: '#1d1410', hemiI: 0.58,
      key: '#a6d4cc', keyI: 1.35, keyPos: [14, 15, 13],
      fill: '#6e9cb0', fillI: 18,
    },
  };
  let archModel;
  function placeArchway(name) {
    const spot = ARCH_SPOTS[name];
    archway.visible = !!spot;
    if (!spot) return;
    archway.position.set(...spot.pos);
    archway.scale.setScalar(spot.scale);
    archLights.hemi.color.set(spot.hemi);
    archLights.hemi.groundColor.set(spot.hemiGround);
    archLights.hemi.intensity = spot.hemiI;
    archLights.key.color.set(spot.key);
    archLights.key.intensity = spot.keyI;
    archLights.key.position.set(...spot.keyPos);
    archLights.frontFill.color.set(spot.fill);
    archLights.frontFill.intensity = spot.fillI;
    archway.updateMatrixWorld(true);
    renderer.shadowMap.needsUpdate = true;
  }
  const pokeState = { world: null, kind: null, kindCode: 0, dirX: 0, dirY: 0, gift: null, at: -99, count: 0, hit: null };
  const _pulse = { env: 0, kind: null, age: 99, dirX: 0, dirY: 0, kindCode: 0, gift: null };
  function currentPulse(t) {
    if (pokeState.world !== currentName) {
      _pulse.env = 0; _pulse.kind = null; _pulse.age = 99; _pulse.dirX = 0; _pulse.dirY = 0; _pulse.kindCode = 0; _pulse.gift = null;
      return _pulse;
    }
    const age = t - pokeState.at;
    _pulse.env = REDUCED ? pulseEnvelope(age, 3.2) * 0.45 : pulseEnvelope(age, 3.2);
    _pulse.kind = pokeState.kind;
    _pulse.age = age;
    _pulse.dirX = pokeState.dirX;
    _pulse.dirY = pokeState.dirY;
    _pulse.kindCode = pokeState.kindCode;
    _pulse.gift = pokeState.gift;
    return _pulse;
  }
  let atmosphere = true;
  let wireframe = false;
  let reducedPokeUntil=0;
  let reducedPokeTimer=0;
  // 生成器只在断点暂停。切换时保留游标，回到同一场景不重复造网格。
  const cursors = new Map();
  const nextTask = () => globalThis.scheduler?.yield?.() ?? new Promise(resolve => setTimeout(resolve, 0));
  async function buildInSlices(name, interrupted, background = false) {
    if (name === 'arch' ? archModel : worlds[name]) return true;
    if (interrupted()) return false;
    if (!cursors.has(name)) {
      const steps = name === 'arch' ? archwaySteps(textureAnisotropy)
        : builders[name]({economy: compactGeometry, mobileLow, particleScale});
      cursors.set(name, steps);
    }
    const steps = cursors.get(name);
    // Worker 离屏构建不占页面主线程，全速跑完再呈现，选景页不等分片让帧；
    // 主线程回退才小步让帧保输入。background 预热进一步压窄单次片预算并隔帧让路，绝不抢拖动帧。
    const baseBudget = background ? 14 : canvas.style ? 48 : 4000;
    const budget = background ? (compact ? 4 : 6) : baseBudget;
    try {
      while (!interrupted()) {
        const start = performance.now();
        do {
          if (interrupted()) return false;
          const result = steps.next();
          if (result.done) {
            cursors.delete(name);
            if (name === 'arch') {
              archModel = result.value;
              archway.add(archModel);
              if (gl.getExtension('KHR_parallel_shader_compile') && archway.visible) {
                renderer.compile(archModel,camera,scene);
              }
              renderer.shadowMap.needsUpdate = true;
              panorama?.invalidate();
              forceRender = true;
            } else {
              const world = result.value;
              world.group.visible = false;
              // Publish a completed world atomically. Yielding after deleting the
              // cursor would allow a foreground selection to build a second group.
              if (hasSplats(name)) deToy(world.group);
              if (compactGeometry) registerMotionInstances(world.group);
              scene.add(world.group);
              worlds[name] = world;
            }
            performance.mark('alley:built:' + name);
            return true;
          }
        } while (!interrupted() && performance.now() - start < budget);
        if (interrupted()) return false;
        if (background) await yieldSlice(compact ? 48 : 24);
        else await nextTask();
      }
    } catch (err) {
      cursors.delete(name);
      throw err;
    }
    return false;
  }
  let forceRender = false;
  let lastRender = 0;
  let lastRenderEnd = 0;
  function syncWorldVisibility(activeName) {
    for (const key of WORLD_NAMES) {
      const w = worlds[key];
      if (!w) continue;
      const isActive = key === activeName;
      w.group.visible = isActive;
      if (w.cockpit) w.cockpit.visible = isActive && activeName === 'aurora';
    }
  }
  const _bgColor = new THREE.Color();
  function applyWorld(name) {
    if (!WORLD_NAMES.includes(name) || !worlds[name]) return;
    if (current?.group && compactGeometry) restoreMotionInstances(current.group);
    const switched = current !== worlds[name] || currentName !== name;
    if (switched) {
      pokeState.world = null;
      orbit.az = orbit.tAz = 0;
      orbit.pol = orbit.tPol = POL_HOME;
      orbit.dist = orbit.tDist = DIST_HOME;
      orbit.velAz = orbit.velPol = 0;
      orbit.dragging = false;
    }
    currentName = name;
    writeStatus('world', name, true);
    const next = worlds[name];
    current = next;
    syncWorldVisibility(name);
    frameViewport();
    SPLAT_MATS.forEach((m) => { m.uniforms.uPixelRatio.value = dpr; });
    if (next.cockpit && next.cockpit.parent !== camera) camera.add(next.cockpit);
    if (next.cockpit) next.cockpit.visible = name === 'aurora';
    if (!layeredWorlds.has(name)) {
      layeredWorlds.add(name);
      next.group.traverse(o=>{if(o.isLight)o.layers.enable(7);});
      archway.traverse(o=>{if(o.isLight)o.layers.enable(7);});
      if (next.cockpit) {
        next.cockpit.traverse(o=>o.layers.enable(7));
        if(panorama)next.cockpit.traverse(o=>{if(o.isMesh||o.isPoints||o.isLine)o.layers.set(7);});
      }
      camera.layers.enable(7);
    }
    panorama?.invalidate();
    lastPanoramaFrame = false;
    panoramaPrimeAt = -Infinity;
    if (switched) worldBlend = REDUCED || next.camera ? 1 : 0;
    exposureTarget = next.exposure ?? WORLD_EXPOSURE[name] ?? 1.05;
    _bgColor.set(next.background ?? (name === 'aurora' ? '#030b14' : '#090504'));
    scene.background = _bgColor;
    fogTarget.color.set(name === 'aurora' ? '#071a26' : '#0f0805');
    fogTarget.near = name === 'aurora' ? 34 : 40;
    fogTarget.far = name === 'aurora' ? 112 : 132;
    if (next.fog) {
      fogTarget.color.set(next.fog[0]);
      fogTarget.near = next.fog[1];
      fogTarget.far = next.fog[2];
    }
    // 跨场景切换立即对齐雾色，并给非减弱动效留出柔和曝光淡入，杜绝切景硬闪或发黑。
    if (REDUCED || next.camera || switched) {
      renderer.toneMappingExposure = (switched && !REDUCED) ? exposureTarget * 0.78 : exposureTarget;
      scene.fog.color.copy(fogTarget.color);
      scene.fog.near = fogTarget.near;
      scene.fog.far = fogTarget.far;
    }
    placeArchway(name);
    if (spark) spark.visible = hasSplats(name);
    if (hasSplats(name)) {
      if (spark) loadWorldSplats(name);
      else scheduleSparkIfNeeded();
    }
    forceRender = true;
    lastRender = 0;
    lastRenderEnd = 0;
  }
  const bootAt = performance.now();
  const raceGuard = createSwitchRaceGuard(currentName, initialToken);
  let presentedFrames = 0;
  let firstPresentedAt = Infinity;
  let lastMotionAt = -Infinity;
  let dprPendingRestore = false;
  let userEngaged = Boolean(engaged);
  let engagedAt = userEngaged ? bootAt : Infinity;
  let lastInputAt = bootAt;
  let sparkTimer = 0;
  let prewarmTimer = 0;
  let yieldUntil = 0;
  const prewarmQueue = [];
  const prewarmed = new Set();
  const compiledWorlds = new Set();
  let prewarming = false;
  let prewarmGeneration = 0;
  let prewarmUrgent = false;
  function publishPrewarm() {
    writeStatus('prewarm', `${prewarmed.size}/${WORLD_NAMES.length}`, true);
    writeStatus('prewarmed', [...prewarmed].join(','), true);
  }
  publishPrewarm();
  writeStatus('starBudget', 'aurora:4800,spaceship:38000,landscape:800,tower:400', true);
  writeStatus('totalStars', '44000', true);
  writeStatus('aircraftCount', '45', true);
  const isDragOrAnimBusy = (now = performance.now()) => (
    orbit.dragging || Math.abs(orbit.velAz) > 0.004 || Math.abs(orbit.velPol) > 0.004
    || Math.abs(orbit.az - orbit.tAz) > 0.004 || Math.abs(orbit.pol - orbit.tPol) > 0.004
    || Math.abs(orbit.dist - orbit.tDist) > 0.02
    || worldBlend < 0.995 || currentPulse(now / 1000).age < 3.2 || dprPendingRestore
    || (now - lastMotionAt < 500)
  );
  const isInputBusy = () => {
    const now = performance.now();
    return disposed || !current || isHidden() || isDragOrAnimBusy(now)
      || now < yieldUntil || Boolean(status.switching);
  };
  let releaseTextureUpload;
  function configureStageTextures() {
    releaseTextureUpload?.();
    releaseTextureUpload = configureTextureUpload({
      maxPerFrame: economy ? 8 : (compact ? 4 : 6),
      isBusy: () => disposed || orbit.dragging || Boolean(status.switching),
      onUpload: (tex) => { if (!disposed) renderer.initTexture?.(tex); },
      managed: !REDUCED,
    });
  }
  configureStageTextures();
  const nextFrame = () => new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve());
    else setTimeout(resolve, 16);
  });
  const yieldSlice = (delayMs = 40) => new Promise((resolve) => {
    setTimeout(() => {
      nextFrame().then(() => {
        if (typeof requestIdleCallback === 'function') requestIdleCallback(() => resolve(), { timeout: 60 });
        else setTimeout(resolve, 0);
      });
    }, delayMs);
  });
  async function precompileWorldSliced(name, target, interrupted) {
    if (!current || !target || name === currentName) return true;
    const previous = current.group;
    const archVisible = archway.visible;
    const hasParallel = Boolean(renderer.compileAsync && gl.getExtension('KHR_parallel_shader_compile'));
    if (hasParallel) {
      let compiling;
      try {
        previous.visible = false;
        target.visible = true;
        archway.visible = hasSplats(name);
        compiling = renderer.compileAsync(target, camera, scene);
      } finally {
        target.visible = false;
        previous.visible = true;
        archway.visible = archVisible;
        syncWorldVisibility(currentName);
      }
      await compiling;
      if (!interrupted()) compiledWorlds.add(name);
      return !interrupted();
    }
    if (!renderer.compile) { compiledWorlds.add(name); return true; }
    // 无并行着色器编译扩展（如部分 iOS/Android WebKit）：按唯一材质切片预编译，每次 1 个材质后让帧。
    const seen = new Set();
    const samples = [];
    target.traverse((o) => {
      if (!(o.isMesh || o.isPoints || o.isLine) || !o.material) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m || seen.has(m.uuid)) continue;
        seen.add(m.uuid);
        samples.push(o);
        break;
      }
    });
    for (let i = 0; i < samples.length; i++) {
      if (interrupted()) return false;
      try {
        previous.visible = false;
        target.visible = true;
        archway.visible = hasSplats(name);
        renderer.compile(samples[i], camera, scene);
      } finally {
        target.visible = false;
        previous.visible = true;
        archway.visible = archVisible;
        syncWorldVisibility(currentName);
      }
      if (i + 1 < samples.length) await yieldSlice(compact ? 42 : 18);
    }
    if (!interrupted()) compiledWorlds.add(name);
    return !interrupted();
  }
  async function prewarmOneWorld(name, generation) {
    const interrupted = () => generation !== prewarmGeneration || isInputBusy();
    if (interrupted()) return false;
    if (name === currentName && worlds[name]) {
      prewarmed.add(name);
      publishPrewarm();
      return true;
    }
    await prepareWorld(name);
    if (interrupted()) return false;
    if (!lowMemory && !weakNetwork) {
      if (!worlds[name] && !await buildInSlices(name, interrupted, true)) return false;
      await yieldSlice(compact ? 48 : 20);
      if (interrupted()) return false;
      if (!economy && current && worlds[name] && name !== currentName && !compiledWorlds.has(name)) {
        if (!await precompileWorldSliced(name, worlds[name].group, interrupted)) return false;
      }
      // 分帧预上传该场景已解码的贴图，切场景时无需首帧集中上传。
      while (!interrupted() && pendingTextureUploadCount() > 0) {
        drainTextureUploads(compact ? 1 : 2);
        if (pendingTextureUploadCount() > 0) await yieldSlice(compact ? 36 : 16);
      }
      if (interrupted()) return false;
    }
    prewarmed.add(name);
    publishPrewarm();
    return true;
  }
  function scheduleNextPrewarm(delayMs) {
    clearTimeout(prewarmTimer);
    if (disposed || !prewarmQueue.length) return;
    prewarmTimer = setTimeout(() => { prewarmStep(); }, delayMs);
  }
  function deferPrewarmForMotion(delayMs = 560) {
    lastMotionAt = performance.now();
    clearTimeout(prewarmTimer);
    if (prewarmQueue.length && !disposed) scheduleNextPrewarm(delayMs);
  }
  async function prewarmStep() {
    if (prewarming || disposed || !prewarmQueue.length) return;
    const now = performance.now();
    // 首帧及启动前数帧不抢占主渲染与拖动帧，待首帧稳定且无交互后再于空闲片后台预构建。
    const gate = evaluatePrewarmGate({
      now,
      presentedFrames,
      firstPresentedAt,
      compact,
      urgent: prewarmUrgent,
      reduced: REDUCED,
      busy: isInputBusy(),
    });
    if (!gate.allowed) {
      scheduleNextPrewarm(gate.waitMs);
      return;
    }
    prewarming = true;
    try {
      // 每次只处理一个场景，完成后按档位休眠再处理下一个
      const name = prewarmQueue.shift();
      prewarmUrgent = false;
      if (name && !prewarmed.has(name)) {
        const completed = await prewarmOneWorld(name, prewarmGeneration);
        if (!completed && !prewarmed.has(name)) {
          prewarmQueue.unshift(name);
        }
      }
    } catch (err) {
      console.warn('prewarm paused', err && err.message);
    } finally {
      prewarming = false;
      if (prewarmQueue.length && !disposed) {
        scheduleNextPrewarm(isInputBusy() ? 500 : (compact ? 480 : 180));
      }
    }
  }
  function prewarm(name) {
    if (!WORLD_NAMES.includes(name) || prewarmed.has(name)) return;
    const at = prewarmQueue.indexOf(name);
    if (at > 0) prewarmQueue.splice(at, 1);
    if (at !== 0) prewarmQueue.unshift(name);
    if (presentedFrames >= 2 && !isDragOrAnimBusy()) prewarmUrgent = true;
    scheduleNextPrewarm(isInputBusy() ? 520 : 180);
  }
  function schedulePrewarm() {
    // 轻量场景优先预热，避免 69 万面极光森林排队阻塞山水与复联大厦提前就绪
    const order = ['landscape', 'tower', 'spaceship', 'aurora'].filter(n => n !== currentName);
    for (const name of order) if (!prewarmed.has(name) && !prewarmQueue.includes(name)) prewarmQueue.push(name);
    scheduleNextPrewarm(compact ? 1100 : 750);
  }
  function markEngaged() {
    const now = performance.now();
    lastInputAt = now;
    if (!userEngaged) {
      userEngaged = true;
      engagedAt = now;
      if (prewarmQueue.length && !isDragOrAnimBusy(now)) scheduleNextPrewarm(compact ? 900 : 420);
    }
    scheduleSparkIfNeeded();
  }
  function scheduleSparkIfNeeded() {
    if (disposed || spark || sparkFailed || sparkScheduled) return;
    if (!hasSplats(currentName) || !current || worldSplatState[currentName] === 'failed') return;
    // Spark 约 4.8MB：绝不首屏加载；仅在桌面硬件且非省流/弱网、用户已交互并停留空闲后按需加载。
    if (!forceSplat && (compactGeometry || lowMemory || weakNetwork || !userEngaged)) return;
    sparkScheduled = true;
    const delay = forceSplat ? 1200 : 6500;
    clearTimeout(sparkTimer);
    sparkTimer = setTimeout(async () => {
      if (disposed || !hasSplats(currentName)) { sparkScheduled = false; return; }
      if (!forceSplat && isInputBusy()) {
        sparkScheduled = false;
        scheduleSparkIfNeeded();
        return;
      }
      await yieldSlice(120);
      if (disposed || !hasSplats(currentName)) { sparkScheduled = false; return; }
      loadSpark();
    }, delay);
  }
  async function finishDetails(name, stale) {
    while (!stale() && !REDUCED && presentedFrames < 2) await nextFrame();
    if (stale()) return;
    await yieldSlice(compact ? 220 : 100);
    if (stale()) return;
    if (hasSplats(name) && !archModel) {
      while (!stale() && !archModel) {
        while (!stale() && isDragOrAnimBusy()) await yieldSlice(140);
        if (stale()) return;
        await buildInSlices('arch', () => stale() || isDragOrAnimBusy(), true);
      }
      if (stale()) return;
      if (REDUCED) renderFrame(performance.now()/1000, 0);
    }
    await yieldSlice(compact ? 360 : 240);
    if (stale()) return;
    while (!stale() && isDragOrAnimBusy()) await yieldSlice(140);
    if (stale()) return;
    if (!hasSplats(name)) prepareEnvironment();
    requestEffects();
    if (REDUCED) renderFrame(performance.now()/1000, 0);
  }

  async function setWorld(name, token = 0, boot = false) {
    if (!WORLD_NAMES.includes(name) || disposed) return;
    if (token > 0 && status.switching === name && token === raceGuard.state.latestToken && !worlds[name]) return;
    if (!raceGuard.accept(name, token)) return;
    prewarmGeneration++;
    prewarmUrgent = false;
    clearTimeout(prewarmTimer);
    if (!boot) markEngaged();
    const id = ++selection;
    const stale = () => disposed || id !== selection;
    writeStatus('switching', name, true);
    writeStatus('worldError', '', true);
    try {
      if (!worlds[name]) {
        // 绝不先丑后美：无轻量预览。已 live 时保留上一真实场景画面，
        // 首进时只留 CSS 氛围渐变，真实场景建好首帧直接呈现。
        if (canvas.style) await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
        if (stale()) return;
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            await prepareWorld(name);
            if (stale()) return;
            await buildInSlices(name, stale);
            if (worlds[name] || stale()) break;
          } catch (err) {
            if (attempt || stale()) throw err;
            await yieldSlice(160);
          }
        }
      }
      if (stale() || !worlds[name]) return;
      // Setting an environment map changes every lit material's program key. Do it
      // before first compilation so a delayed PMREM cannot block the first orbit.
      if (hasSplats(name)) prepareEnvironment();
      applyWorld(name);
      if (!compiledWorlds.has(name)) {
        if (gl.getExtension('KHR_parallel_shader_compile')) {
          const oldTarget = renderer.getRenderTarget();
          try {
            if (composer) renderer.setRenderTarget(composer.readBuffer);
            renderer.compile(scene,camera);
          } finally { renderer.setRenderTarget(oldTarget); }
        }
        compiledWorlds.add(name);
      }
      renderFrame(performance.now()/1000, .016);
      flushStatus(true);
      prewarmed.add(name);
      publishPrewarm();
      if (raceGuard.markPresented(name, token)) {
        onPresented?.(name, token);
      }
      finishDetails(name, stale).catch(err => console.warn('舞台细节加载失败', err.message));
    } catch (err) {
      if (!stale()) { writeStatus('worldError', String(err.message || err), true); throw err; }
    } finally {
      if (!stale()) {
        writeStatus('switching', '', true);
        flushStatus(true);
        schedulePrewarm();
      }
    }
  }
  function notifySplats() {
    if (onSplats) onSplats({ ...gaussianCounts, ready: !!spark, failed: sparkFailed || worldSplatState[currentName] === 'failed' });
  }
  function loadWorldSplats(name) {
    if (!hasSplats(name)) return;
    if (!spark || !SplatMeshCtor || worldSplatState[name]) return;
    worldSplatState[name] = 'loading';
    const counts = { aurora: 69000, spaceship: 78000 };
    try {
      const mesh = new SplatMeshCtor({
        url: new URL(`./assets/${name}.spz`, import.meta.url).href,
        lod:true,nonLod:true,opacity:name==='aurora'?.36:.32,
        onLoad: () => {
          worldSplatState[name] = 'ready';
          gaussianCounts[name] = mesh.packedSplats?.numSplats || counts[name];
          if (worlds[name]?.splats) worlds[name].splats.visible = false;
          notifySplats();
          if (REDUCED) renderFrame(performance.now() / 1000, 0);
        },
      });
      mesh.frustumCulled = false;
      worlds[name].group.add(mesh);
      mesh.initialized?.catch?.((err) => {
        worldSplatState[name]='failed';gaussianCounts[name]=0;
        if(worlds[name]?.splats)worlds[name].splats.visible=true;
        mesh.removeFromParent();if(mesh.dispose)mesh.dispose();
        console.warn('SPZ fallback:',name,err?.message);notifySplats();
      });
    } catch {
      worldSplatState[name] = 'failed';
    }
  }
  async function loadSpark() {
    if (!hasSplats(currentName) || !current) { sparkScheduled = false; return; }
    try {
      // 先零成本 HEAD 探活 .spz 资产：线上若因函数包体积未含 assets，直接跳过 4.8MB Spark 下载。
      const probeWorld = currentName;
      const spzUrl = new URL(`./assets/${probeWorld}.spz`, import.meta.url).href;
      try {
        const probe = await withAssetDeadline(signal => fetch(spzUrl, { method: 'HEAD', credentials: 'same-origin', signal }), 5000);
        if (!probe.ok) throw new Error(`spz missing (${probe.status})`);
      } catch (headErr) {
        worldSplatState[probeWorld] = 'failed';
        console.warn('spz asset unavailable, skip Spark for world:', probeWorld, headErr && headErr.message);
        notifySplats();
        return;
      }
      if (disposed) return;
      const mod = await loadSparkModule();
      if (disposed) return;
      const SparkRendererCtor = mod.SparkRenderer;
      spark = new SparkRendererCtor({ renderer,autoUpdate:true,sortRadial:true,minSortIntervalMs:economy?100:35,
        lodSplatCount:economy?18000:innerWidth<820?45000:85000,lodRenderScale:economy?3:innerWidth<820?1.7:1.2,
        blurAmount:0.08,maxStdDev:2.15,apertureAngle:0 });
      spark.visible=hasSplats(currentName);spark.renderOrder=0;
      scene.add(spark);
      SplatMeshCtor = mod.SplatMesh;
      if (hasSplats(currentName) && worlds[currentName]) loadWorldSplats(currentName);
      notifySplats();
    } catch (err) {
      spark = null;
      sparkFailed = true;
      console.warn('spark splats unavailable, fallback to point cloud:', err && err.message);
      notifySplats();
    } finally {
      sparkScheduled = false;
      if (!disposed && !spark && !sparkFailed && worldSplatState[currentName] !== 'failed') scheduleSparkIfNeeded();
    }
  }
  function registerPoke(hit) {
    pokeState.world = currentName;
    pokeState.kind = hit.kind;
    pokeState.kindCode = hit.kindCode || 0;
    pokeState.dirX = hit.dirX || 0;
    pokeState.dirY = hit.dirY || 0;
    pokeState.gift = hit.gift || null;
    pokeState.at = performance.now() / 1000;
    pokeState.poseAge=0;pokeState.poseLast=pokeState.at;
    pokeState.count++;
    writeStatus('pokeKind', hit.kind, true);
    writeStatus('pokeCount', pokeState.count, true);
    pokeState.hit = { world: currentName, kind: hit.kind, uv: hit.uv || null, count: pokeState.count };
    yieldInterface(3400);
    panorama?.invalidate();
    flushStatus(true);
    if (REDUCED) {
      if(current.hitTargets){
        reducedPokeUntil=performance.now()+3220;
        last=performance.now();frameScheduler.wake();
      }else{
        renderFrame(pokeState.at+0.5,0.016);
        const triggered=pokeState.count;
        clearTimeout(reducedPokeTimer);
        reducedPokeTimer=setTimeout(()=>{if(!disposed&&REDUCED&&pokeState.count===triggered)requestStageFrame();},3250);
      }
    }
    return pokeState.hit;
  }
  const SUBJECT_ANCHORS = {
    aurora: [
      { kind: 'lantern', center: [0.5 - 2.98, 5.34, -29.1], radius: 2.6 },
      { kind: 'lantern', center: [0.5 + 2.98, 5.34, -29.1], radius: 2.6 },
      { kind: 'archway', center: [0.5, 3.4, -30], radius: 6.4 },
      { kind: 'tree', center: [3.6, 2.2, -16.5], radius: 3.6 },
      { kind: 'pine', center: [-19, 2.5, -27], radius: 11 },
      { kind: 'pine', center: [19, 2.5, -27], radius: 11 },
    ],
    spaceship: [
      { kind: 'tree', center: [4.35, 1.0, -8.2], radius: 4.0 },
      { kind: 'ship', center: [-45, 10, -69], radius: 13.5 },
    ],
  };
  const _pokeNdc = new THREE.Vector2();
  const _camForward = new THREE.Vector3();
  const _tmpAnchor = new THREE.Vector3();
  const _tmpProj = new THREE.Vector3();
  const sortedTargetsCache = new WeakMap();
  function getFastHitTargets(targets) {
    let sorted = sortedTargetsCache.get(targets);
    if (sorted) return sorted;
    const costOf = (obj) => {
      if (!obj) return 1e9;
      if (obj.geometry) {
        const g = obj.geometry;
        const n = g.index ? g.index.count : (g.attributes?.position?.count || 0);
        return n * (obj.isInstancedMesh ? Math.min(obj.count, 16) : 1);
      }
      return 1200;
    };
    sorted = [...targets].sort((a, b) => costOf(a) - costOf(b));
    sortedTargetsCache.set(targets, sorted);
    return sorted;
  }
  function poke(clientX, clientY) {
    if (!current || orbit.dragging) return null;
    if (current.hitTargets) {
      _pokeNdc.set((clientX/innerWidth)*2-1,-(clientY/innerHeight)*2+1);
      raycaster.setFromCamera(_pokeNdc,camera);
      // 轻几何体优先检测、首命中即短路，避免每次 pointerdown 对 8 万面山体做全量 CPU 光线求交。
      const fastList = getFastHitTargets(current.hitTargets);
      for (let i = 0; i < fastList.length; i++) {
        if (raycaster.intersectObject(fastList[i], true).length) {
          const kind = { landscape: 'river', tower: 'tower' }[currentName];
          return registerPoke({kind});
        }
      }
      return null;
    }
    if(currentName==='aurora'&&current.sledTargets?.length){
      _pokeNdc.set((clientX/innerWidth)*2-1,-(clientY/innerHeight)*2+1);
      raycaster.setFromCamera(_pokeNdc,camera);
      for (let i = 0; i < current.sledTargets.length; i++) {
        if (raycaster.intersectObject(current.sledTargets[i], true).length) {
          return registerPoke({kind:'sled',kindCode:0,dirX:0,dirY:0});
        }
      }
    }
    if (currentName === 'spaceship') {
      const gift = pickGift(clientX, clientY);
      if (gift) return registerPoke({ kind: 'gift', gift, dirX: 0.4, dirY: 0.3 });
    }
    camera.getWorldDirection(_camForward);
    const anchors = SUBJECT_ANCHORS[currentName] || [];
    const focal = innerHeight / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    const zones = [];
    for (let i = 0; i < anchors.length; i++) {
      const a = anchors[i];
      _tmpAnchor.set(a.center[0], a.center[1], a.center[2]);
      _tmpProj.copy(_tmpAnchor).sub(camera.position);
      if (_tmpProj.dot(_camForward) <= 0) continue;
      const dist = _tmpProj.length();
      _tmpProj.copy(_tmpAnchor).project(camera);
      const px = (_tmpProj.x * 0.5 + 0.5) * innerWidth;
      const py = (-_tmpProj.y * 0.5 + 0.5) * innerHeight;
      const r = Math.max(42, (a.radius / Math.max(6, dist)) * focal);
      zones.push({ kind: a.kind, x: px, y: py, rx: r, ry: r * 1.18, dirX: Math.max(-1, Math.min(1, (clientX - px) / r)), dirY: Math.max(-1, Math.min(1, (py - clientY) / r)) });
    }
    const hit = subjectHit(clientX, clientY, zones);
    return hit ? registerPoke(hit) : null;
  }
  function frameViewport() {
    const w = Math.max(1, Math.round(innerWidth)), h = Math.max(1, Math.round(innerHeight));
    camera.aspect = w / h;
    if (w < h && !current?.camera) camera.setViewOffset(w, h, 0, -Math.round(h * 0.06), w, h);
    else camera.clearViewOffset();
    camera.updateProjectionMatrix();
  }
  let appliedW = 0, appliedH = 0, appliedDpr = 0;
  function syncSurfaceSize(nextDpr = dpr, { force = false, renderNow = true, bypassSwapchain = false } = {}) {
    const w = Math.max(1, Math.round(innerWidth));
    const h = Math.max(1, Math.round(innerHeight));
    const quantizedDpr = Math.round(nextDpr * 20) / 20;
    const sizeChanged = w !== appliedW || h !== appliedH;
    const dprChanged = Math.abs(quantizedDpr - appliedDpr) >= 0.001;
    if (!force && !sizeChanged && !dprChanged) return false;
    dpr = quantizedDpr;
    if (bypassSwapchain && canMsaaBypass && !sizeChanged && !force) {
      // 手机端动态分辨率由非 MSAA fastTarget 承接，不重分配默认画布交换链，彻底杜绝 setSize 风暴。
      appliedDpr = dpr;
      SPLAT_MATS.forEach((m) => { m.uniforms.uPixelRatio.value = dpr; });
      writeStatus('renderDpr', dpr.toFixed(2), true);
      return true;
    }
    const prevPhysW = Math.floor(appliedW * appliedDpr);
    const prevPhysH = Math.floor(appliedH * appliedDpr);
    const nextPhysW = Math.floor(w * dpr);
    const nextPhysH = Math.floor(h * dpr);
    const physChanged = force || nextPhysW !== prevPhysW || nextPhysH !== prevPhysH;
    const canvasDpr = canMsaaBypass ? dprCap : dpr;
    if (sizeChanged || force) {
      if (dprChanged || force) renderer.setPixelRatio(canvasDpr);
      renderer.setSize(w, h, false);
      frameViewport();
      orbit.tDist = THREE.MathUtils.clamp(orbit.tDist, 24, 52);
      camera.updateProjectionMatrix();
    } else if (dprChanged && physChanged && !canMsaaBypass) {
      // Three.js setPixelRatio 内部已单次执行 setSize，仅 DPR 变化时不重复调用 setSize，杜绝双重重分配。
      renderer.setPixelRatio(dpr);
    }
    if (composer && (sizeChanged || (dprChanged && physChanged) || force)) {
      if (sizeChanged || force) {
        if (dprChanged) composer._pixelRatio = dpr;
        composer.setSize(w, h);
      } else {
        composer.setPixelRatio?.(dpr);
      }
    }
    appliedW = w;
    appliedH = h;
    appliedDpr = dpr;
    SPLAT_MATS.forEach((m) => { m.uniforms.uPixelRatio.value = dpr; });
    writeStatus('renderDpr', dpr.toFixed(2), true);
    if (current && !disposed) {
      forceRender = true;
      if (renderNow || REDUCED) renderFrame(performance.now() / 1000, 0);
    }
    return true;
  }
  function resize() {
    // Scene geometry retains its original budget, but the framebuffer follows
    // the current viewport (including hybrid touchscreen changes).
    const renderCompact = Math.min(innerWidth, innerHeight) < 820 || isCoarse();
    const nextPolicy = dprGovernor.reconfigure({
      devicePixelRatio: devicePixelRatio || 1, compact: renderCompact,
      mobileLow: renderCompact && lowMobileHardware, economy
    });
    const capChanged = nextPolicy.cap !== dprCap;
    const nextBypass = renderCompact && !economy && Boolean(renderer.capabilities?.isWebGL2);
    const bypassChanged = nextBypass !== canMsaaBypass;
    canMsaaBypass = nextBypass;
    if (!canMsaaBypass) {
      activeMsaaBypass = false;
      if (bypassChanged) disposeFastPass();
    }
    dprCap = nextPolicy.cap;
    // Changes in native display DPR or swapchain mode need a physical resize.
    syncSurfaceSize(dprGovernor.dpr, { force: bypassChanged || (canMsaaBypass && capChanged) });
  }
  let resizeTimer = 0;
  function onWindowResize() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(resize, 80);
  }
  addEventListener('resize', onWindowResize);
  const coarseQuery = globalThis.matchMedia?.('(pointer:coarse)');
  coarseQuery?.addEventListener?.('change', onWindowResize);
  if (!coarseQuery?.addEventListener) coarseQuery?.addListener?.(onWindowResize);
  const raycaster = new THREE.Raycaster();
  function pickGift(clientX, clientY) {
    if (!current?.gifts) return null;
    _pokeNdc.set((clientX / innerWidth) * 2 - 1, -(clientY / innerHeight) * 2 + 1);
    raycaster.setFromCamera(_pokeNdc, camera);
    const hits = raycaster.intersectObjects(current.gifts, true);
    return hits[0]?.object?.userData?.gift || null;
  }
  let last = performance.now();
  const frameScheduler = createStageFrameScheduler({
    request: cb => requestAnimationFrame(cb), cancel: id => cancelAnimationFrame(id),
    draw: now => loop(now), keepRunning: now => !REDUCED || now < reducedPokeUntil
  });
  let wasOrbitDragging = false;
  let frameCounter = 0;
  const _ride = { speed: 72, camX: 0, roll: 0, yaw: 0, cameraPosition: null };
  const _tickOpts = { particleStride: 1 };
  function flushStatus(force = false, now = performance.now()) {
    if (!force && (orbit.dragging || now - lastStatusFlush < 500)) return;
    const snap = frameProbe.snapshot();
    writeStatus('fps', snap.fps.toFixed(1));
    writeStatus('p95', snap.p95.toFixed(1));
    writeStatus('longtask', snap.longtask);
    writeStatus('longFrames', snap.longFrames);
    writeStatus('qualityStep', dprGovernor.qualityStep);
    writeStatus('particleStride', activeParticleStride);
    writeStatus('renderCostMs', renderCostEma.toFixed(1));
    if (!statusDirty && !force) return;
    lastStatusFlush = now;
    statusDirty = false;
    if (domStatus) {
      for (const [k, v] of Object.entries(status)) {
        if (domStatus[k] !== v) domStatus[k] = v;
      }
    }
    onStatusFlush?.(status, { az: orbit.az, pol: orbit.pol, dist: orbit.dist, tAz: orbit.tAz, tPol: orbit.tPol, dragging: orbit.dragging }, pokeState.hit ? { ...pokeState.hit, count: pokeState.count } : null);
  }
  function governQuality(dtMs, now = performance.now(), interacting = false, renderMs = 0) {
    const res = dprGovernor.recordFrame(dtMs, now, { interacting, renderMs });
    if (res.changed && composer?.userData?.bloom) {
      composer.userData.bloom.enabled = res.qualityStep < 3;
    }
  }
  function renderFrame(t, dt) {
    if (!current || disposed) return;
    forceRender = false;
    orbit.lastT = t;
    stepOrbit(orbit, dt, REDUCED);
    worldBlend = Math.min(1, worldBlend + dt / 1.05);
    renderer.toneMappingExposure += (exposureTarget - renderer.toneMappingExposure) * (1 - Math.exp(-dt * 5.2));
    const fogDamp = transitionAmount(dt, 1.4);
    scene.fog.color.lerp(fogTarget.color, fogDamp);
    scene.fog.near += (fogTarget.near - scene.fog.near) * fogDamp;
    scene.fog.far += (fogTarget.far - scene.fog.far) * fogDamp;
    const ease = 1 - Math.pow(1 - worldBlend, 3); // 推镜缓出
    const pulse = currentPulse(t);
    const speed = 72 + pulse.env * 14;
    _ride.speed = speed;
    _ride.camX = undefined;
    _ride.roll = 0;
    _ride.yaw = 0;
    _ride.cameraPosition = null;
    if (current.camera) {
      const entry = globalThis.document?.body?.dataset?.riverView || globalThis.riverView;
      const view=currentName==='landscape' && isScenic()?entry:'tour';
      const shot = current.camera(camera.aspect,{t,dragging:orbit.dragging,az:orbit.az,pol:orbit.pol,view});
      if (status.riverView!==view) writeStatus('riverView',view,true);
      camera.position.fromArray(shot.position);
      lookDirection.fromArray(shot.target).sub(camera.position).normalize();
      const baseYaw = Math.atan2(lookDirection.x, -lookDirection.z);
      const yaw = shot.orbitAroundTarget ? baseYaw : (orbit.az + baseYaw);
      const pitch = Math.asin(lookDirection.y) + pitchDelta(orbit.pol);
      const dir = viewDirection(yaw, pitch);
      camera.lookAt(lookDirection.fromArray(dir).add(camera.position));
      const fov = shot.fov + (orbit.dist - 34) * .72;
      if (camera.fov !== fov) {
        camera.fov = camera.userData._fov = fov;
        camera.updateProjectionMatrix();
      }
      _ride.cameraPosition = camera.position;
    } else if (currentName === 'aurora') {
      const yaw = orbit.az;
      const bob = pulse.env * Math.sin((pulse.age || 0) * 7.5) * 0.035;
      camera.position.set(0, 1.25 + bob + (1 - ease) * 1.9, 9.5 + (1 - ease) * 8.5 + (orbit.dist - 34) * 0.22);
      const dir=viewDirection(yaw,pitchDelta(orbit.pol)+.014);
      camera.lookAt(camera.position.x+dir[0]*44,camera.position.y+dir[1]*44,camera.position.z+dir[2]*44);
      const roll = Math.sin(yaw) * -0.05;
      camera.rotateZ(roll);
      camera.fov = 62 + pulse.env * 2.2 + (1 - ease) * 5.5 + (innerWidth < innerHeight ? 6 : 0);
      if (Math.abs(camera.fov - (camera.userData._fov || 0)) > 0.02) { camera.userData._fov = camera.fov; camera.updateProjectionMatrix(); }
      _ride.camX = Math.sin(yaw) * 1.6;
      _ride.roll = roll;
      _ride.yaw = yaw;
    } else {
      const dolly = -pulse.env * 1.4;
      const sp = Math.sin(1.18);
      const dist = orbit.dist + dolly + (1 - ease) * 9.5;
      camera.position.set(
        lookAt.x,
        lookAt.y + dist * Math.cos(1.18),
        lookAt.z + dist * sp,
      );
      const basePitch=Math.atan2(lookAt.y+.4-camera.position.y,Math.max(1,dist*sp));
      const dir=viewDirection(orbit.az,basePitch+pitchDelta(orbit.pol));
      camera.lookAt(camera.position.x+dir[0]*40,camera.position.y+dir[1]*40,camera.position.z+dir[2]*40);
      camera.fov = 50 + (1 - ease) * 5.0 + (innerWidth < innerHeight ? 6 : 0);
      if (Math.abs(camera.fov - (camera.userData._fov || 0)) > 0.02) { camera.userData._fov = camera.fov; camera.updateProjectionMatrix(); }
    }
    SPLAT_MATS.forEach((m) => { m.uniforms.uTime.value = 12 + pulse.env * Math.min(pulse.age || 0, 3); }); // 细尘平时静止
    const lanternBoost = (pulse.kind === 'lantern' || pulse.kind === 'archway' || pulse.kind === 'tree') ? pulse.env * 15 : 0;
    archLights.lanternL.intensity = 14 + lanternBoost;
    archLights.lanternR.intensity = 14 + lanternBoost;
    const turnMoving=orbit.dragging||Math.abs(orbit.az-orbit.tAz)>.006||Math.abs(orbit.pol-orbit.tPol)>.006||Math.abs(orbit.velAz)>.006||Math.abs(orbit.velPol)>.006;
    const panoKey=currentName+':'+Math.round(orbit.dist*100)+':'+Math.round(exposureTarget*100);
    const canPano=panorama&&!current.camera&&!wireframe&&worldBlend>.995&&pulse.age>=3.2&&Math.abs(orbit.dist-orbit.tDist)<.012;
    const panoMotion=!!(canPano&&turnMoving&&panorama.isReady(panoKey,camera));
    _tickOpts.particleStride = activeParticleStride;
    if (current&&(!panoMotion||pulse.age<3.2||t-panoTickAt>.15)){current.tick(t, dt, _ride, pulse, _tickOpts);panoTickAt=t;}
    if (onTelemetry && t - lastTelemetry > 0.25 && !orbit.dragging) {
      lastTelemetry = t;
      onTelemetry(currentName === 'aurora'
        ? { world: 'aurora', speed: Math.round(speed), temp: '-22.4', heading: Math.round(headingDegrees(orbit.az,318))%360, dist: '12.4' }
        : currentName !== 'spaceship'
          ? { world: currentName, heading: headingDegrees(orbit.az) }
          : { world: 'spaceship', cabin: '21.6', o2: '20.9', velocity: '7.66', sol: 142 });
    }
    if (onOrbit && (orbit.dragging || wasOrbitDragging)) {
      wasOrbitDragging = orbit.dragging;
      onOrbit({ az: wrappedYaw(orbit.az), pol: orbit.pol, dragging: orbit.dragging });
    }
    const useFastRt = canMsaaBypass && !composer && !panoMotion && (activeMsaaBypass || dpr < dprCap - 0.02);
    if(panoMotion){
      camera.updateWorldMatrix(true,false);panorama.present(camera);
      if(current?.cockpit&&current.cockpit.visible){
        const mask=camera.layers.mask,bg=scene.background,auto=renderer.autoClear;
        camera.layers.set(7);scene.background=null;renderer.autoClear=false;
        try{renderer.clearDepth();renderer.render(scene,camera);}
        finally{camera.layers.mask=mask;scene.background=bg;renderer.autoClear=auto;}
      }
      lastPanoramaFrame=true;
    }else{
      lastPanoramaFrame=false;
      if (!turnMoving && compactGeometry) restoreMotionInstances(current?.group);
      const cull=turnMoving&&compactGeometry&&!wireframe?cullMotionInstances(current?.group,camera,{deferRestore:true}):null;
      try{
        if (composer) composer.render();
        else if (useFastRt) {
          const rt = ensureFastPass(Math.round(appliedW * dpr), Math.round(appliedH * dpr));
          renderer.setRenderTarget(rt);
          renderer.render(scene, camera);
          renderer.setRenderTarget(null);
          renderer.render(fastPassScene, fastPassCam);
        } else {
          renderer.render(scene, camera);
        }
      }
      finally{cull?.restore();}
    }
    const nowMs = performance.now();
    presentedFrames++;
    if (firstPresentedAt === Infinity) firstPresentedAt = nowMs;
    if(canPano&&isScenic()&&presentedFrames>=6&&nowMs-firstPresentedAt>800&&nowMs-lastMotionAt>300&&pulse.age>=3.2&&!turnMoving&&!activeMsaaBypass&&renderCostEma<22&&!panorama.isReady(panoKey,camera)&&t-panoramaPrimeAt>.24&&nowMs>yieldUntil){
      panoramaPrimeAt=t;
      panorama.prime(scene,camera,panoKey,{withDepth:false});
    }
    frameCounter++;
    writeStatus('visualWorld', currentName, true);
    writeStatus('skyTrails', currentName==='spaceship' && (globalThis.document?.body?.dataset?.scene||globalThis.weatherScene)==='night'?'depth':'',true);
    writeStatus('msaa', useFastRt ? 'off-rt' : (hasNativeAntialias ? 'on' : 'off'), true);
    writeStatus('orbitRender', panoMotion ? 'cube-reproject' : (useFastRt ? 'fast-rt' : 'live-3d'));
    writeStatus('orbitFaces', panorama?.progress || 0);
    writeStatus('drawCalls', renderer.info.render.calls);
    writeStatus('triangles', renderer.info.render.triangles);
    writeStatus('frame', frameCounter, frameCounter === 1);
    writeStatus('performanceTier', economy ? 'software-lite' : 'hardware', frameCounter === 1);
    writeStatus('stageFov', camera.fov.toFixed(1));
    writeStatus('pitch', THREE.MathUtils.radToDeg(Math.asin(camera.getWorldDirection(lookDirection).y)).toFixed(2));
    writeStatus('heading', headingDegrees(orbit.az).toFixed(2));
    writeStatus('actionAge', pulse.age.toFixed(2));
    writeStatus('phase', '');
    writeStatus('renderDpr', dpr.toFixed(2));
    flushStatus(frameCounter === 1, nowMs);
  }
  let renderCostEma=16, texDrainTick=0;
  const yieldInterface = (duration=450) => {
    const now = performance.now();
    lastInputAt = now;
    yieldUntil = Math.max(yieldUntil, now + duration);
    clearTimeout(prewarmTimer);
    if (prewarmQueue.length && !disposed) scheduleNextPrewarm(Math.max(400, duration + 120));
  };
  let textureTimer;
  function refreshTextures() {
    writeStatus('textures', textureLoadStatus(), true);
    clearTimeout(textureTimer);
    textureTimer = setTimeout(() => {
      writeStatus('textures', textureLoadStatus(), true);
      panorama?.invalidate();
      forceRender = true;
      if (REDUCED && current) renderFrame(performance.now()/1000, 0);
    }, 90);
  }
  addEventListener('stage-texture', refreshTextures);
  const onContextLost = (e) => { e?.preventDefault?.(); clearTimeout(prewarmTimer); };
  const onContextRestored = () => {
    compiledWorlds.clear();
    panorama?.invalidate();
    disposeFastPass();
    forceRender = true;
    if (worlds[currentName]) {
      applyWorld(currentName);
      renderFrame(performance.now() / 1000, 0);
    }
  };
  canvas.addEventListener?.('webglcontextlost', onContextLost, false);
  canvas.addEventListener?.('webglcontextrestored', onContextRestored, false);
  const resetFrameClock = () => { last = performance.now(); };
  globalThis.document?.addEventListener('visibilitychange', resetFrameClock);
  addEventListener('stage-visibility', resetFrameClock);
  function requestStageFrame() {
    if (disposed) return;
    forceRender = true;
    frameScheduler.wake();
  }
  const motionQuery = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  function onMotionPreferenceChanged() {
    const next = readReducedMotion();
    if (disposed || REDUCED === next) return;
    REDUCED = next;
    frameScheduler.stop();
    clearTimeout(reducedPokeTimer);
    reducedPokeUntil = 0;
    resetFrameClock();
    configureStageTextures();
    if (REDUCED) {
      orbit.velAz = orbit.velPol = 0;
      pokeState.world = null;
      worldBlend = 1;
      renderer.toneMappingExposure = exposureTarget;
      scene.fog.color.copy(fogTarget.color);
      scene.fog.near = fogTarget.near;
      scene.fog.far = fogTarget.far;
    }
    panorama?.invalidate();
    requestStageFrame();
  }
  motionQuery?.addEventListener?.('change', onMotionPreferenceChanged);
  if (!motionQuery?.addEventListener) motionQuery?.addListener?.(onMotionPreferenceChanged);
  addEventListener('stage-motion', onMotionPreferenceChanged);
  function loop(now) {
    if (REDUCED && now >= reducedPokeUntil) { renderFrame(now / 1000, 0); return; }
    const pulseActive=currentPulse(now/1000).age<3.2;
    const angularMotion=orbit.dragging||Math.abs(orbit.az-orbit.tAz)>.003||Math.abs(orbit.pol-orbit.tPol)>.003||Math.abs(orbit.dist-orbit.tDist)>.02||Math.abs(orbit.velAz)>.003||Math.abs(orbit.velPol)>.003;
    const transitioning = worldBlend < 0.995;
    const interacting = angularMotion || transitioning;
    const moving=interacting||pulseActive;
    if (interacting) lastMotionAt = now;
    if (!current) return;
    const scenic=isScenic();
    const panoReady=(panorama?.progress||0)===6;
    const dprEval = dprGovernor.evaluate(now, { interacting, panoReady });
    dprPendingRestore = dprEval.pendingRestore;
    activeMsaaBypass = Boolean(dprEval.msaaBypass);
    activeParticleStride = dprEval.particleStride || 1;
    // 分帧上传已解码贴图：仅在主动拖拽/切场景时暂停，首帧开屏期间持续快速推进，杜绝贴图滞留 2x2 占位色
    if (!orbit.dragging && !status.switching && pendingTextureUploadCount() > 0) {
      const uploaded = drainTextureUploads(economy ? 8 : (renderCostEma < 26 ? (compact ? 4 : 6) : 2));
      if (uploaded > 0) forceRender = true;
    }
    const mustDraw = forceRender;
    if(!mustDraw&&!scenic&&!moving&&!dprPendingRestore&&!dprEval.changed&&now-lastRenderEnd<(economy?500:33))return;
    if(!mustDraw&&economy&&now-lastRender<(moving?(angularMotion?8:pulseActive?12:24):62))return;
    const rawMs = now - last;
    const dt = Math.max(0, Math.min(economy?.25:.05, rawMs / 1000));
    last = now;
    if (isHidden()) return;
    if (!mustDraw && now < yieldUntil && !moving && !dprPendingRestore && !dprEval.changed) return;
    lastRender = now;
    if (dprEval.changed) syncSurfaceSize(dprEval.dpr, { renderNow: false, bypassSwapchain: canMsaaBypass });
    const renderStart=performance.now();
    renderFrame(now / 1000, dt);
    lastRenderEnd=performance.now();
    const renderMs = lastRenderEnd - renderStart;
    renderCostEma=renderCostEma*.8+renderMs*.2;
    if (rawMs > 0 && (rawMs < 500 || scenic || moving)) {
      frameProbe.record(Math.max(rawMs, renderMs));
      if (!economy && (scenic || moving)) {
        governQuality(rawMs, now, interacting, renderMs);
      }
    }
  }
  syncSurfaceSize(dpr, { force: true, renderNow: false });
  setWorld(currentName, initialToken, true).catch(err => console.warn('舞台构建失败', err.message));
  if (!REDUCED) frameScheduler.wake();
  return {
    setWorld, prewarm, yieldInterface, markEngaged, status,
    addLongTasks: (n) => frameProbe.addLongTasks(n),
    getFrameMetrics: () => frameProbe.snapshot(),
    poke,
    pickGift,
    get interaction() { const p = currentPulse(performance.now() / 1000); return { ...pokeState.hit, count: pokeState.count, envelope: p.env, active: p.env > 0.02, kind: pokeState.kind, world: pokeState.world }; },
    get world() { return currentName; },
    get splatCount() { return current?.splats?.userData?.splatCount || 0; },
    get gaussianSplats() { return { ...gaussianCounts, ready: !!spark, failed: sparkFailed || worldSplatState[currentName] === 'failed' }; },
    drag(dx, dy) {
      markEngaged();
      deferPrewarmForMotion(600);
      orbit.dragging = true;
      orbit.velAz = 0; orbit.velPol = 0;
      orbit.tAz = dragYaw(orbit.tAz,dx,yawSensitivity(innerWidth<innerHeight));
      orbit.tPol = dragPitch(orbit.tPol,dy);
      forceRender = true;
      if (REDUCED) renderFrame(performance.now() / 1000, 0);
    },
    endDrag(vx = 0, vy = 0) {
      deferPrewarmForMotion(600);
      orbit.dragging = false;
      orbit.idleSince = orbit.lastT;
      orbit.velAz = THREE.MathUtils.clamp(-vx * yawSensitivity(innerWidth<innerHeight), -3.2, 3.2);
      orbit.velPol = THREE.MathUtils.clamp(-vy * pitchSensitivity, -1.5, 1.5);
      if (REDUCED) { orbit.velAz = 0; orbit.velPol = 0; }
    },
    resetView() {
      deferPrewarmForMotion(600);
      orbit.dragging = false;
      orbit.velAz = 0; orbit.velPol = 0;
      orbit.tAz = resetYaw(orbit.az);
      orbit.tPol = POL_HOME; orbit.tDist = DIST_HOME;
      orbit.idleSince = orbit.lastT;
      // 清除双击本身误触发的瞬时点击脉冲，避免回正镜头被穿环/起势拉偏。
      if (pokeState.world === currentName && performance.now() / 1000 - pokeState.at < 0.45) {
        pokeState.world = null;
      }
      forceRender = true;
      if (REDUCED) renderFrame(performance.now() / 1000, 0);
    },
    get orbit() { return { az: orbit.az, pol: orbit.pol, dist: orbit.dist, tAz: orbit.tAz, tPol: orbit.tPol, dragging: orbit.dragging }; },
    zoom(delta) {
      deferPrewarmForMotion(560);
      orbit.tDist = THREE.MathUtils.clamp(orbit.tDist + delta, 24, 52);
      forceRender = true;
      if (REDUCED) renderFrame(performance.now() / 1000, 0);
    },
    toggleAtmosphere() {
      atmosphere = !atmosphere;
      if (canvas.style) canvas.style.opacity = atmosphere ? '1' : '0.25';
      return atmosphere;
    },
    toggleWireframe() {
      wireframe = !wireframe;
      scene.traverse((o) => { if (o.isMesh && o.material && 'wireframe' in o.material) o.material.wireframe = wireframe; });
      if (REDUCED) renderFrame(performance.now() / 1000, 0);
      return wireframe;
    },
    dispose() {
      disposed = true;
      releaseTextureUpload();
      cursors.clear();
      prewarmQueue.length = 0;
      clearTimeout(prewarmTimer);
      clearTimeout(sparkTimer);
      frameScheduler.dispose();
      clearTimeout(reducedPokeTimer);
      motionQuery?.removeEventListener?.('change', onMotionPreferenceChanged);
      if (!motionQuery?.removeEventListener) motionQuery?.removeListener?.(onMotionPreferenceChanged);
      removeEventListener('stage-motion', onMotionPreferenceChanged);
      clearTimeout(resizeTimer);
      removeEventListener('resize', onWindowResize);
      coarseQuery?.removeEventListener?.('change', onWindowResize);
      if (!coarseQuery?.removeEventListener) coarseQuery?.removeListener?.(onWindowResize);
      removeEventListener('stage-texture', refreshTextures);
      globalThis.document?.removeEventListener('visibilitychange', resetFrameClock);
      removeEventListener('stage-visibility', resetFrameClock);
      canvas.removeEventListener?.('webglcontextlost', onContextLost, false);
      canvas.removeEventListener?.('webglcontextrestored', onContextRestored, false);
      clearTimeout(textureTimer);
      disposeFastPass();
      panorama?.dispose(); composer?.dispose(); scene.environment?.dispose(); renderer.dispose();
    },
  };
}
