import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { probeCacheKey } from '../src/instant.js';
const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const section = (start, end) => src.slice(src.indexOf(start), src.indexOf(end, src.indexOf(start)));
const defer = () => { let resolve; const promise = new Promise(r => resolve = r); return { promise, resolve }; };
const tick = () => new Promise(resolve => setImmediate(resolve));
function fakeElement() {
  return { value:'', hidden:true, events:{}, setAttribute(){}, replaceChildren(...children){this.children=children},
    appendChild(){}, addEventListener(name, fn){(this.events[name]??=[]).push(fn)}, fire(name, ev={}){for(const fn of this.events[name]||[])fn(ev)} };
}
function suggestions() {
  const kw=fakeElement(), city=fakeElement(), box=fakeElement(), timers=new Map(), requests=[];
  let id=0;
  const context={ $:n=>({kw,city,kwSuggestions:box}[n]), document:{createElement:fakeElement},
    setTimeout:fn=>{timers.set(++id,fn);return id}, clearTimeout:i=>timers.delete(i),
    fetch:(url, options)=>{const d=defer();requests.push({url,options,...d});return d.promise},
    runProbe(){}, AbortController, encodeURIComponent };
  const start=src.indexOf('    (() => {',src.indexOf('// 搜索联想'));
  const end=src.indexOf('    for (const id', start);
  runInNewContext(src.slice(start,end),context);
  return {kw,city,box,requests,runTimers(){for(const [id,fn] of [...timers]){timers.delete(id);fn()}}};
}
const response=(tips)=>({ok:true,json:async()=>({tips})});
test('clearing search invalidates the request immediately',async()=>{
  const h=suggestions(); h.kw.value='old';h.kw.fire('input');h.runTimers();
  h.kw.value='';h.kw.fire('input');
  h.requests[0].resolve(response([{name:'old'}]));await tick();
  assert.equal(h.box.hidden,true);
});
test('editing a search invalidates outstanding suggestions before debounce fires',async()=>{
  const h=suggestions(); h.kw.value='old';h.kw.fire('input');h.runTimers();
  h.kw.value='new';h.kw.fire('input');
  h.requests[0].resolve(response([{name:'old'}]));await tick();
  assert.equal(h.box.hidden,true);
});
test('editing city invalidates old-city suggestions',async()=>{
  const h=suggestions(); h.kw.value='shop';h.city.value='A';h.kw.fire('input');h.runTimers();
  h.city.value='B';h.city.fire('input');
  h.requests[0].resolve(response([{name:'old-city'}]));await tick();
  assert.equal(h.box.hidden,true);
  h.runTimers(); assert.match(h.requests[1].url,/city=B$/);
});
test('ArrowUp initially selects last suggestion',async()=>{
  const h=suggestions();h.kw.value='shop';h.kw.fire('input');h.runTimers();
  h.requests[0].resolve(response([{name:'a'},{name:'b'},{name:'c'}])); await tick();
  h.kw.fire('keydown',{key:'ArrowUp',preventDefault(){}});
  assert.equal(h.box.children[2].className,'suggest-item active');
});
test('keyboard click following a pointer click is not suppressed',()=>{
  let times=0,t=1000;
  const el=fakeElement(), context={performance:{now:()=>t},yieldFx(){},weatherSound:{unlock(){}}};
  runInNewContext(section('    function onInstant(', '    const recoverAudio =')+'\nonInstant(globalThis.el,()=>globalThis.bump());',{...context,el,bump:()=>times++});
  el.fire('pointerdown',{pointerType:'mouse',button:0});t+=10;
  el.fire('click',{detail:1,preventDefault(){}});t+=10;
  el.fire('click',{detail:0,preventDefault(){}});
  assert.equal(times,2);
});
test('ordinary fields containing delimiters do not collide',()=>{
  assert.notEqual(probeCacheKey({city:'a|b',keyword:'c',scene:'day',world:'w'}),probeCacheKey({city:'a',keyword:'b|c',scene:'day',world:'w'}));
});

test('a second cached view joins the running refresh without losing its result',async()=>{
  const d=defer(), shown=[];
  const context={viewSeq:1,refreshingKeys:new Map(),AbortController,trackBackground:()=>()=>{},
    fetchProbe:()=>d.promise,decisionFingerprint:()=>'',showProbe:p=>shown.push(p),setStatus(){},state:{}};
  runInNewContext(section('    function refreshInBackground(', '    // 预探：')+'\nthis.refresh=refreshInBackground;',context);
  context.refresh('key','shop','city','day','world',1,'');
  context.viewSeq=2;
  context.refresh('key','shop','city','day','world',2,'');
  const result={shop:{name:'fresh'}};
  d.resolve(result);await tick();
  assert.deepEqual(shown,[result]);
});
function pollHarness() {
  const requests=[], timers=[], drawn=[];
  const context={state:{}, fetch:()=>{const d=defer();requests.push(d);return d.promise},
    renderPanel(){},drawMap:owner=>drawn.push(owner),switchScene(){},setStatus(){},
    setTimeout:fn=>{timers.push(fn);return timers.length},clearTimeout(){},encodeURIComponent};
  const start=src.indexOf('    // 续查有界');
  const end=src.indexOf('    function buildHeaders()',start);
  runInNewContext(src.slice(start,end)+'\nthis.poll=pollSpatial;',context);
  const owner=id=>({decision:{spatial:{isochrone:{taskId:id,taskType:'ISOCHRONE',status:'pending'}}}});
  return {context,requests,timers,drawn,owner};
}
test('a pending poll on the old shop does not block the new shop',async()=>{
  const h=pollHarness(),first=h.owner('old'),second=h.owner('new');
  h.context.state.probeData=first;
  const a=h.context.poll([first.decision.spatial.isochrone],0);
  h.context.state.probeData=second;
  const b=h.context.poll([second.decision.spatial.isochrone],0);
  assert.equal(h.requests.length,2);
  h.requests[0].resolve({ok:true,json:async()=>({status:'ok'})});
  h.requests[1].resolve({ok:true,json:async()=>({status:'pending',percent:42})});
  await Promise.all([a,b]);
  assert.equal(first.decision.spatial.isochrone.status,'pending');
  assert.equal(second.decision.spatial.isochrone.percent,42);
  assert.deepEqual(h.drawn,[second]);
});
test('a temporary HTTP failure retains task status and schedules another poll',async()=>{
  const h=pollHarness(),owner=h.owner('one');h.context.state.probeData=owner;
  const p=h.context.poll([owner.decision.spatial.isochrone],0);
  h.requests[0].resolve({ok:false,json:async()=>({error:{message:'temporary'}})});
  await p;
  assert.equal(owner.decision.spatial.isochrone.status,'pending');
  assert.equal(h.timers.length,1);
});
test('a provider terminal task status stops retrying',async()=>{
  const h=pollHarness(),owner=h.owner('one');h.context.state.probeData=owner;
  const p=h.context.poll([owner.decision.spatial.isochrone],0);
  h.requests[0].resolve({ok:true,json:async()=>({status:'task_failed'})});
  await p;
  assert.equal(owner.decision.spatial.isochrone.status,'task_failed');
  assert.equal(h.timers.length,0);
});

test('twenty searches resolved backwards retain only the newest results',async()=>{
  const h=suggestions();
  for(let n=0;n<20;n++) {h.kw.value='query'+n;h.kw.fire('input');h.runTimers()}
  assert.equal(h.requests.length,20);
  for(let n=19;n>=0;n--) {h.requests[n].resolve(response([{name:'answer'+n}]));await tick()}
  assert.equal(h.box.hidden,false);
  assert.equal(h.box.children[0].textContent,'answer19');
});
test('empty results and temporary request failure allow the next search to recover',async()=>{
  const h=suggestions();
  h.kw.value='empty';h.kw.fire('input');h.runTimers();
  h.requests[0].resolve(response([]));await tick();assert.equal(h.box.hidden,true);
  h.kw.value='error';h.kw.fire('input');h.runTimers();
  h.requests[1].resolve({ok:false,json:async()=>({error:{message:'timeout'}})});await tick();
  assert.equal(h.box.hidden,true);
  h.kw.value='recover';h.kw.fire('input');h.runTimers();
  h.requests[2].resolve(response([{name:'recovered'}]));await tick();
  assert.equal(h.box.children[0].textContent,'recovered');
});
test('closing suggestions on blur prevents late response reopening',async()=>{
  const h=suggestions();h.kw.value='old';h.kw.fire('input');h.runTimers();
  h.kw.fire('blur');h.runTimers();
  h.requests[0].resolve(response([{name:'old'}]));await tick();
  assert.equal(h.box.hidden,true);
});
test('duplicate pending polls for the same shop coalesce',async()=>{
  const h=pollHarness(),owner=h.owner('one');h.context.state.probeData=owner;
  const p=h.context.poll([owner.decision.spatial.isochrone],0);
  const repeats=Array.from({length:20},()=>h.context.poll([owner.decision.spatial.isochrone],0));
  assert.equal(h.requests.length,1);
  h.requests[0].resolve({ok:true,json:async()=>({status:'pending',percent:20})});
  await Promise.all([p,...repeats]);assert.equal(h.timers.length,1);
});
test('a burst of twenty distinct shop owners only updates the last owner',async()=>{
  const h=pollHarness(),owners=Array.from({length:20},(_,j)=>h.owner('shop'+j));
  const promises=[];
  for(const owner of owners){h.context.state.probeData=owner;promises.push(h.context.poll([owner.decision.spatial.isochrone],0))}
  assert.equal(h.requests.length,20);
  for(const request of h.requests.slice().reverse())request.resolve({ok:true,json:async()=>({status:'pending',percent:50})});
  await Promise.all(promises);
  assert.equal(h.drawn.length,1);assert.equal(h.drawn[0],owners.at(-1));
});
