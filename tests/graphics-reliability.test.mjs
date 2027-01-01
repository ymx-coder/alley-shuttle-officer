import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDprGovernor, createFrameProbe, createSwitchRaceGuard } from '../src/cinematic.js';
import { stepOrbit, POL_MAX, POL_MIN } from '../src/orbit-math.js';

test('a versioned switch cannot be replaced by an unversioned choice', () => {
  const g = createSwitchRaceGuard('aurora', 1);
  assert.equal(g.accept('tower',2), true);
  assert.equal(g.accept('spaceship',0), false);
  assert.equal(g.isCurrent('tower',0), false);
  assert.equal(g.markPresented('tower',0), false);
  assert.equal(g.markPresented('tower',2), true);
});
test('same switch token is idempotent only for the same world', () => {
  const g = createSwitchRaceGuard('aurora', 0);
  assert.equal(g.accept('spaceship',0), true);
  assert.equal(g.accept('tower',2), true);
  assert.equal(g.accept('tower',2), true);
  assert.equal(g.accept('landscape',2), false);
  assert.equal(g.state.latestWorld,'tower');
});
function orbit(extra = {}) {
  return { az:0, tAz:0, pol:1, tPol:1, velAz:3.2, velPol:0, dragging:false,
    dist:34, tDist:34, ...extra };
}
test('inertial displacement agrees at 20, 60 and 120 Hz', () => {
  const targets = [20,60,120].map(hz => {
    const o = orbit();
    for(let i=0;i<2*hz;i++) stepOrbit(o,1/hz);
    return o.tAz;
  });
  const expected = 3.2 * (1 - Math.exp(-6))/3;
  for(const x of targets) assert.ok(Math.abs(x-expected)<1e-10, String(x));
});
test('pitch clamping stops velocity on the first crossing in either direction', () => {
  for (const [pol, target, vel] of [[POL_MAX-.01,POL_MAX,1],[POL_MIN+.01,POL_MIN,-1]]) {
    const o = orbit({pol,tPol:pol,velAz:0,velPol:vel});
    stepOrbit(o,.05);
    assert.equal(o.tPol,target);
    assert.equal(o.velPol,0);
  }
});
test('native DPR changes restore a previously unthrottled resting viewport', () => {
  const g = createDprGovernor({devicePixelRatio:1,compact:true});
  g.reconfigure({devicePixelRatio:2});
  assert.equal(g.dpr,2);
  assert.equal(g.governed,2);
  g.reconfigure({devicePixelRatio:1});
  assert.equal(g.dpr,1);
});
test('nearest-rank p95 selects the nineteenth of twenty values', () => {
  const p = createFrameProbe();
  for(let i=6;i<=25;i++) p.record(i);
  assert.equal(p.snapshot().p95,24);
});

import fs from 'node:fs';
import vm from 'node:vm';

// Exercise the actual inline event handlers with local synthetic PointerEvents.
function gestureHarness() {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url),'utf8');
  const start = html.indexOf('    const BG_EXCLUDE');
  const end = html.indexOf('  })();',start);
  const keyboard = html.split('\n').find(line=>line.includes('const sceneKey='));
  const source = keyboard+'\n'+html.slice(start,end);
  const events = new Map(), padEvents = new Map(), calls=[];
  let now=100;
  const classes = new Set();
  const body = { closest:()=>null, classList: {
    contains:x=>classes.has(x), add:(...xs)=>xs.forEach(x=>classes.add(x)),
    remove:(...xs)=>xs.forEach(x=>classes.delete(x)) }};
  const picker = {closest:()=>null};
  const pad = { addEventListener:(type, cb)=>padEvents.set(type,cb),setPointerCapture:()=>{} };
  const stage = Object.fromEntries(['poke','drag','endDrag','resetView','markEngaged','zoom','toggleAtmosphere']
    .map(name=>[name,(...args)=>{calls.push([name,...args]);return true;}]));
  const ctx = { stage, stageFailed:false, stageEngaged:false, startStageSoon(){}, canvas:{}, picker, pad,
    getStageCanvas:()=>({}), getSelection:()=>null, performance:{now:()=>now},
    document:{ body, documentElement:{}, activeElement:{tagName:'BODY',closest:()=>null} },
    addEventListener:(type,cb)=>events.set(type,cb)};
  vm.runInNewContext(source,ctx);
  function dispatch(type,extra={}, onPad=false, dt=20) {
    now+=dt;
    const event={type,pointerId:1,pointerType:'mouse',button:0, clientX:100,clientY:100,target:body,
      preventDefault(){}, stopPropagation(){},...extra};
    (onPad?padEvents:events).get(type)?.(event);
  }
  return {dispatch,calls,body,picker};
}
test('background movement and cancelled taps never trigger a subject', () => {
  const {dispatch,calls}=gestureHarness();
  dispatch('pointerdown');
  dispatch('pointermove',{clientX:140});
  dispatch('pointercancel',{clientX:140});
  assert.equal(calls.some(c=>c[0]==='poke'),false);
  assert.deepEqual(calls.filter(c=>c[0]==='endDrag'),[['endDrag',0,0]]);
  dispatch('pointerdown');
  dispatch('pointercancel');
  assert.equal(calls.some(c=>c[0]==='poke'),false);
});
test('selection scenery touch on the picker and blank body can hit a subject', () => {
  const {dispatch,calls,picker}=gestureHarness();
  dispatch('pointerdown',{pointerType:'touch',target:picker});
  dispatch('pointerup',{pointerType:'touch',target:picker});
  assert.equal(calls.filter(c=>c[0]==='poke').length,1);
  dispatch('pointerdown',{pointerType:'touch',clientX:160},false,400);
  dispatch('pointerup',{pointerType:'touch',clientX:160});
  assert.equal(calls.filter(c=>c[0]==='poke').length,2);
});
test('pad ignores right button and secondary pointer; cancellation zeroes inertia', () => {
  const {dispatch,calls}=gestureHarness();
  dispatch('pointerdown',{button:2},true);
  dispatch('pointermove',{clientX:140},true);
  assert.equal(calls.length,0);
  dispatch('pointerdown',{},true);
  dispatch('pointerdown',{pointerId:2,clientX:200},true);
  dispatch('pointermove',{pointerId:2,clientX:240},true);
  dispatch('pointerup',{pointerId:2},true);
  dispatch('pointermove',{clientX:135},true);
  dispatch('pointercancel',{},true);
  assert.deepEqual(calls,[['drag',35,0],['endDrag',0,0]]);
});
test('pad tap jitter is ignored and lost capture ends active dragging', () => {
  const {dispatch,calls}=gestureHarness();
  dispatch('pointerdown',{},true);
  dispatch('pointermove',{clientX:102},true);
  dispatch('pointermove',{clientX:104},true);
  assert.equal(calls.length,0);
  dispatch('pointermove',{clientX:107},true);
  dispatch('lostpointercapture',{},true);
  assert.deepEqual(calls,[['drag',7,0],['endDrag',0,0]]);
});

test('texture queue drains after switching to an on-demand renderer', async ()=>{
 const {configureTextureUpload,loadTexture,pendingTextureUploadCount}=await import('../src/stage-textures.js');
 const old={fetch:globalThis.fetch,createImageBitmap:globalThis.createImageBitmap,OffscreenCanvas:globalThis.OffscreenCanvas};
 try {
  globalThis.fetch=async()=>({ok:true,blob:async()=>new Blob(['synthetic'])});
  globalThis.createImageBitmap=async()=>({width:8,height:8});
  globalThis.OffscreenCanvas=class {constructor(width,height){this.width=width;this.height=height;} getContext(){return {fillRect(){}};}};
  configureTextureUpload({managed:true});
  const texture=loadTexture('src/assets/v26/synthetic-fixture.webp');
  await new Promise(r=>setTimeout(r,5));
  assert.equal(pendingTextureUploadCount(),1);
  configureTextureUpload({managed:false});
  await new Promise(r=>setTimeout(r,80));
  assert.equal(pendingTextureUploadCount(),0);
  assert.equal(texture.image.width,8);
 } finally {
  Object.assign(globalThis,old);
  configureTextureUpload({managed:false});
 }
});

test('rapid mixed old, duplicated and new world switches keep only newest presentation',()=>{
 const g=createSwitchRaceGuard('spaceship');
 const worlds=['aurora','spaceship','landscape','tower'];
 for(let token=1;token<=200;token++){
  const w=worlds[token%4], stale=worlds[(token+1)%4];
  assert.equal(g.accept(w,token),true);
  assert.equal(g.accept(stale,token-1),false);
  assert.equal(g.accept(stale,token),false);
  assert.equal(g.markPresented(stale,token-1),false);
  assert.equal(g.needsSync(stale,token-1),false);
  assert.equal(g.markPresented(w,token),true);
  assert.equal(g.needsSync(w,token),false);
 }
});
test('DPR resizing during drag keeps quality bounds and recovers when released',()=>{
 const g=createDprGovernor({devicePixelRatio:3,compact:true});
 assert.equal(g.evaluate(100,{interacting:true}).dpr,1.25);
 g.reconfigure({devicePixelRatio:1});
 assert.equal(g.dpr,1);
 g.reconfigure({devicePixelRatio:2});
 assert.ok(g.dpr>=1.25 && g.dpr<=2);
 for(let now=110;now<200;now+=10) g.evaluate(now,{interacting:true});
 for(let now=205;now<400;now+=10) g.evaluate(now,{interacting:false});
 assert.equal(g.dpr,2);
});
test('pad loses focus mid-gesture without continuing stale movement',()=>{
 const {dispatch,calls}=gestureHarness();
 dispatch('pointerdown',{},true);
 dispatch('pointermove',{clientX:135},true);
 dispatch('blur');
 dispatch('pointermove',{clientX:160},true);
 assert.deepEqual(calls,[['drag',35,0],['endDrag',0,0]]);
});
test('disposing a texture uploader does not call its old renderer on late decoding', async ()=>{
 const {configureTextureUpload,loadTexture}=await import('../src/stage-textures.js');
 const old={fetch:globalThis.fetch,createImageBitmap:globalThis.createImageBitmap,OffscreenCanvas:globalThis.OffscreenCanvas};
 try {
  let complete, staleCalls=0;
  globalThis.fetch=async()=>({ok:true,blob:async()=>new Blob(['synthetic'])});
  globalThis.createImageBitmap=()=>new Promise(resolve=>{complete=resolve;});
  globalThis.OffscreenCanvas=class {constructor(width,height){this.width=width;this.height=height;} getContext(){return {fillRect(){}};}};
  const release=configureTextureUpload({managed:false,onUpload:()=>{staleCalls++;}});
  const texture=loadTexture('src/assets/v26/synthetic-late.webp');
  await new Promise(r=>setTimeout(r,5));
  release();
  complete({width:16,height:16});
  await new Promise(r=>setTimeout(r,80));
  assert.equal(staleCalls,0);
  assert.equal(texture.image.width,16);
 } finally {
  Object.assign(globalThis,old);
  configureTextureUpload({managed:false});
 }
});

test('background world completion and immediate foreground selection publish exactly one fully prepared group', async()=>{
 const source=fs.readFileSync(new URL('../src/stage3d.js',import.meta.url),'utf8');
 const start=source.indexOf('  async function buildInSlices(');
 const end=source.indexOf('  let forceRender',start);
 for(let i=0;i<100;i++){
  const worlds={aurora:null}, groups=[];
  const context={worlds, cursors:new Map(), compact:true, compactGeometry:true, mobileLow:false,particleScale:1,
   builders:{aurora:function*(){return {group:{visible:true,prepared:0}};}},canvas:{style:{}},
   performance:{now:()=>0,mark:()=>{}},hasSplats:()=>true,
   deToy:g=>g.prepared++,registerMotionInstances:g=>g.prepared++,
   scene:{add:g=>groups.push(g)},yieldSlice:async()=>{},nextTask:async()=>{}};
  const build=vm.runInNewContext('('+source.slice(start,end).trim()+')',context);
  let superseded=false;
  const background=build('aurora',()=>superseded,true);
  superseded=true;
  const foreground=build('aurora',()=>false,false);
  await Promise.all([background,foreground]);
  assert.equal(groups.length,1);
  assert.equal(groups[0].prepared,2);
  assert.equal(worlds.aurora.group,groups[0]);
 }
});

test('asset deadline releases caller and closes a late decoded bitmap', async()=>{
 const {withAssetDeadline}=await import('../src/stage-textures.js');
 let finish,requestSignal,closed=0;
 const loading=withAssetDeadline(signal=>{requestSignal=signal;return new Promise(r=>{finish=r;});},10,bitmap=>bitmap.close());
 await assert.rejects(loading,/deadline exceeded/);
 assert.equal(requestSignal.aborted,true);
 finish({close(){closed++;}});
 await Promise.resolve();
 await Promise.resolve();
 assert.equal(closed,1);
});
test('temporary texture failure retries existing subscribers and reports loading until upload', async()=>{
 const {configureTextureUpload,loadTexture,textureLoadStatus,pendingTextureUploadCount,drainTextureUploads}=await import('../src/stage-textures.js');
 const old={fetch:globalThis.fetch,createImageBitmap:globalThis.createImageBitmap,OffscreenCanvas:globalThis.OffscreenCanvas};
 let attempts=0;
 try{
  globalThis.fetch=async()=>{attempts++;if(attempts===1)throw Error('synthetic transient error');return {ok:true,blob:async()=>new Blob(['fixture'])};};
  globalThis.createImageBitmap=async()=>({width:32,height:32});
  globalThis.OffscreenCanvas=class {constructor(width,height){this.width=width;this.height=height;}getContext(){return {fillRect(){}};}};
  configureTextureUpload({managed:true});
  const a=loadTexture('src/assets/synthetic-retry.webp');
  const b=loadTexture('src/assets/synthetic-retry.webp');
  const originalSource=a.source;
  assert.equal(textureLoadStatus(),'loading');
  for(let i=0;i<100 && pendingTextureUploadCount()<2;i++)await new Promise(r=>setTimeout(r,5));
  assert.equal(attempts,2);
  assert.equal(textureLoadStatus(),'loading');
  assert.equal(pendingTextureUploadCount(),2);
  drainTextureUploads(1);
  assert.equal(textureLoadStatus(),'loading');
  drainTextureUploads(1);
  assert.equal(textureLoadStatus(),'ready');
  assert.equal(a.image.width,32);
  assert.equal(b.image.width,32);
  assert.notEqual(a.source,originalSource);
 }finally{Object.assign(globalThis,old);configureTextureUpload({managed:false});}
});
test('missing optional splat for one world does not disable another world after selection changes',async()=>{
 const {withAssetDeadline}=await import('../src/stage-textures.js');
 let source=fs.readFileSync(new URL('../src/stage3d.js',import.meta.url),'utf8');
 const start=source.indexOf('  async function loadSpark()');
 const end=source.indexOf('  function registerPoke',start);
 source=source.slice(start,end).replace('import.meta.url','assetBase');
 let complete,schedule=0;
 const ctx={currentName:'aurora',current:{},assetBase:'https://fixture.invalid/src/stage3d.js',URL,
   worldSplatState:{},spark:null,sparkScheduled:true,sparkFailed:false,disposed:false,withAssetDeadline,
   hasSplats:()=>true,fetch:()=>new Promise(r=>{complete=r;}),console:{warn(){}},
   notifySplats(){},scheduleSparkIfNeeded(){schedule++;}};
 const load=vm.runInNewContext('('+source.trim()+')',ctx);
 const task=load();
 await Promise.resolve();
 ctx.currentName='spaceship';
 complete({ok:false,status:404});
 await task;
 assert.equal(ctx.worldSplatState.aurora,'failed');
 assert.equal(ctx.worldSplatState.spaceship,undefined);
 assert.equal(ctx.sparkFailed,false);
 assert.equal(ctx.sparkScheduled,false);
 assert.equal(schedule,1);
});

test('switch watchdog ignores stale callbacks, rebuilds once and explicitly falls back after failure',()=>{
 const html=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
 const start=html.indexOf('    let stageRetries=0,loadGeneration=0;');
 const end=html.indexOf('    const loadStage =',start);
 const timers=new Map();
 let serial=0,disposals=0,rebuilds=0,loads=0,removed=0;
 const canvas={replaceWith(){rebuilds++;},remove(){removed++;}};
 const ctx={switchToken:4,presentedToken:3,switchTimer:0,stageFailed:false,stageBootStarted:true,
  stage:{dispose(){disposals++;}},hint:{},controls:{hidden:false},rideHud:{hidden:false},
  document:{body:{classList:{remove(){}}},createElement:()=>({setAttribute(){}})},
  getStageCanvas:()=>canvas,clearSwitchVeil(){},loadStage(){loads++;},
  setTimeout(fn){const id=++serial;timers.set(id,fn);return id;},clearTimeout(id){timers.delete(id);}};
 vm.runInNewContext(html.slice(start,end)+'\nthis.watch=watchSwitch;this.recover=recoverWorld;',ctx);
 ctx.recover(2);
 assert.equal(disposals,0);
 ctx.watch(4);
 const old=timers.get(ctx.switchTimer);
 ctx.switchToken=5;
 ctx.watch(5);
 old();
 assert.equal(disposals,0);
 timers.get(ctx.switchTimer)();
 assert.equal(disposals,1);
 assert.equal(rebuilds,1);
 assert.equal(loads,1);
 assert.equal(ctx.stageFailed,false);
 ctx.recover(5);
 assert.equal(ctx.stageFailed,true);
 assert.equal(ctx.controls.hidden,true);
 assert.equal(ctx.rideHud.hidden,true);
 assert.equal(removed,1);
});
test('a slow rendered frame and the observed main-thread long task retain independent metrics',()=>{
 const p=createFrameProbe();
 p.record(700);
 p.addLongTasks(1);
 const s=p.snapshot();
 assert.equal(s.longFrames,1);
 assert.equal(s.longtask,1);
 assert.equal(s.p95,700);
 assert.equal(s.frames,1);
});

test('keyboard camera shortcut has zoom/reset but ignores modified key chords',()=>{
 const {dispatch,calls}=gestureHarness();
 dispatch('keydown',{key:'+',ctrlKey:true},true);
 dispatch('keydown',{key:'+'},true);
 dispatch('keydown',{key:'-'},true);
 dispatch('keydown',{key:'Home'},true);
 dispatch('keydown',{key:'t',ctrlKey:true});
 dispatch('keydown',{key:'t',isComposing:true});
 assert.deepEqual(calls,[['zoom',-2.2],['zoom',2.2],['resetView']]);
});

function manualFrames() {
 const pending=new Map();
 let next=0;
 return {pending, request(fn){const id=++next;pending.set(id,fn);return id;},
  cancel(id){pending.delete(id);},
  step(t){const entry=[...pending.entries()][0];assert.ok(entry);pending.delete(entry[0]);entry[1](t);}};
}
test('on-demand frame scheduler coalesces 100 invalidations and rejects a cancelled late callback',async()=>{
 const {createStageFrameScheduler}=await import('../src/cinematic.js');
 const clock=manualFrames();
 let reduced=false,draws=0;
 const scheduler=createStageFrameScheduler({...clock,draw:()=>{draws++;},keepRunning:()=>!reduced});
 for(let i=0;i<100;i++)scheduler.wake();
 assert.equal(clock.pending.size,1);
 clock.step(16);
 assert.equal(draws,1);
 assert.equal(clock.pending.size,1);
 const late=[...clock.pending.values()][0];
 reduced=true;scheduler.stop();scheduler.wake();
 late(32);
 assert.equal(draws,1);
 assert.equal(clock.pending.size,1);
 clock.step(32);
 assert.equal(draws,2);
 assert.equal(clock.pending.size,0);
 reduced=false;scheduler.wake();
 clock.step(48);
 assert.equal(draws,3);
 assert.equal(clock.pending.size,1);
 const final=[...clock.pending.values()][0];
 scheduler.dispose();final(64);scheduler.wake();
 assert.equal(draws,3);
 assert.equal(clock.pending.size,0);
});
test('live motion preference cancels inertia and stale animation then restores continuous rendering',async()=>{
 const {createStageFrameScheduler}=await import('../src/cinematic.js');
 const source=fs.readFileSync(new URL('../src/stage3d.js',import.meta.url),'utf8');
 const start=source.indexOf('  function requestStageFrame()');
 const end=source.indexOf('  motionQuery?.addEventListener',start);
 let preference=false,draws=0,textureChanges=0,clears=0;
 const clock=manualFrames(),ctx={disposed:false,REDUCED:false,forceRender:false,
  reducedPokeTimer:1,reducedPokeUntil:9999,readReducedMotion:()=>preference,
  clearTimeout(){clears++;},resetFrameClock(){},configureStageTextures(){textureChanges++;},
  orbit:{velAz:2,velPol:.5},pokeState:{world:'aurora'},worldBlend:.4,
  exposureTarget:2,renderer:{toneMappingExposure:1},
  scene:{fog:{color:{copy(){}},near:10,far:50}},fogTarget:{color:{},near:30,far:120},
  panorama:{invalidate(){}},globalThis:{}};
 ctx.frameScheduler=createStageFrameScheduler({...clock,draw(){draws++;},keepRunning:()=>!ctx.REDUCED});
 vm.runInNewContext(source.slice(start,end)+'\nthis.change=onMotionPreferenceChanged;this.invalidate=requestStageFrame;',ctx);
 ctx.invalidate();
 preference=true;
 ctx.change();
 assert.equal(ctx.REDUCED,true);
 assert.equal(ctx.orbit.velAz,0);
 assert.equal(ctx.orbit.velPol,0);
 assert.equal(ctx.reducedPokeUntil,0);
 assert.equal(ctx.pokeState.world,null);
 assert.equal(ctx.worldBlend,1);
 assert.equal(ctx.scene.fog.far,120);
 assert.equal(ctx.renderer.toneMappingExposure,2);
 assert.equal(clears,1);
 assert.equal(textureChanges,1);
 clock.step(100);
 assert.equal(draws,1);
 assert.equal(clock.pending.size,0);
 // Late composer or texture invalidations still draw exactly once in reduced mode.
 for(let i=0;i<100;i++)ctx.invalidate();
 clock.step(116);
 assert.equal(draws,2);
 assert.equal(clock.pending.size,0);
 preference=false;ctx.change();clock.step(132);
 assert.equal(ctx.REDUCED,false);
 assert.equal(draws,3);
 assert.equal(clock.pending.size,1);
 ctx.change();
 assert.equal(textureChanges,2);
 ctx.frameScheduler.dispose();
});
test('worker viewport forwards reduced-motion changes even if dimensions remain unchanged',()=>{
 const source=fs.readFileSync(new URL('../src/stage-worker.js',import.meta.url),'utf8');
 const start=source.indexOf('function updateView(');
 const end=source.indexOf('postMessage({ phase:',start);
 const events=[],ctx={view:null,self:{dispatchEvent:e=>events.push(e.type)},Event};
 vm.runInNewContext(source.slice(start,end)+'\nthis.update=updateView;',ctx);
 const base={width:390,height:844,dpr:2,hidden:false,coarse:true};
 ctx.update({...base,reduced:false});
 ctx.update({...base,reduced:true});
 ctx.update({...base,reduced:true});
 ctx.update({...base,reduced:false});
 assert.deepEqual(events,['stage-motion','stage-motion']);
 assert.equal(ctx.self.reducedMotion,false);
});

test('async composer completion invalidates a reduced-mode frame; a disposed stage does not draw late results',async()=>{
 const source=fs.readFileSync(new URL('../src/stage3d.js',import.meta.url),'utf8');
 const start=source.indexOf('  function requestEffects()');
 const end=source.indexOf('  let disposed',start);
 for(const disposedBeforeResolve of [false,true]){
  let resolve,draws=0;
  class Composer {
   constructor(){this.renderTarget1={};this.renderTarget2={};}
   addPass(){} setPixelRatio(){} setSize(){} dispose(){}
  }
  class Pass{}
  const ctx={effectsRequested:false,compact:false,economy:false,weakNetwork:false,lowMemory:false,
   innerWidth:1280,innerHeight:800,dpr:1,disposed:false,composer:null,scene:{},camera:{},renderer:{},
   THREE:{WebGLRenderTarget:class{},HalfFloatType:0,Vector2:class{}},gl:{getExtension:()=>false},
   loadPostprocessing:()=>new Promise(r=>{resolve=r;}),requestStageFrame:()=>{draws++;}};
  vm.runInNewContext(source.slice(start,end)+'\nthis.request=requestEffects;',ctx);
  ctx.request();
  ctx.disposed=disposedBeforeResolve;
  resolve({EffectComposer:Composer,RenderPass:Pass,UnrealBloomPass:Pass,OutputPass:Pass});
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(draws,disposedBeforeResolve?0:1);
  assert.equal(Boolean(ctx.composer),!disposedBeforeResolve);
 }
});

test('temporarily collapsed viewport never gives the scene camera a non-finite aspect',()=>{
 const src=fs.readFileSync(new URL('../src/stage3d.js',import.meta.url),'utf8');
 const start=src.indexOf('  function frameViewport()');
 const end=src.indexOf('  let appliedW',start);
 const ctx={innerWidth:0,innerHeight:0,current:{},camera:{aspect:1,setViewOffset(){},clearViewOffset(){},updateProjectionMatrix(){}}};
 vm.runInNewContext(src.slice(start,end)+'\nthis.frameViewport=frameViewport;',ctx);
 ctx.frameViewport();
 assert.ok(Number.isFinite(ctx.camera.aspect)&&ctx.camera.aspect>0);
});
test('resizing across the compact breakpoint recomputes the render resolution without rebuilding scene geometry',()=>{
 const src=fs.readFileSync(new URL('../src/stage3d.js',import.meta.url),'utf8');
 const start=src.indexOf('  function resize()');
 const end=src.indexOf('  let resizeTimer',start);
 const dprGovernor=createDprGovernor({devicePixelRatio:2,compact:false});
 let sizeCalls=[],disposals=0;
 const ctx={innerWidth:1280,innerHeight:900,devicePixelRatio:2,compact:false,mobileLow:false,
   dprCap:1.5,economy:false,canMsaaBypass:false,isCoarse:()=>false,lowMobileHardware:false,
   dprGovernor,renderer:{capabilities:{isWebGL2:true}},navigator:{},
   syncSurfaceSize:(dpr,options)=>sizeCalls.push({dpr,options}),activeMsaaBypass:false,disposeFastPass(){disposals++;}};
 vm.runInNewContext(src.slice(start,end)+'\nthis.resize=resize;',ctx);
 ctx.innerWidth=390;ctx.innerHeight=844;ctx.resize();
 assert.equal(dprGovernor.policy.cap,2);
 assert.equal(ctx.canMsaaBypass,true);
 assert.equal(sizeCalls.at(-1).options.force,true);
 ctx.innerWidth=1280;ctx.innerHeight=900;ctx.resize();
 assert.equal(dprGovernor.policy.cap,1.5);
 assert.equal(ctx.canMsaaBypass,false);
 assert.equal(sizeCalls.at(-1).options.force,true);
 assert.equal(disposals,1);
});

test('restoring a WebGL context frees the old fast-pass target, material and quad exactly once',()=>{
 const src=fs.readFileSync(new URL('../src/stage3d.js',import.meta.url),'utf8');
 const start=src.indexOf('  const onContextRestored =');
 const end=src.indexOf('  canvas.addEventListener',start);
 const helperStart=src.indexOf('  function disposeFastPass()');
 const helperEnd=helperStart>=0?src.indexOf('  const hasNativeAntialias',helperStart):-1;
 const calls={target:0,material:0,geometry:0};
 const ctx={compiledWorlds:new Set(['aurora']),panorama:{invalidate(){}},
   fastTarget:{dispose(){calls.target++;}},fastPassMat:{dispose(){calls.material++;}},
   fastPassGeometry:{dispose(){calls.geometry++;}},fastPassScene:{},fastPassCam:{},
   forceRender:false,worlds:{},currentName:'aurora'};
 vm.runInNewContext((helperStart>=0?src.slice(helperStart,helperEnd):'')+src.slice(start,end)+'\nthis.restore=onContextRestored;',ctx);
 ctx.restore();
 ctx.restore();
 assert.deepEqual(calls,{target:1,material:1,geometry:1});
 assert.equal(ctx.fastTarget,null);
 assert.equal(ctx.fastPassMat,null);
 assert.equal(ctx.fastPassGeometry,null);
 assert.equal(ctx.fastPassScene,null);
 assert.equal(ctx.fastPassCam,null);
});

test('hybrid device pointer quality follows active media query rather than mere touch capability',()=>{
 const source=fs.readFileSync(new URL('../src/stage-host.js',import.meta.url),'utf8');
 const start=source.indexOf('const hasCoarsePointer =');
 const end=source.indexOf('const viewport =',start);
 let coarse=false;
 const ctx={window:{ontouchstart:null},globalThis:{matchMedia:()=>({matches:coarse})}};
 vm.runInNewContext(source.slice(start,end)+'\nthis.coarse=hasCoarsePointer;',ctx);
 assert.equal(ctx.coarse(),false);
 coarse=true;assert.equal(ctx.coarse(),true);
 ctx.globalThis.matchMedia=undefined;assert.equal(ctx.coarse(),true);
});
test('worker updates viewport mode on pointer capability change without a geometric resize',()=>{
 const source=fs.readFileSync(new URL('../src/stage-worker.js',import.meta.url),'utf8');
 const start=source.indexOf('function updateView(');
 const end=source.indexOf('postMessage({ phase:',start);
 const events=[],ctx={view:null,self:{dispatchEvent:e=>events.push(e.type)},Event};
 vm.runInNewContext(source.slice(start,end)+'\nthis.update=updateView;',ctx);
 const base={width:1280,height:900,dpr:2,hidden:false,reduced:false};
 ctx.update({...base,coarse:false});
 ctx.update({...base,coarse:true});
 ctx.update({...base,coarse:true});
 ctx.update({...base,coarse:false});
 assert.deepEqual(events,['resize','resize']);
 assert.equal(ctx.self.coarsePointer,false);
});
