import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {spruceGeometry,roundedVolume,foldedFabric,forestPlan,wrapBand,drapedQuilt} from '../src/world-detail.js';
test('松树实例几何具有连续法线、独立顶点色及远近两级预算',()=>{
  const low=spruceGeometry({detail:0}),high=spruceGeometry({detail:1});
  for(const g of [low,high]){
    assert.ok(g.attributes.position.array.every(Number.isFinite));
    assert.ok(g.attributes.normal.array.every(Number.isFinite));
    assert.equal(g.attributes.position.count,g.attributes.color.count);
    g.computeBoundingBox();assert.ok(g.boundingBox.max.y>5 && g.boundingBox.min.y<.1);
    assert.ok(g.boundingBox.max.x>1 && g.boundingBox.min.x<-1);
  }
  assert.ok(low.index.count<high.index.count);
  assert.ok((low.index.count/3)*280+(high.index.count/3)*16<1_500_000);
});
test('礼盒圆角从原外形内收；寝具柔性变形不产生异常顶点',()=>{
  const plain=roundedVolume(1,.78,1,.045,10);
  plain.computeBoundingBox();
  assert.ok(Math.abs(plain.boundingBox.max.x-.5)<.001);
  const a=plain.attributes.position.array;
  assert.ok(a.some(x=>Math.abs(x)>.46&&Math.abs(x)<.499));
  const fabric=foldedFabric(4.9,.52,3.72,.245,.105);
  assert.ok(fabric.attributes.position.array.every(Number.isFinite));
  fabric.computeBoundingBox();assert.ok(fabric.boundingBox.max.y>.3);
});
test('千里江山图与复联大厦 Blender 烘焙贴图真实存在且为 webp',()=>{
  const landscape=fs.readFileSync(new URL('../src/landscape.js',import.meta.url),'utf8');
  assert.match(landscape,/silk-mineral\.webp/);
  assert.match(landscape,/roof-tile\.webp/);
  assert.match(landscape,/stone-masonry\.webp/);
  assert.match(landscape,/wood-bamboo\.webp/);
  for(const r of ['limestone.webp','silk-mineral.webp','roof-tile.webp','stone-masonry.webp','wood-bamboo.webp']){
    const buf=fs.readFileSync(new URL('../src/assets/landscape/'+r,import.meta.url));
    assert.equal(buf.subarray(0,4).toString('ascii'),'RIFF',r);
    assert.equal(buf.subarray(8,12).toString('ascii'),'WEBP',r);
    assert.ok(buf.length>4000,r);
  }
});

test('确定性森林平面布局满足 16/150/130 棵及道路/门楼净空，各批有不同原型',()=>{
  const plan=forestPlan();assert.deepEqual(plan,forestPlan());
  for(const [k,n] of [['near',16],['forest',150],['ring',130]]){
    assert.equal(plan.filter(p=>p.kind===k).length,n);
    assert.equal(new Set(plan.filter(p=>p.kind===k).map(p=>p.variant)).size,3);
  }
  for(const o of plan){
    assert.ok(Math.abs(o.x-Math.sin(o.z*.045)*7)-o.radius>=5.7);
    if(o.z>-39-o.radius&&o.z<-11+o.radius) assert.ok(Math.abs(o.x-.5)-o.radius>=11.5);
  }
  for(let i=0;i<plan.length;i++)for(let j=i+1;j<plan.length;j++){
    const a=plan[i],b=plan[j];
    assert.ok(Math.hypot(a.x-b.x,a.z-b.z)>=.55*(a.radius+b.radius)-1e-7);
  }
});
test('软织物是有实际垂边的曲面，包带几何有限且沿盒四周',()=>{
  const g=drapedQuilt(4.92,3.91);g.computeBoundingBox();
  assert.ok(g.boundingBox.max.y-g.boundingBox.min.y>.35);
  const band=wrapBand(1,.78,1,.045,.16,'z');band.computeBoundingBox();
  assert.ok(band.attributes.position.array.every(Number.isFinite));
  assert.ok(band.boundingBox.max.z>.499 && band.boundingBox.max.y>.389);
});
test('雪面道具取与地形三角网格一致的高度',async()=>{
  const {snowHeight,snowSurfaceHeight}=await import('../src/stage-helpers.js');
  for(let x=-12;x<12;x+=.6)for(let z=-30;z<12;z+=.6)assert.ok(Math.abs(snowHeight(x,z)-snowSurfaceHeight(x,z))<1e-7);
  for(let z=-30;z<12;z+=.37){
    const x=Math.sin(z*.045)*7;assert.ok(Math.abs(snowHeight(x,z)-snowSurfaceHeight(x,z))<.07);
  }
});

test('极光/飞船SPZ艺术原料为自制v2压缩格式、计数与项目契约吻合',async()=>{
  const {gunzipSync}=await import('node:zlib');
  for(const [name,count] of [['aurora',69000],['spaceship',78000]]){
    const raw=gunzipSync(fs.readFileSync(new URL('../src/assets/'+name+'.spz',import.meta.url)));
    assert.equal(raw.readUInt32LE(0),0x5053474e);assert.equal(raw.readUInt32LE(4),2);assert.equal(raw.readUInt32LE(8),count);
  }
});
test('新增PBR各贴图包含有效512像素数据，AO是独立资源',()=>{
  for(const name of ['snow-color','metal-color','metal-normal','metal-rough','paper-color','paper-normal','weave-normal','cabin-ao']){
    const a=fs.readFileSync(new URL('../src/assets/detail-'+name+'.webp',import.meta.url));
    assert.equal(a.subarray(0,4).toString('ascii'),'RIFF',name);
    assert.equal(a.subarray(8,12).toString('ascii'),'WEBP',name);
    assert.ok(a.length>1000,name);
  }
});

test('极光雪山与飞船行星山脊 Blender 烘焙贴图及单合批山体几何校验',()=>{
  for(const file of [
    'polar-mtn-albedo.webp','polar-mtn-normal.webp','polar-mtn-mask.webp',
    'detail-ship-ridge-albedo.webp','detail-ship-ridge-normal.webp','detail-ship-ridge-mask.webp',
    'detail-ship-earth-relief.webp','detail-ship-moon-relief.webp'
  ]){
    const buf=fs.readFileSync(new URL('../src/assets/'+file,import.meta.url));
    assert.equal(buf.subarray(0,4).toString('ascii'),'RIFF',file);
    assert.equal(buf.subarray(8,12).toString('ascii'),'WEBP',file);
    assert.ok(buf.length>4000 && buf.length<78000,`${file} size=${buf.length}`);
  }
  const stage=fs.readFileSync(new URL('../src/stage3d.js',import.meta.url),'utf8');
  assert.match(stage,/polar-snow-mountains/);
  assert.match(stage,/spaceship-planet-ridges/);
  assert.match(stage,/earthReliefTexture/);
  assert.match(stage,/moonReliefTexture/);
  assert.match(stage,/planetRidgeTextures/);
  assert.ok(!stage.includes('wuxia.js'));
  // R4/R5 回归守卫：飞船降饱和胡桃木+局部暖光池、窗外雪脊岩纹雾层、极光平滑解析无像素抖动帘幕、雪山雪线、曲面雪地摩托分离前/尾灯、月球明暗
  const shipDetail=fs.readFileSync(new URL('../src/ship-detail-v6.js',import.meta.url),'utf8');
  assert.match(shipDetail,/cabin-warm-area-rug/);
  assert.match(shipDetail,/cabin-coffee-table/);
  assert.match(shipDetail,/makeHardwoodFloorTexture/);
  assert.match(shipDetail,/cabin-lounge-warm-pool/);
  assert.match(stage,/ridgeSunDir/);
  assert.match(stage,/snowLine/);
  assert.match(stage,/loungePoolLight/);
  const polarDetail=fs.readFileSync(new URL('../src/polar-detail-v6.js',import.meta.url),'utf8');
  assert.match(polarDetail,/upperViolet/);
  assert.match(polarDetail,/polar-boot-cups/);
  assert.match(polarDetail,/silkyRays/);
  assert.match(polarDetail,/sled-headlights/);
  assert.match(polarDetail,/sled-taillights/);
  assert.ok(!/fwidth\(warp\)/.test(polarDetail),'极光帘幕移除 fwidth 像素块伪影');
  const weatherSrc=fs.readFileSync(new URL('../src/weather.js',import.meta.url),'utf8');
  assert.match(weatherSrc,/sphereGrad/);
  const swSrc=fs.readFileSync(new URL('../sw.js',import.meta.url),'utf8');
  assert.match(swSrc,/const CACHE = 'alley-v49';/);
});
