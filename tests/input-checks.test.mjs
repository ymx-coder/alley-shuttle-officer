import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { decide, buildDualNavigationUris } from '../src/core.js';
import { envInt, envNumber } from '../server/env.mjs';

const entry = (id, loc, extra={}) => ({ id, name:id, location:loc, walkMin:3, walkM:200, driveTested:true, driveMin:5, driveM:900, detourM:600, tmcsCongestedM:0, landmarks:[], corners:[], ...extra });

test('env NaN 回退默认值，限流不失效', () => {
  process.env.X_TEST_NAN = 'abc'; assert.equal(envInt('X_TEST_NAN', 12, {min:3}), 12);
  process.env.X_TEST_NAN = '-5'; assert.equal(envInt('X_TEST_NAN', 12, {min:3}), 3);
  process.env.X_TEST_NAN = 'Infinity'; assert.equal(envNumber('X_TEST_NAN', 7), 7);
  delete process.env.X_TEST_NAN;
});
test('checked 与 decided 区分，REST 复核不称模型裁决', () => {
  const d = decide([entry('a','119.95,31.77')], 'day', { used:true, checked:true, decided:false, status:'ok' });
  assert.equal(d.qianyuChecked, true); assert.equal(d.qianyuDecided, false);
  assert.equal(d.decisionSource, 'qianyu_checked_guarded');
  const d2 = decide([entry('a','119.95,31.77')], 'day', { used:true, checked:true, decided:true, status:'ok', strategy:'taxi_dropoff' });
  assert.equal(d2.decisionSource, 'qianyu_decided_guarded');
});
test('taxi_to_door 双 URI 同模式不同目的地', () => {
  const entries=[entry('a','119.95,31.77'),entry('b','119.96,31.78')];
  const u = buildDualNavigationUris({ shopLocation:'119.97,31.79', shopName:'店', entries, best:entries[0], strategy:'taxi_to_door' });
  assert.ok(u.toDoor.includes('mode=car') && u.toDropoff.includes('mode=car'));
  assert.notEqual(u.toDoor, u.toDropoff);
});
test('公开盲表无映射，labels 待填', () => {
  const pub = JSON.parse(fs.readFileSync(new URL('../eval/blind-sheet-public.json', import.meta.url),'utf8'));
  assert.ok(pub.length>0 && pub.every(r=>!('optionA' in r) && !('optionB' in r)));
  const labels = JSON.parse(fs.readFileSync(new URL('../eval/blind-labels.json', import.meta.url),'utf8'));
  assert.equal(labels.length, pub.length);
});
test('前端 validation 缺省不默认通过', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url),'utf8') + fs.readFileSync(new URL('../src/app.js', import.meta.url),'utf8');
  assert.ok(html.includes("VALIDATION_MISSING") && !html.includes("|| { ok: true, errors: [] }"));
});
test('证据账本主分母与失败去向存在', () => {
  const md = fs.readFileSync(new URL('../docs/evidence-ledger.md', import.meta.url),'utf8');
  assert.ok(md.includes('90 组') && md.includes('失败门店去向清单') && md.includes('decided=0')); // 2026-12-20 夜重跑 30/30 全成功，无失败店
});
test('手机/桌面版切换按钮与视口切换齐全', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url),'utf8');
  const css = fs.readFileSync(new URL('../src/app.css', import.meta.url),'utf8') + fs.readFileSync(new URL('../src/app2.css', import.meta.url),'utf8');
  assert.ok(html.includes('id="layoutSwitch"') && html.includes("width=1280"));
  assert.ok(html.includes('alley-layout') && html.includes("searchParams.set('layout'"));
  assert.ok(css.includes('#layoutSwitch') && css.includes('body[data-layout="mobile"] main'));
});
test('手机主界面让画面：Peek 抽屉与赏景键齐全', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url),'utf8');
  const css = fs.readFileSync(new URL('../src/app.css', import.meta.url),'utf8') + fs.readFileSync(new URL('../src/app2.css', import.meta.url),'utf8');
  assert.ok(html.includes('id="scenePeekBtn"') && html.includes('id="panelToggle"'));
  assert.ok(html.includes('panel-peek') && html.includes('scene-peek') && html.includes('ui-retreat'));
  assert.ok(css.includes('body.panel-peek .panel') && css.includes('body.scene-peek header'));
});
test('手机地图框拉长到 54dvh', () => {
  const css = fs.readFileSync(new URL('../src/app.css', import.meta.url),'utf8') + fs.readFileSync(new URL('../src/app2.css', import.meta.url),'utf8');
  assert.ok(css.includes('#map{height:clamp(400px,54dvh,560px);min-height:400px}'));
  assert.ok(css.includes('body[data-layout="mobile"] #map{height:clamp(400px,54svh,560px)'));
});
