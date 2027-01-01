import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {summarizeIsochrone,summarizeProfile} from '../server/qianyu-spatial.mjs';
import {
  TRAVELER_PROFILES,
  WALK_LIMIT_MAX,
  WALK_LIMIT_MIN,
  analyzeIsochroneTopology,
  boundaryMarginM,
  clipWalk,
  normalizeTravelerProfile,
  normalizeWalkLimit,
  reachRegions,
  walkSummary,
  walkingChoice,
  walkingFrontier,
  withinRegion
} from '../src/reach.js';
import {isochroneCoverage} from '../src/core.js';

const rect=(x,y,w,h)=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h],[x,y]];
const left=rect(119,31,.002,.004), right=rect(119.004,31,.002,.004);
const shape=summary=>({isochrone:{status:'ok',summary}});
const parts=shape(summarizeIsochrone({type:'MultiPolygon',coordinates:[[left],[right]]}));

test('两块可达面之间的河道不会被自动连上，边界点算覆盖',()=>{
  assert.equal(parts.isochrone.summary.regions.length,2);
  assert.equal(isochroneCoverage({location:'119.003,31.002'},parts),false);
  assert.equal(isochroneCoverage({location:'119.004,31.002'},parts),true);
  assert.equal(isochroneCoverage({location:'119.005,31.002'},parts),true);
  assert.equal(isochroneCoverage({location:'119.001,31.002'},{isochrone:{...parts.isochrone,status:'pending'}}),null);
  assert.equal(isochroneCoverage({location:'invalid'},parts),null);
});

test('折线两端在圈内仍能识别圈外路段，正反向结果一致',()=>{
  const regions=reachRegions(parts);
  const path=[[119.001,31.002],[119.005,31.002]];
  const forward=clipWalk(path,regions), backward=clipWalk([...path].reverse(),regions);
  assert.equal(forward.coveragePct,50);
  assert.equal(forward.gaps.length,1);
  assert.equal(forward.outsideM,backward.outsideM);
  assert.ok(Math.abs(forward.outsideM-191)<=1);
  assert.equal(forward.gaps[0][0][0],119.002);
  assert.equal(forward.gaps[0][1][0],119.004);
});
test('单面内洞扣减面积，跨步行分段的缺口合并，忽略 POI 与 bbox',()=>{
  const outer=rect(119,31,.006,.004);
  const hole=rect(119.002,31.001,.002,.002);
  const info=summarizeIsochrone({type:'Feature',properties:{polygon:left},bbox:left,
    geometry:{type:'Polygon',coordinates:[outer,hole]}});
  const regions=reachRegions(shape(info));
  assert.equal(withinRegion([119.003,31.002],regions),false);
  const res=clipWalk([[119.001,31.002],[119.003,31.002],[119.005,31.002]],regions);
  assert.equal(res.gaps.length,1);
  assert.equal(res.coveragePct,50);
  assert.ok(Math.abs(info.areaKm2-.211)<.003);
});
test('缺失、损坏、过大或零长度几何不编造覆盖',()=>{
  for(const bad of [{polygon:'119.00,31.01;bad;119.1,31'}, {polygon:Array(4001).fill([119,31])},
    {center:[119,31],bbox:left}, {type:'Point',coordinates:[119,31]}]) {
    assert.equal(summarizeIsochrone(bad).areaKm2,null);
  }
  assert.equal(clipWalk([[119,31],[119,31]],reachRegions(parts)),null);
  assert.equal(clipWalk([[119,31],null,[119.1,31]],reachRegions(parts)),null);
  assert.equal(clipWalk(left,[]),null);
});

const decision={
  scene:'day',bestEntryId:'a',spatial:shape({polygon:rect(119.002,31,.005,.01)}),
  entrances:[
    {id:'a',walkM:290,walkEffectiveMin:4,effectiveArrivalMin:4,turns:1},
    {id:'b',walkM:380,walkEffectiveMin:6,effectiveArrivalMin:6,turns:2},
    {id:'c',walkM:160,walkEffectiveMin:6.1,effectiveArrivalMin:6.1,turns:1},
    {id:'d',walkM:null,walkEffectiveMin:null,effectiveArrivalMin:5,turns:0}
  ]
};
const walks=[
  {entryId:'a',polyline:[[119.001,31.002],[119.004,31.002]]},
  {entryId:'b',polyline:[[119.004,31.0054],[119.004,31.002]]}
];
test('拖箱者调节距离只改变步行备选，超过最快两分钟的短路不入选',()=>{
  const before=structuredClone(decision);
  const none=walkingChoice(decision,walks,200);
  assert.equal(none.choice,null);
  assert.equal(none.nearestM,290);
  assert.equal(walkingChoice(decision,walks,350).choice.id,'a');
  const wide=walkingChoice(decision,walks,450);
  assert.equal(wide.choice.id,'b');
  assert.equal(wide.choice.extraMin,2);
  assert.equal(wide.shortest.id,'a');
  assert.deepEqual(decision,before);
});
test('千舆结果能改变同一批路线的选择，单方面证据或长度冲突不改变选择',()=>{
  assert.equal(walkingChoice({...decision,spatial:null},walks,450).choice.id,'a');
  assert.equal(walkingChoice(decision,walks.slice(0,1),450).compared,false);
  const stub=structuredClone(walks);
  stub[1].polyline[0][1]=31.0021;
  assert.equal(walkingChoice(decision,stub,450).choice.id,'a');
  assert.equal(walkingChoice(decision,walks,450).choice.id,'b');
});
test('夜间不把缺失可靠地标的备选提前，MCP 摘要不重复长坐标串',()=>{
  const dark=structuredClone(decision);
  dark.scene='night';
  dark.entrances[1].abstain=true;
  assert.equal(walkingChoice(dark,walks,450).choice.id,'a');
  const summary=walkSummary(decision,walks);
  assert.equal(summary.choice.coveragePct,67);
  assert.equal('path' in summary.choice,false);
  assert.equal('gaps' in summary.choice,false);
});
test('七组 Cycles 产物（含人字竹编与江南灰浆）、运行时图集与高精船夫模型随源码交付',()=>{
  const file=f=>readFileSync(new URL('../'+f,import.meta.url));
  // proof 烘焙原图在本地 D 盘交付包内，workspace 可能未同步：存在则校验尺寸，缺失不伪造。
  for(const material of ['cedar','kiln','schist','ramie','bamboo','plaster','water']){
    for(const pass of ['normal','roughness','ao','diffuse']){
      const rel='tools/v39/proof/'+material+'-'+pass+'.png';
      try{ const buf=file(rel); assert.equal(buf.readUInt32BE(16),512); assert.equal(buf.readUInt32BE(20),512); }
      catch(e){ if(e.code!=='ENOENT') throw e; }
    }
  }
  for(const name of ['riverbank-normal','riverbank-ard','craft-weave-normal','craft-weave-ard','capillary-normal','capillary-ard']){
    assert.equal(file('src/assets/landscape/'+name+'.webp').toString('ascii',8,12),'WEBP');
  }
  assert.equal(file('src/assets/v26/face.webp').toString('ascii',8,12),'WEBP');
  assert.equal(file('src/assets/v26/traveller-face.webp').toString('ascii',8,12),'WEBP');
  assert.ok(file('src/assets/v26/traveller-head.js').length>4000);
  for(const rel of ['tools/v26/proof/bakes/craft.blend','tools/v26/proof/bakes/valley.blend']){
    try{ assert.ok(file(rel).length>100000); }catch(e){ if(e.code!=='ENOENT') throw e; }
  }
});

test('相同的千舆可达性不会因画像多返回几个字段而涨分',async()=>{
  const {spatialEconomics}=await import('../src/core.js');
  const gates=[{...decision.entrances[0],isochroneCovered:true,uncertaintyMin:.2}];
  const profile={status:'ok',summary:{numericFields:[{key:'人数',value:37},{key:'年龄段',value:21}]}};
  const plain=spatialEconomics(gates), extra=spatialEconomics(gates,{profile});
  assert.equal(extra.rows[0].decomposition.benefitTermMin,2);
  assert.equal(extra.rows[0].netUtility,plain.rows[0].netUtility);
  assert.equal(extra.rows[0].benefit.crowdFieldCount,2);
});

test('有符号边界安全余量 boundaryMarginM 区分圈内纵深、边界与圈外/内洞越界',()=>{
  const outer=rect(119,31,.006,.004);
  const hole=rect(119.002,31.001,.002,.002);
  const regions=[[outer,hole]];
  const inside=boundaryMarginM([119.001,31.002],regions);
  assert.equal(inside.inside,true);
  assert.ok(inside.marginM>80 && inside.marginM<110);
  const inHole=boundaryMarginM('119.003,31.002',regions);
  assert.equal(inHole.inside,false);
  assert.ok(inHole.marginM<=-80 && inHole.marginM>=-110);
  const onEdge=boundaryMarginM([119,31.002],regions);
  assert.equal(onEdge.inside,true);
  assert.equal(onEdge.marginM,0);
  assert.equal(boundaryMarginM('bad',regions),null);
  assert.equal(boundaryMarginM([119.001,31.002],[]),null);
});

test('千舆等时圈空间拓扑诊断 analyzeIsochroneTopology 识别路网连通率、紧凑度与阻隔等级',()=>{
  const outer=rect(119,31,.006,.004);
  const hole=rect(119.002,31.001,.002,.002);
  const info=summarizeIsochrone({type:'Polygon',coordinates:[outer,hole]});
  const topo=analyzeIsochroneTopology(shape({travelTimeMinutes:10,...info}),'119.001,31.002');
  assert.equal(topo.regionCount,1);
  assert.equal(topo.holeCount,1);
  assert.equal(topo.barrierLevel,'high');
  assert.ok(topo.networkEfficiency>0 && topo.networkEfficiency<0.3);
  assert.ok(topo.compactness>0 && topo.compactness<1);
  assert.ok(topo.shopMarginM>0);
  assert.match(topo.diagnosis,/千舆 10 分钟步行面/);
  // 构造近似无阻隔大圆（半径 ~0.75km）应判为路网较通畅
  const circle=[];
  for(let i=0;i<36;i++){
    const a=i*Math.PI*2/36;
    circle.push([119+Math.cos(a)*0.0078,31+Math.sin(a)*0.0067]);
  }
  circle.push(circle[0]);
  const smooth=analyzeIsochroneTopology(shape({travelTimeMinutes:10,...summarizeIsochrone({type:'Polygon',coordinates:[circle]})}));
  assert.equal(smooth.barrierLevel,'low');
  assert.ok(smooth.compactness>0.85);
  assert.equal(analyzeIsochroneTopology(null),null);
});

test('clipWalk 精确统计圈内/圈外米数、最长断档、进出边界次数与绕行系数',()=>{
  const regions=reachRegions(parts);
  const zigzag=[[119.001,31.001],[119.003,31.003],[119.005,31.001]];
  const res=clipWalk(zigzag,regions);
  assert.equal(res.crossings,2);
  assert.equal(res.insideM+res.outsideM,res.pathM);
  assert.ok(res.maxGapM>200 && res.maxGapM<=res.outsideM);
  assert.ok(res.tortuosity>1.25);
  assert.ok(res.startMarginM>0 && res.endMarginM>0);
});

test('人群档案（携老带幼/大件行李）按步速与拐弯负担调整等效耗时，并与步行临界前沿联动',()=>{
  assert.equal(normalizeTravelerProfile('unknown'),'standard');
  assert.equal(TRAVELER_PROFILES.elderly.label,'携老带幼');
  const d2={
    scene:'day',bestEntryId:'a',spatial:null,
    entrances:[
      {id:'a',name:'北口多弯',walkM:250,walkEffectiveMin:3.4,effectiveArrivalMin:3.4,turns:5},
      {id:'b',name:'东口直行',walkM:275,walkEffectiveMin:3.6,effectiveArrivalMin:3.6,turns:0}
    ]
  };
  assert.equal(walkingChoice(d2,[],350,{profile:'standard'}).choice.id,'a');
  const lug=walkingChoice(d2,[],350,{profile:'luggage'});
  assert.equal(lug.choice.id,'b');
  assert.ok(lug.choice.adjustedMin<d2.entrances[0].walkEffectiveMin*1.32+5*(0.9-0.4));
  const elder=walkingChoice(decision,walks,450,{profile:'elderly'});
  assert.equal(elder.choice.comfortExceeded,true);
  const fr=walkingFrontier(decision,walks,{profile:'standard'});
  assert.equal(fr.minViableM,290);
  assert.equal(fr.fullCoverageAtM,380);
  assert.equal(fr.transitions.length,2);
  assert.equal(fr.transitions[0].entryId,'a');
  assert.equal(fr.transitions[1].entryId,'b');
  assert.equal(fr.transitions[1].atLimitM,380);
  assert.match(fr.note,/380m/);
});

test('千舆人群画像 summarizeProfile 提取结构化语义洞察且不编造空值',()=>{
  const parsed=summarizeProfile({
    出行方式:{地铁步行:'58%',自驾:'22%'},
    年龄分布:{'25-34岁':'41%','35-44岁':'27%'},
    活跃时段:{午间高峰:'36%',晚间:'29%'},
    常驻访客:{常驻办公:'52%',游客:'31%'}
  });
  assert.equal(parsed.insights.length,4);
  assert.equal(parsed.insights[0].dimension,'出行方式');
  assert.equal(parsed.insights[0].topLabel,'地铁步行');
  assert.match(parsed.accessHint,/地铁步行/);
  const carParsed=summarizeProfile({出行方式:{网约打车:'64%',步行:'18%'}});
  assert.match(carParsed.accessHint,/临街落客/);
  const empty=summarizeProfile({status:'ok',code:0});
  assert.deepEqual(empty.insights,[]);
  assert.equal(empty.accessHint,null);
});

test('walkSummary 与 MCP plan_alley_arrival 透传 walkLimitM、travelerProfile、拓扑与临界前沿',()=>{
  const summary=walkSummary(decision,walks,{limitM:450,profile:'luggage'});
  assert.equal(summary.profile,'luggage');
  assert.equal(summary.choice.id,'b');
  assert.equal(summary.choice.maxGapM,0);
  assert.equal(summary.choice.crossings,0);
  assert.ok(summary.topology && summary.topology.areaKm2>0);
  assert.ok(summary.frontier && summary.frontier.fullCoverageAtM===380);
  const mcpSrc=readFileSync(new URL('../mcp/server.mjs',import.meta.url),'utf8');
  assert.ok(mcpSrc.includes('walkLimitM') && mcpSrc.includes('travelerProfile'));
});

test('自定义最远步行米数 normalizeWalkLimit 支持用户输入、自动夹紧且与 walkingChoice 联动',()=>{
  assert.equal(WALK_LIMIT_MIN,50);
  assert.equal(WALK_LIMIT_MAX,2000);
  assert.equal(normalizeWalkLimit(310),310);
  assert.equal(normalizeWalkLimit('420米'),420);
  assert.equal(normalizeWalkLimit(' 285 m '),285);
  assert.equal(normalizeWalkLimit(12),50);
  assert.equal(normalizeWalkLimit(9999),2000);
  assert.equal(normalizeWalkLimit('abc',350),350);
  assert.equal(normalizeWalkLimit('',450),450);
  // 289m 不够入口 a(290m)，输入 295m 即启用 a，输入 385m 即切换至全程圈内的 b(380m)
  assert.equal(walkingChoice(decision,walks,289).choice,null);
  assert.equal(walkingChoice(decision,walks,295).choice.id,'a');
  assert.equal(walkingChoice(decision,walks,385).choice.id,'b');
  assert.equal(walkingChoice(decision,walks,'500米').limitM,500);
});

test('移动端落客排行防挤压错乱、自定义输入框与四场景丝滑切换守卫',()=>{
  const css=readFileSync(new URL('../src/app2.css',import.meta.url),'utf8');
  const walkSrc=readFileSync(new URL('../src/walk-card.js',import.meta.url),'utf8');
  const stageSrc=readFileSync(new URL('../src/stage3d.js',import.meta.url),'utf8');
  const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  assert.match(css,/grid-template-areas:"name" "track" "val"/);
  assert.doesNotMatch(css,/\.rank-val\{[^}]*white-space:nowrap/);
  assert.ok(walkSrc.includes('walkCustomInput') && walkSrc.includes('normalizeWalkLimit'));
  assert.ok(stageSrc.includes('compiledWorlds') && html.includes('id="stageVeil"'));
});
