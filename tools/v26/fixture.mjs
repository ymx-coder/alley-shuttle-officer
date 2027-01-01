// Offline UI regression fixture. Never used by the app or its API.
import {decide,counterfactualMatrix,validateDecision} from '../../src/core.js';
const entries = [
  {id:'A',name:'样例北门',lng:119.95,lat:31.77,directionLabel:'北'},
  {id:'B',name:'样例东门',lng:119.951,lat:31.771,directionLabel:'东'}
].map((p,i)=>({
  ...p, category:'测试入口',location:p.lng+','+p.lat,azimuth:i*90,walkMin:4+i,walkM:320+i*70,
  driveTested:true,driveMin:9-i,driveM:1500,detourM:600,tmcsCongestedM:i*200,tmcsUnknownM:0,
  pedestrianSnapped:false,snapDistM:0,snapWalkMin:0,corners:[],
  landmarks:[{id:p.id+'-lm',name:'测试便利店',type:'便利店',typecode:'060200',distToCornerM:12,side:'左侧',cornerIndex:0,turn:'左转'}]
}));
const shop={name:'常州面馆（离线验收样例）',address:'模拟数据',location:'119.952,31.772',lng:119.952,lat:31.772};
const spatial={isochrone:{status:'ok',summary:{travelTimeMinutes:10,areaKm2:.17,pointCount:4,
  polygon:[[119.951,31.769],[119.954,31.769],[119.954,31.773],[119.951,31.773]]}}};
const routes={walking:entries.map(e=>({entryId:e.id,polyline:[[e.lng,e.lat],...(e.id==='B'?[[119.9533,31.7707]]:[]),[shop.lng,shop.lat]]}))};
const sample={};
for(const scene of ['day','cloudy','night','rain','snow']){
  for(const world of ['spaceship','landscape','tower','aurora']){
    const decision=decide(entries,scene,null,{world,spatial});
    decision.spatial=spatial;
    decision.validation=validateDecision(decision,entries);
    decision.counterfactuals=counterfactualMatrix(entries,scene,null,world);
    sample[world+scene]={shop,entries,routes,decision,evidence:{validation:decision.validation,scene,world,totalLatencyMs:0,ledger:[],qianyuUsed:false},apiCalls:0};
  }
}
process.stdout.write(JSON.stringify(sample));
