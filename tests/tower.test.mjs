import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from '../src/vendor/three.module.js';
import { buildTower } from '../src/tower.js';
import envelope from '../src/assets/tower/envelope.js';

function cameraFor(scene, width, height) {
  const aspect = width/height;
  const spec = scene.camera(aspect);
  const camera = new THREE.PerspectiveCamera(spec.fov,aspect,.1,260);
  camera.position.fromArray(spec.position);
  camera.lookAt(...spec.target);
  camera.updateMatrixWorld();
  return camera;
}

test('大厦的幕墙接入 Blender 曲面、切线法线及遮蔽粗糙度金属度贴图', () => {
  const {group} = buildTower({economy:true});
  const shell = group.getObjectByName('弧面幕墙');
  const {position,uv} = shell.geometry.attributes;
  assert.equal(position.count,uv.count);
  assert.equal(position.count,envelope.position.length/3);
  assert.ok(position.count > 400);
  assert.ok(envelope.index.every(i=>i>=0 && i<position.count));
  assert.ok(shell.material.uniforms.orm.value.isTexture);
  assert.ok(shell.material.uniforms.wallNormal.value.isTexture);
  for (const name of ['normal','orm']) {
    const data = readFileSync(new URL('../src/assets/tower/mullion-'+name+'.png',import.meta.url));
    assert.equal(data.toString('ascii',1,4),'PNG');
    assert.equal(data.readUInt32BE(16),256);
    assert.equal(data.readUInt32BE(20),256);
  }
});

test('高低两档城区实例合批，横屏竖屏均可点中幕墙和停机坪上的穿梭机', () => {
  let previous = 0;
  for (const economy of [true,false]) {
    const scene = buildTower({economy});
    const city = scene.group.getObjectByName('城区');
    assert.ok(city.isInstancedMesh && city.count > previous);
    previous = city.count;
    scene.group.updateMatrixWorld();
    for (const [w,h] of [[390,844],[1440,900]]) {
      const camera = cameraFor(scene,w,h);
      const ray = new THREE.Raycaster();
      const craft = scene.group.getObjectByName('垂直起降穿梭机');
      ray.setFromCamera(new THREE.Vector2(),camera);
      assert.ok(ray.intersectObjects(scene.hitTargets,true).some(h=>h.object.name==='弧面幕墙'));
      ray.setFromCamera(craft.position.clone().project(camera),camera);
      const hits = ray.intersectObjects(scene.hitTargets,true);
      assert.ok(hits.length && hits[0].object.parent === craft);
    }
  }
});

test('触碰后穿梭机升空、倾侧、归位，飞行轨迹留在手机画面内', () => {
  const scene = buildTower({economy:true});
  const lead = scene.group.getObjectByName('垂直起降穿梭机');
  const idle = lead.position.clone();
  const camera = cameraFor(scene,390,844);
  for (let i=0;i<=32;i++) {
    scene.tick(0,.1,{}, {kind:'tower',age:i/10});
    const projected = lead.position.clone().project(camera);
    assert.ok(Math.abs(projected.x)<.89 && Math.abs(projected.y)<.89);
    if (i===16) {
      assert.ok(lead.position.y > idle.y + 5);
      assert.ok(Math.abs(lead.rotation.z)>.4);
    }
  }
  assert.ok(lead.position.distanceTo(idle)<1e-5);
  scene.tick(0,.016,{}, {kind:'river',age:1.6});
  assert.ok(lead.position.distanceTo(idle)<1e-5);
});

test('触碰扫描重构环扩散显形、结束后隐藏，运镜随时间漂移', () => {
  const scene = buildTower({economy:true});
  const ring = scene.group.getObjectByName('扫描重构环');
  assert.ok(ring);
  scene.tick(0,.016,{},{kind:'tower',age:1.6});
  assert.ok(ring.material.opacity > .5);
  assert.ok(ring.scale.x > 8);
  scene.tick(0,.016,{},{kind:null,age:9});
  assert.equal(ring.material.opacity, 0);
  const a = scene.camera(1.6,{t:0,dragging:false}).position;
  const b = scene.camera(1.6,{t:5,dragging:false}).position;
  assert.ok(Math.abs(a[0]-b[0]) + Math.abs(a[2]-b[2]) > .1);
});

test('金青传送环群接入 Blender 烘焙 WebP/GLB 资产，触碰生成扩张交叠并驱动穿环推进运镜', () => {
  const scene = buildTower({economy:true});
  const swarm = scene.group.getObjectByName('金青传送环群');
  const rings = scene.group.getObjectByName('金青传送环实例群');
  const arc = scene.group.getObjectByName('地球弧线大气光环');
  assert.ok(swarm && rings && rings.isInstancedMesh && rings.count === 16);
  assert.ok(arc);
  assert.ok(rings.material.uniforms.uPlasma.value.isTexture);
  assert.ok(rings.material.uniforms.uNormal.value.isTexture);
  assert.ok(rings.material.uniforms.uOrm.value.isTexture);
  for (const name of ['tower-trim-normal.webp','tower-trim-orm.webp','portal-ring-normal.webp','portal-ring-orm.webp','portal-plasma.webp']) {
    const buf = readFileSync(new URL('../src/assets/tower/' + name, import.meta.url));
    assert.equal(buf.subarray(0,4).toString('ascii'), 'RIFF', name);
    assert.equal(buf.subarray(8,12).toString('ascii'), 'WEBP', name);
  }
  const glb = readFileSync(new URL('../src/assets/tower/portal-ring.glb', import.meta.url));
  assert.equal(glb.subarray(0,4).toString('ascii'), 'glTF');

  // 平时静默隐藏，触碰后扩张显形并触发镜头推进，结束后复位
  scene.tick(0, .016, {}, {kind:null, age:9});
  const idleCam = scene.camera(1.6, {t:1, dragging:false}).position;
  const stateAttr = rings.geometry.getAttribute('aState');
  assert.equal(stateAttr.getX(0), 0);

  scene.tick(1, .016, {}, {kind:'tower', age:1.45});
  assert.ok(stateAttr.getX(10) > .5);
  const surgeCam = scene.camera(1.6, {t:1, dragging:false}).position;
  assert.ok(surgeCam[2] < idleCam[2] - 2);

  scene.tick(2, .016, {}, {kind:'tower', age:2.45});
  assert.ok(arc.material.uniforms.uIntensity.value > .3);
  const pullCam = scene.camera(1.6, {t:1, dragging:false}).position;
  assert.ok(pullCam[2] > idleCam[2] + 2);

  scene.tick(3, .016, {}, {kind:'tower', age:3.5});
  assert.equal(stateAttr.getX(10), 0);
});

test('飞行器编队 InstancedMesh 合批、尾迹单 LineSegments、灯光闪烁单 Points、全端45架，平时巡航触碰穿环加速', () => {
  const hi = buildTower({ economy: false });
  const lo = buildTower({ economy: true });
  const fleetHi = hi.group.getObjectByName('飞行器编队');
  const fleetLo = lo.group.getObjectByName('飞行器编队');
  const trailsHi = hi.group.getObjectByName('飞行器尾迹');
  const trailsLo = lo.group.getObjectByName('飞行器尾迹');
  const lightsHi = hi.group.getObjectByName('飞行器航行灯');
  const lightsLo = lo.group.getObjectByName('飞行器航行灯');

  assert.ok(fleetHi.isInstancedMesh && fleetLo.isInstancedMesh);
  assert.equal(fleetHi.count, 42);
  assert.equal(fleetLo.count, 42);
  assert.equal(lo.squadronCounts.cruise, hi.squadronCounts.cruise);
  assert.equal(lo.squadronCounts.formation, hi.squadronCounts.formation);
  assert.ok(trailsHi.isLineSegments && trailsLo.isLineSegments);
  assert.ok(lightsHi.isPoints && lightsLo.isPoints);
  assert.ok(trailsLo.geometry.attributes.position.count < trailsHi.geometry.attributes.position.count);

  const m = new THREE.Matrix4(), p0 = new THREE.Vector3(), p1 = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  // 平时巡航：巡航机显形并随时间移动，穿环编队静默隐藏
  hi.tick(0.5, .016, {}, { kind: null, age: 9 });
  fleetHi.getMatrixAt(0, m); m.decompose(p0, q, s);
  assert.ok(s.x > 0.2, '巡航机平时可见');
  fleetHi.getMatrixAt(hi.squadronCounts.cruise, m); m.decompose(p1, q, s);
  assert.ok(s.x < 0.01, '穿环编队平时隐藏');

  hi.tick(2.5, .016, {}, { kind: null, age: 9 });
  fleetHi.getMatrixAt(0, m); m.decompose(p1, q, s);
  assert.ok(p0.distanceTo(p1) > 1.0, '巡航机平时持续巡飞');

  // 触碰传送环时：穿环编队激活穿环、尾迹加速抬升
  hi.tick(3.0, .016, {}, { kind: 'tower', age: 1.1 });
  fleetHi.getMatrixAt(hi.squadronCounts.cruise, m); m.decompose(p0, q, s);
  assert.ok(s.x > 0.2, '触碰传送环后编队领机显形');
  const fade0 = trailsHi.geometry.attributes.aFade.array[hi.squadronCounts.cruise * hi.squadronCounts.trailSegs * 2];
  assert.ok(fade0 > 0.5, '穿环编队尾迹点亮');

  hi.tick(3.0, .016, {}, { kind: 'tower', age: 1.8 });
  fleetHi.getMatrixAt(hi.squadronCounts.cruise, m); m.decompose(p1, q, s);
  assert.ok(p0.distanceTo(p1) > 4.0, '编队穿环加速推进');
  assert.ok(lightsHi.material.uniforms.uBoost.value > 0.5, '触碰期间航行/尾焰灯光增强');

  // R4/R5 回归守卫：近景巡航机放大可读、机身明暗/座舱玻璃/航行灯分支防白团、城区屋顶设备与高密窗灯、30 帧不穿塔楼包络
  assert.match(fleetHi.material.fragmentShader, /underShadow/);
  assert.match(fleetHi.material.fragmentShader, /glassSpec/);
  const cityHi = hi.group.getObjectByName('城区');
  assert.match(cityHi.material.fragmentShader, /equip > \.5/);
  assert.match(cityHi.material.fragmentShader, /midIndigoHaze/);
  hi.tick(0.0, .016, {}, { kind: null, age: 9 });
  fleetHi.getMatrixAt(0, m); m.decompose(p0, q, s);
  assert.ok(s.x >= 1.0, '近景主角巡航机放大至可读比例');
  for (let f = 0; f < 20; f++) {
    hi.tick(f * 0.4, .016, {}, f >= 10 ? { kind: 'tower', age: (f - 10) * 0.25 } : { kind: null, age: 9 });
    for (let i = 0; i < fleetHi.count; i++) {
      fleetHi.getMatrixAt(i, m); m.decompose(p0, q, s);
      if (s.x < 0.05) continue;
      if (p0.y < 54) {
        const towerR = p0.y < 29 ? 11.4 : p0.y < 43 ? 9.6 : 6.4;
        assert.ok(Math.hypot(p0.x, p0.z) >= towerR - 0.05, '飞行器不穿主楼包络');
      }
    }
  }
});

test('复联大厦拖动起止保持漂移相位连续、无镜头跳变', () => {
  const scene = buildTower({ economy: true });
  const before = scene.camera(1.6, { t: 5, dragging: false, az: 0 }).position;
  const grab = scene.camera(1.6, { t: 5, dragging: true, az: 0 }).position;
  assert.ok(Math.hypot(before[0] - grab[0], before[1] - grab[1], before[2] - grab[2]) < 1e-9, '起拖不跳帧');
  const mid = scene.camera(1.6, { t: 5.5, dragging: true, az: 0.6 }).position;
  const release = scene.camera(1.6, { t: 5.5, dragging: false, az: 0.6 }).position;
  assert.ok(Math.hypot(mid[0] - release[0], mid[1] - release[1], mid[2] - release[2]) < 1e-9, '松手不跳帧');
});

test('远景云海山脊接入 Blender 烘焙贴图、单合批绘制且严格位于苍穹球内', () => {
  for (const name of ['mountain-albedo.webp', 'mountain-normal.webp', 'mountain-mask.webp']) {
    const buf = readFileSync(new URL('../src/assets/tower/' + name, import.meta.url));
    assert.equal(buf.subarray(0, 4).toString('ascii'), 'RIFF', name);
    assert.equal(buf.subarray(8, 12).toString('ascii'), 'WEBP', name);
    assert.ok(buf.length > 4000 && buf.length < 72000, `${name} size=${buf.length}`);
  }
  for (const economy of [false, true]) {
    const scene = buildTower({ economy });
    const ridges = scene.group.getObjectByName('远景山峦 · 云海山脊');
    assert.ok(ridges && ridges.isMesh && ridges.renderOrder === 5);
    assert.ok(ridges.material.uniforms.uAlbedo.value.isTexture);
    assert.ok(ridges.material.uniforms.uNormal.value.isTexture);
    assert.ok(ridges.material.uniforms.uMask.value.isTexture);
    const pos = ridges.geometry.attributes.position.array;
    let maxR = 0;
    for (let i = 0; i < pos.length; i += 3) {
      assert.ok(Number.isFinite(pos[i]) && Number.isFinite(pos[i + 1]) && Number.isFinite(pos[i + 2]));
      const r = Math.hypot(pos[i], pos[i + 2]);
      if (r > maxR) maxR = r;
    }
    assert.ok(maxR > 150 && maxR < 188, `maxR=${maxR}`);
    scene.tick(3.5, 0.016, {}, { kind: null, age: 9 });
    assert.equal(ridges.material.uniforms.uTime.value, 3.5);
  }
});

test('六种 Blender 地标楼群合批着色、采样反射条、避开净空走廊且高低两档六楼型齐全', async () => {
  const { default: skyline } = await import('../src/assets/tower/skyline.js');
  assert.equal(skyline.kind.length, 452);
  assert.equal(skyline.index.length / 3, 788);
  assert.deepEqual([...new Set(skyline.kind)].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5]);
  const envBuf = readFileSync(new URL('../src/assets/tower/skyline-env.webp', import.meta.url));
  assert.equal(envBuf.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(envBuf.subarray(8, 12).toString('ascii'), 'WEBP');

  const hi = buildTower({ economy: false });
  const lo = buildTower({ economy: true });
  const gHi = hi.group.getObjectByName('地标楼群');
  const gLo = lo.group.getObjectByName('地标楼群');
  assert.ok(gHi && gLo);
  assert.equal(gHi.userData.drawCalls, 6);
  assert.equal(gLo.userData.drawCalls, 6);
  assert.equal(gHi.userData.totalCount, 36);
  assert.equal(gLo.userData.totalCount, 18);
  assert.ok(gLo.userData.totalCount < gHi.userData.totalCount);

  const sharedMat = gHi.getObjectByName('地标楼型-0').material;
  assert.ok(sharedMat.uniforms.uSkylineEnv.value.isTexture);
  assert.ok(sharedMat.uniforms.uPortalEnergy);
  assert.match(sharedMat.fragmentShader, /fwidth/);
  assert.match(sharedMat.fragmentShader, /uSkylineEnv/);
  assert.match(sharedMat.fragmentShader, /midIndigoHaze/);
  assert.match(sharedMat.fragmentShader, /max\(c,\s*vec3\(/);

  // GLSL 保留字守卫（杜绝 patch / sample / filter 等导致 WebGL 编译黑块）
  const shaderSrc = (sharedMat.vertexShader + '\n' + sharedMat.fragmentShader)
    .replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/#.*$/gm, '');
  for (const kw of ['patch', 'sample', 'filter', 'active', 'common', 'partition', 'input', 'output', 'fixed', 'half']) {
    assert.ok(!new RegExp(`\\b${kw}\\b`).test(shaderSrc), `GLSL 保留字冲突: ${kw}`);
  }

  for (const [label, g, expectedPerKind] of [['full', gHi, 6], ['economy', gLo, 3]]) {
    for (let k = 0; k < 6; k++) {
      const m = g.getObjectByName(`地标楼型-${k}`);
      assert.ok(m && m.isInstancedMesh, `${label} kind ${k}`);
      assert.equal(m.count, expectedPerKind, `${label} kind ${k} count`);
      assert.equal(m.frustumCulled, false, `${label} kind ${k} frustumCulled`);
      assert.ok(m.geometry.attributes.position.array.every(Number.isFinite));
      assert.ok(m.geometry.attributes.normal.array.every(Number.isFinite));
      assert.ok(m.geometry.attributes.aKind && m.geometry.attributes.aComp && m.geometry.attributes.aSpec);
    }
    const placements = g.userData.placements;
    const nearHeights = placements.filter((b) => Math.hypot(b.x, b.z) < 55).map((b) => b.h);
    const farHeights = placements.filter((b) => Math.hypot(b.x, b.z) >= 55).map((b) => b.h);
    assert.ok(Math.min(...nearHeights) >= 14 && Math.max(...nearHeights) <= 34.5, `${label} near heights`);
    assert.ok(Math.max(...farHeights) > 34, `${label} far skyline taller`);

    for (let i = 0; i < placements.length; i++) {
      const b = placements[i];
      const pad = Math.hypot(b.w, b.d) * 0.5;
      assert.ok(Math.hypot(b.x, b.z) - pad >= 22, `${label} #${i} 避开中心半径22`);
      const inCorridor = (b.z + pad > 16 && b.z - pad < 61 && Math.abs(b.x - 12) - pad < 21);
      assert.ok(!inCorridor, `${label} #${i} 避开飞行走廊`);
      for (let j = i + 1; j < placements.length; j++) {
        const o = placements[j];
        const minD = (Math.max(b.w, b.d) + Math.max(o.w, o.d)) * 0.55 + 2.0;
        assert.ok(Math.hypot(b.x - o.x, b.z - o.z) >= minD, `${label} 地标不互叠 #${i}/${j}`);
      }
    }
  }

  // 主视角左右两侧呈现退台尖塔(0)与曲面金属塔(3)，不挡中央主塔；拖动 360° 可见全部六楼型
  const deskCam = cameraFor(hi, 1440, 900);
  const mobCam = cameraFor(lo, 390, 844);
  for (const [cam, g] of [[deskCam, gHi], [mobCam, gLo]]) {
    const flankKinds = new Set();
    for (const b of g.userData.placements) {
      const ndc = new THREE.Vector3(b.x, b.h, b.z).project(cam);
      if (ndc.z < 1 && Math.abs(ndc.x) > 0.25 && Math.abs(ndc.x) < 0.98 && ndc.y > -0.9 && ndc.y < 0.85) {
        flankKinds.add(b.kind);
      }
    }
    assert.ok(flankKinds.has(0) && flankKinds.has(3), '主视角两侧应见退台尖塔与曲面金属塔');
  }
  const dragSeen = new Set();
  for (const az of [Math.PI / 3, -Math.PI / 3, (2 * Math.PI) / 3, -(2 * Math.PI) / 3, Math.PI]) {
    const spec = hi.camera(1440 / 900, { t: 0, dragging: true, az });
    const cam = new THREE.PerspectiveCamera(spec.fov, 1440 / 900, 0.1, 260);
    cam.position.fromArray(spec.position);
    cam.lookAt(...spec.target);
    cam.updateMatrixWorld();
    for (const b of gHi.userData.placements) {
      const ndc = new THREE.Vector3(b.x, b.h, b.z).project(cam);
      if (ndc.z < 1 && Math.abs(ndc.x) < 0.94 && ndc.y > -0.95 && ndc.y < 0.95) dragSeen.add(b.kind);
    }
  }
  assert.deepEqual([...dragSeen].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5], '拖动环视可见全部六楼型');

  // R2 回归守卫：屋顶/冠部深蓝灰压暗（无淡青塑料大平面）、彩玻板楼渐变与连廊双塔光带强化、360°拖动前排底角无近景大屋顶抢画、手机左侧金字塔冠外移留呼吸间距
  assert.match(sharedMat.fragmentShader, /roofAtten/);
  assert.match(sharedMat.fragmentShader, /darkSlope/);
  assert.match(sharedMat.fragmentShader, /bridgeEmissive/);
  assert.match(sharedMat.fragmentShader, /colGld[\s\S]*colMag[\s\S]*colVio[\s\S]*colCyn/);
  assert.ok(!/ribLine\s*\*/.test(sharedMat.fragmentShader), '斜顶大平面不再叠亮青采光肋');

  // 360° 桌面环视前排底角守卫：任意角度下地标顶角不得贴近镜头切进左右下角
  let minBottomCornerDist = Infinity;
  for (let step = 0; step < 36; step++) {
    const az = (step / 36) * Math.PI * 2;
    const spec = hi.camera(1280 / 800, { t: 0, dragging: true, az });
    const cam = new THREE.PerspectiveCamera(spec.fov, 1280 / 800, 0.1, 260);
    cam.position.fromArray(spec.position);
    cam.lookAt(...spec.target);
    cam.updateMatrixWorld();
    const fwd = new THREE.Vector3(...spec.target).sub(cam.position).normalize();
    for (const b of gHi.userData.placements) {
      for (const [dx, dz] of [[0, 0], [b.w * 0.4, b.d * 0.4], [-b.w * 0.4, b.d * 0.4], [b.w * 0.4, -b.d * 0.4], [-b.w * 0.4, -b.d * 0.4]]) {
        const pt = new THREE.Vector3(b.x + dx, b.h, b.z + dz);
        if (pt.clone().sub(cam.position).dot(fwd) <= 1.0) continue;
        const ndc = pt.clone().project(cam);
        if (Math.abs(ndc.x) <= 1.02 && ndc.y <= -0.25 && ndc.y >= -1.02 && Math.abs(ndc.x) >= 0.55) {
          minBottomCornerDist = Math.min(minBottomCornerDist, pt.distanceTo(cam.position));
        }
      }
    }
  }
  assert.ok(minBottomCornerDist >= 55, `前排底角近景屋顶距离应 >= 55，实际 ${minBottomCornerDist.toFixed(1)}`);

  // 主视角（桌面 1280）可清晰见退台尖塔(0)、彩玻板楼(1)、曲面金属塔(3)、连廊双塔(4)、圆柱霓虹冠塔(5)
  const desk1280Cam = cameraFor(hi, 1280, 800);
  const deskMainKinds = new Set();
  for (const b of gHi.userData.placements) {
    const ndc = new THREE.Vector3(b.x, b.h, b.z).project(desk1280Cam);
    if (ndc.z < 1 && Math.abs(ndc.x) > 0.25 && Math.abs(ndc.x) < 0.92 && ndc.y > -0.6 && ndc.y < 0.85) {
      deskMainKinds.add(b.kind);
    }
  }
  for (const k of [0, 1, 3, 4, 5]) assert.ok(deskMainKinds.has(k), `桌面主视角应可见楼型 ${k}`);

  // 手机 390 左侧金字塔冠楼略外移，与主塔保持呼吸间距且尖顶仍在画面内
  const mobLeftPyr = gLo.userData.placements.find((b) => b.kind === 0 && b.x < 0 && b.z > -50);
  assert.ok(mobLeftPyr, '存在手机左侧金字塔冠楼');
  const pyrTopNdc = new THREE.Vector3(mobLeftPyr.x, mobLeftPyr.h, mobLeftPyr.z).project(mobCam);
  const pyrRightNdc = new THREE.Vector3(mobLeftPyr.x + mobLeftPyr.w * 0.46, mobLeftPyr.h * 0.75, mobLeftPyr.z).project(mobCam);
  assert.ok(pyrTopNdc.x < -0.92 && pyrTopNdc.x > -0.98, `手机左侧金字塔冠应略外移仍在屏内: ${pyrTopNdc.x.toFixed(3)}`);
  assert.ok(pyrRightNdc.x < -0.76, `手机左侧金字塔冠右缘应与主塔保持间距: ${pyrRightNdc.x.toFixed(3)}`);

  // 45 架飞行器（3 穿梭机 + 42 编队）平时与爆发期间均不穿地标楼
  const fleet = hi.group.getObjectByName('飞行器编队');
  const shuttles = hi.group.children.filter((c) => c.name === '垂直起降穿梭机');
  const mat4 = new THREE.Matrix4(), pos = new THREE.Vector3(), quat = new THREE.Quaternion(), scl = new THREE.Vector3();
  for (let f = 0; f < 24; f++) {
    hi.tick(f * 0.4, 0.016, {}, f >= 12 ? { kind: 'tower', age: (f - 12) * 0.24 } : { kind: null, age: 9 });
    const craftPts = shuttles.map((sh) => sh.position.clone());
    for (let i = 0; i < fleet.count; i++) {
      fleet.getMatrixAt(i, mat4); mat4.decompose(pos, quat, scl);
      if (scl.x > 0.05) craftPts.push(pos.clone());
    }
    for (const pt of craftPts) {
      for (const b of gHi.userData.placements) {
        const halfR = Math.hypot(b.w, b.d) * 0.5 + 1.0;
        const collides = pt.y < b.h * 1.04 + 0.8 && Math.hypot(pt.x - b.x, pt.z - b.z) < halfR;
        assert.ok(!collides, '飞行器不与地标楼碰撞');
      }
    }
  }
});
