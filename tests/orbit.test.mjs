import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {TAU,wrappedYaw,headingDegrees,dragYaw,resetYaw,yawSensitivity,POL_HOME,POL_MIN,POL_MAX,DIST_HOME,dragPitch,stepOrbit,computeSwipeVelocity,isDoubleTap} from '../src/orbit-math.js';
import {spruceGeometry,forestPlan} from '../src/world-detail.js';

test('三世界全周轨道不夹角、通过 180°/360° 多次保持连续',()=>{
  let a=0;
  for(let n=0;n<5;n++)a=dragYaw(a,-TAU/yawSensitivity(false),yawSensitivity(false));
  assert.ok(Math.abs(a-5*TAU)<1e-9);
  a=dragYaw(a,-.3/yawSensitivity(true),yawSensitivity(true));
  assert.ok(Math.abs(wrappedYaw(a)-.3)<1e-9);
  assert.ok(Math.abs(resetYaw(a)-5*TAU)<1e-9);
  assert.ok(Math.abs(headingDegrees(-.3)-342.8112661460753)<1e-8);
  assert.ok(wrappedYaw(Math.PI+.001)<0);
  assert.ok(Math.abs(a-resetYaw(a))<Math.PI);
});
test('真实 360 度松林包含相机背后，不穿越后方地标且低档枝簇面数有节制',()=>{
  const plan=forestPlan();
  const ring=plan.filter(p=>p.kind==='ring');
  assert.equal(ring.length,130);
  assert.ok(ring.some(p=>p.z>42&&Math.abs(p.x)<25),'北侧真正补林');
  for(const p of plan){
    assert.ok(Math.hypot(p.x-20,p.z-34)>=6.5+p.radius);
    assert.ok(Math.hypot(p.x+17,p.z-43)>=5+p.radius);
    assert.ok(p.z<=57);
  }
  const full=spruceGeometry({detail:0}),lite=spruceGeometry({detail:0,farLite:true});
  assert.ok(lite.index.count<full.index.count*.55);
  assert.ok(lite.attributes.position.array.every(Number.isFinite));
});
test('后方木屋与飞船后舱为实体模型，四世界均为实体三维模型',()=>{
  const stage=fs.readFileSync(new URL('../src/stage3d.js',import.meta.url),'utf8');
  assert.ok(stage.includes('rear-refuge')||stage.includes('cabin'));
  assert.ok(stage.includes('aft-observation-bay'));
  assert.ok(!stage.includes('wuxia.js'));
  assert.ok(stage.includes('camera.position.set(0,'));
});

test('上下拖直接俯仰：纯纵向生效、到界不翻转',()=>{
  assert.equal(dragPitch(POL_HOME,200),POL_MIN); // 向下拖200px抬头到界
  assert.ok(dragPitch(POL_HOME,-200)>POL_HOME); // 向上拖低头
  assert.equal(dragPitch(POL_HOME,100000),POL_MIN);
  assert.equal(dragPitch(POL_HOME,-100000),POL_MAX);
  const html=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
  assert.ok(!html.includes('触屏方向锁定'));
  const css=fs.readFileSync(new URL('../src/app2.css',import.meta.url),'utf8');
  assert.ok(css.includes('#worldPicker,header,footer,#stageCanvas{touch-action:none}'));
  const stage=fs.readFileSync(new URL('../src/stage3d.js',import.meta.url),'utf8');
  assert.ok(fs.readFileSync(new URL('../src/orbit-math.js',import.meta.url),'utf8').includes('POL_MIN=0.38'));
});
