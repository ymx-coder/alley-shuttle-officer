import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from '../src/vendor/three.module.js';
import { buildLandscape } from '../src/landscape.js';

const scene = buildLandscape({economy:true});

test('山岩使用打包的 Cycles 法线、岩色与环境遮蔽纹理', () => {
  const image = readFileSync(new URL('../src/assets/landscape/limestone.webp', import.meta.url));
  assert.equal(image.toString('ascii',0,4),'RIFF');
  assert.equal(image.toString('ascii',8,12),'WEBP');
  assert.ok(image.length<90000,'压缩后可部署上传');
  const { group } = scene;
  const stone = group.getObjectByName('石青石绿 · 群峦').material.uniforms.limestone.value;
  assert.ok(stone.isTexture);
  assert.equal(stone.colorSpace,THREE.NoColorSpace);
});

test('默认桌面、竖屏机位都能看见并点中渔舟', () => {
  scene.group.updateMatrixWorld(true);
  const boat = scene.group.getObjectByName('乌篷渔舟');
  for (const aspect of [1440/900,390/844]) {
    const { position, target, fov } = scene.camera(aspect);
    const camera = new THREE.PerspectiveCamera(fov,aspect,.1,260);
    camera.position.set(...position);
    camera.lookAt(...target);
    camera.updateMatrixWorld(true);
    const deck = boat.localToWorld(new THREE.Vector3(0,.24,0)).project(camera);
    assert.ok(Math.abs(deck.x)<1 && Math.abs(deck.y)<1 && Math.abs(deck.z)<1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(deck,camera);
    assert.equal(ray.intersectObjects(scene.hitTargets)[0].object.uuid,boat.uuid);
  }
});

test('触摸产生额外的云雾位移、江面涟漪与行船距离，结束后波幅复原', () => {
  const { uniforms } = scene.group.getObjectByName('烟波江面').material;
  const boat = scene.group.getObjectByName('乌篷渔舟');
  scene.tick(1,.1,{},{kind:'river',env:0});
  const cloud = scene.group.getObjectByName('江雾');
  const calm = [cloud.position.x,uniforms.flow.value,boat.position.x];
  scene.tick(1,.1,{},{kind:'river',env:1});
  assert.ok(cloud.position.x > calm[0]);
  assert.ok(uniforms.flow.value > calm[1]);
  assert.ok(boat.position.x > calm[2]);
  assert.equal(uniforms.surge.value,1);
  scene.tick(4.5,.1,{},{kind:null,env:0});
  assert.equal(uniforms.surge.value,0);
});

test('轻量模式下亭桥、松林与远山各自合批，镜像也复用几何', () => {
  const { group } = scene;
  let calls = 0;
  let triangles = 0;
  const boats = [];
  group.traverseVisible(o => {
    if (!o.isMesh) return;
    if (o.name==='乌篷渔舟') boats.push(o.geometry);
    calls++;
    triangles += (o.geometry.index?.count ?? o.geometry.attributes.position.count)/3;
  });
  assert.ok(boats.length >= 3 && new Set(boats).size === 1);
  assert.ok(calls <= 20);
  assert.ok(triangles < 155000); // 船夫精细建模增量后 economy 总面数预算
});

test('自动漫游五段推进、拖拽打断停手恢复，村屋屋脊线索在场', () => {
  const s = buildLandscape({economy:true});
  assert.ok(s.group.getObjectByName('临水村屋 · 水榭 · 石拱桥'));
  const start = s.camera(1.6,{t:0,dragging:false});
  let shot;
  for (let t=0;t<=26;t+=.1) shot = s.camera(1.6,{t,dragging:false});
  assert.ok(s.tour() > 25 && s.tour() < 27);
  assert.ok(Math.abs(shot.position[2]-start.position[2]) > 5, '沿江飞行已离开起镜');
  const held = s.tour();
  for (let t=26.5;t<=28;t+=.1) s.camera(1.6,{t,dragging:true});
  assert.equal(s.tour(), held, '拖拽期间漫游暂停');
  for (let t=28.5;t<=31;t+=.1) s.camera(1.6,{t,dragging:false});
  assert.equal(s.tour(), held, '停手4秒内不抢方向');
  for (let t=31.5;t<=34;t+=.1) s.camera(1.6,{t,dragging:false});
  assert.ok(s.tour() > held, '停手后恢复漫游');
});

test('重做质感：接入绢纹矿物/瓦垄/石基/木竹贴图，树群实例化体积叶簇，economy 减半', () => {
  const high = buildLandscape({ economy: false });
  const low = buildLandscape({ economy: true });
  for (const file of ['limestone.webp', 'silk-mineral.webp', 'roof-tile.webp', 'stone-masonry.webp', 'wood-bamboo.webp']) {
    const buf = readFileSync(new URL('../src/assets/landscape/' + file, import.meta.url));
    assert.equal(buf.subarray(0, 4).toString('ascii'), 'RIFF', file);
    assert.equal(buf.subarray(8, 12).toString('ascii'), 'WEBP', file);
  }
  const buildings = high.group.getObjectByName('临水村屋 · 水榭 · 石拱桥');
  const boat = high.group.getObjectByName('乌篷渔舟');
  const groveHi = high.group.getObjectByName('山林树群');
  const groveLo = low.group.getObjectByName('山林树群');
  assert.equal(buildings.material.type, 'ShaderMaterial');
  assert.equal(boat.material.type, 'ShaderMaterial');
  assert.ok(buildings.geometry.attributes.normal && buildings.geometry.attributes.matKind);
  assert.ok(groveHi.isInstancedMesh && groveLo.isInstancedMesh);
  assert.ok(groveHi.count > groveLo.count && groveLo.count >= 80);
  // 立体叶簇顶点数远大于单面扇片
  assert.ok(groveHi.geometry.attributes.position.count > 100);
});

test('青绿山体岩层贴图与乌篷渔舟 boat-craft 精修船人接线及水痕倒影同步', () => {
  for (const file of ['mountain-strata.webp', 'boat-craft.webp']) {
    const buf = readFileSync(new URL('../src/assets/landscape/' + file, import.meta.url));
    assert.equal(buf.subarray(0, 4).toString('ascii'), 'RIFF', file);
    assert.equal(buf.subarray(8, 12).toString('ascii'), 'WEBP', file);
    assert.ok(buf.length > 4000 && buf.length < 72000, `${file} size=${buf.length}`);
  }
  const s = buildLandscape({ economy: false });
  const hills = s.group.getObjectByName('石青石绿 · 群峦');
  assert.ok(hills.material.uniforms.mountainStrata.value.isTexture);
  assert.equal(hills.geometry.attributes.mineral.itemSize, 4);

  const boat = s.group.getObjectByName('乌篷渔舟');
  assert.ok(boat.material.uniforms.boatCraft.value.isTexture);
  assert.ok(boat.geometry.attributes.aRig && boat.geometry.attributes.aRig.itemSize === 4);
  assert.ok(boat.geometry.attributes.position.count > 1200);

  const water = s.group.getObjectByName('烟波江面');
  s.tick(1.4, 0.1, {}, { kind: 'river', env: 0.7 });
  assert.ok(Number.isFinite(water.material.uniforms.boatYaw.value));
  assert.ok(water.material.uniforms.poleTip.value.length() > 0.1);
  assert.ok(Math.abs(water.material.uniforms.boat2.value.y + 8.8) < 1e-4);

  // R4/R5 回归守卫：飞鸟纤细展翅 6 面/只、游鱼水下半透+背鳍涟漪（aKind 属性）、天穹高远淡墨远山与三层云带、
  // 山体岩台坡折与石青石绿皴纹+山脚赭加强、多向随机自然水波与近岸湿色、斗笠檐影
  const birds = s.group.getObjectByName('飞鸟群');
  assert.equal(birds.geometry.attributes.position.count, 11 * 6 * 3);
  const fish = s.group.getObjectByName('江面小鱼群');
  assert.ok(fish && fish.isInstancedMesh && fish.geometry.attributes.aKind);
  const skyMesh = s.group.children.find(o => o.isMesh && o.geometry.type === 'SphereGeometry');
  assert.match(skyMesh.material.fragmentShader, /ridgeHigh/);
  assert.match(skyMesh.material.fragmentShader, /ridgeFar/);
  assert.match(skyMesh.material.fragmentShader, /band1/);
  assert.match(skyMesh.material.fragmentShader, /band3/);
  assert.match(hills.material.fragmentShader, /ledgeLip/);
  assert.match(hills.material.fragmentShader, /lowHeightOchre/);
  assert.match(water.material.fragmentShader, /dirA/);
  assert.match(water.material.fragmentShader, /leftWet/);
  assert.match(boat.material.fragmentShader, /hatCastOnHead/);
});
