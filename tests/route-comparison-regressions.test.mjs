import test from 'node:test';
import assert from 'node:assert/strict';
import { decide, validateDecision, crossTurn, buildDualNavigationUris } from '../src/core.js';
import { walkingChoice, walkingFrontier } from '../src/reach.js';
const raw=(o={})=>({id:'a',name:'A',location:'119,31',walkMin:2,walkM:100,driveTested:true,driveMin:5,driveM:300,landmarks:[],corners:[],...o});
const gate=(o={})=>({id:'a',name:'A',walkM:100,walkEffectiveMin:2,effectiveArrivalMin:2,...o});
const plan=(entries,scene='day')=>({scene,entrances:entries});
const navOrigin=u=>new URL(u).searchParams.get('from').split(',').slice(0,2).join(',');
test('all unavailable routes yield a validated no-entry state',()=>{
  const entries=[raw({walkMin:null,driveTested:false}),raw({id:'b',walkMin:null,driveTested:true,driveMin:null})];
  const d=decide(entries);
  assert.equal(d.strategy,'NO_VALID_ENTRY');
  assert.equal(validateDecision(d,entries).ok,true);
});
test('a no-entry state is not valid if a measured entry exists',()=>{
  const d=decide([raw({walkMin:null,driveTested:false})]);
  assert.equal(validateDecision(d,[raw()]).ok,false);
});
test('a no-route result may not include a fabricated selection or card',()=>{
  const entries=[raw({walkMin:null,driveTested:false})];
  const empty=decide(entries);
  assert.equal(validateDecision({...empty,bestEntryId:'a'},entries).ok,false);
  assert.equal(validateDecision({...empty,card:'推荐入口 A'},entries).ok,false);
});
test('a single gate uses two links, but they are explicitly not same-anchor comparisons',()=>{
  const a=raw();
  const result=buildDualNavigationUris({shopLocation:'119.001,31',entries:[a],best:a,strategy:'walk_entrance'});
  assert.notEqual(navOrigin(result.toDoor),navOrigin(result.toDropoff));
  assert.equal(result.comparable,false);
});
test('two distinct gates permit a common-anchor comparison',()=>{
  const a=raw(),b=raw({id:'b',location:'119.002,31'});
  const result=buildDualNavigationUris({shopLocation:'119.001,31',entries:[a,b],best:a});
  assert.equal(navOrigin(result.toDoor),navOrigin(result.toDropoff));
  assert.equal(result.comparable,true);
});
test('exact reverse direction is a pedestrian turnaround, not straight walking',()=>{
  assert.equal(crossTurn([119,31],[119.001,31],[119,31]),'折返');
  assert.equal(crossTurn([119,31],[119.001,31],[119.002,31]),'直行');
});
test('frontier omits unsupported upper bounds without changing the walking limit',()=>{
  const d=plan([gate({walkM:2500})]);
  const f=walkingFrontier(d,[]);
  assert.equal(f.transitions.length,0);
  assert.equal(f.minViableM,null);
  assert.match(f.note,/2000/);
  assert.equal(walkingChoice(d,[],2000).choice,null);
});
test('frontier begins at the smallest selectable limit with all reachable candidates',()=>{
  const d=plan([gate({walkM:25,walkEffectiveMin:2,effectiveArrivalMin:2}),gate({id:'b',walkM:40,walkEffectiveMin:1,effectiveArrivalMin:1})]);
  const f=walkingFrontier(d,[]);
  assert.equal(f.minViableM,50);
  assert.equal(f.transitions.length,1);
  assert.equal(f.transitions[0].entryId,'b');
});
test('a later faster standard walking choice does not claim to be the first viable distance',()=>{
  const d=plan([gate({walkM:100,walkEffectiveMin:3,effectiveArrivalMin:3}),gate({id:'b',walkM:200,walkEffectiveMin:2,effectiveArrivalMin:2})]);
  const f=walkingFrontier(d,[]);
  assert.equal(f.transitions.length,2);
  assert.doesNotMatch(f.transitions[1].reason,/最短可行/);
  assert.match(f.transitions[1].reason,/耗时/);
});
test('night comparisons exclude abstained candidates from both baseline and eligible choices',()=>{
  const d=plan([gate({walkEffectiveMin:1,effectiveArrivalMin:1,abstain:true}),gate({id:'b',walkEffectiveMin:4,effectiveArrivalMin:4,abstain:false}),gate({id:'c',walkEffectiveMin:7,effectiveArrivalMin:7,abstain:false})],'night');
  const p=walkingChoice(d,[],350);
  assert.equal(p.fastest,4);
  assert.equal(p.choice.id,'b');
  assert.equal(p.eligible,1);
});

test('the night comparison leaves the 2-minute maximum and the existing daytime baseline intact',()=>{
  const entries=[gate({walkEffectiveMin:1,effectiveArrivalMin:1,abstain:true}),gate({id:'b',walkEffectiveMin:4,effectiveArrivalMin:4,abstain:false}),gate({id:'c',walkEffectiveMin:7,effectiveArrivalMin:7,abstain:false})];
  const d=walkingChoice(plan(entries),[],350);
  assert.equal(d.fastest,1);
  assert.equal(d.choice.id,'a');
  assert.equal(d.eligible,1);
});
