import { buildNavigationUri } from './core.js';
import {
  TRAVELER_PROFILES,
  WALK_LIMIT_MAX,
  WALK_LIMIT_MIN,
  normalizeWalkLimit,
  reachRegions,
  walkingChoice,
  walkingFrontier
} from './reach.js';

function node(tag, text, className) {
  const el=document.createElement(tag);
  el.textContent=text;
  if(className) el.className=className;
  return el;
}

const PRESET_METRES = [200, 350, 450];

// The alternative is explicitly a walking segment. The top card and its
// navigation destination are never silently switched to the alternative.
export function createWalkCard(el, redraw, focus) {
  const title=node('h3','下车后，最多走多远？');
  const buttons=node('div','','walk-limits');
  buttons.setAttribute('role','group');
  buttons.setAttribute('aria-label','从入口步行到店的距离上限');
  const customRow=node('div','','walk-custom');
  const customLabel=node('label','自定义上限','walk-custom-label');
  customLabel.htmlFor='walkCustomInput';
  const customWrap=node('span','','walk-custom-wrap');
  const customInput=document.createElement('input');
  customInput.id='walkCustomInput';
  customInput.type='number';
  customInput.inputMode='numeric';
  customInput.min=String(WALK_LIMIT_MIN);
  customInput.max=String(WALK_LIMIT_MAX);
  customInput.step='10';
  customInput.value='350';
  customInput.placeholder=`${WALK_LIMIT_MIN}~${WALK_LIMIT_MAX}`;
  customInput.setAttribute('aria-label','自定义最远步行米数（50 到 2000 米）');
  const customUnit=node('span','米','walk-custom-unit');
  customWrap.append(customInput,customUnit);
  const customApply=node('button','应用','walk-apply');
  customApply.type='button';
  customRow.append(customLabel,customWrap,customApply);
  const customHint=node('p','','walk-custom-hint');
  customHint.hidden=true;

  const profiles=node('div','','walk-profiles');
  profiles.setAttribute('role','group');
  profiles.setAttribute('aria-label','真实出行画像（步速与转弯负担）');
  const report=node('div','','walk-report');
  report.setAttribute('aria-live','polite');
  const locate=node('button','在地图看步行段','walk-focus');
  locate.type='button';
  locate.addEventListener('click',focus);
  let limit=350, profile='standard', current, choice, inputTimer=0;

  function applyLimit(nextRaw, { showClamp = true } = {}) {
    const rawStr=String(nextRaw??'').replace(/[米mM\s,，]/g,'').trim();
    const rawNum=rawStr==='' ? NaN : Number(rawStr);
    const next=normalizeWalkLimit(rawStr, limit);
    if (showClamp && Number.isFinite(rawNum) && rawNum > 0 && Math.round(rawNum) !== next) {
      customHint.textContent=`自定义步距支持 ${WALK_LIMIT_MIN}~${WALK_LIMIT_MAX} 米，已自动调整为 ${next} 米。`;
      customHint.hidden=false;
    } else if (showClamp && rawStr !== '' && (!Number.isFinite(rawNum) || rawNum <= 0)) {
      customHint.textContent=`请输入 ${WALK_LIMIT_MIN}~${WALK_LIMIT_MAX} 之间的有效米数，当前保持 ${limit} 米。`;
      customHint.hidden=false;
    } else {
      customHint.hidden=true;
    }
    customInput.value=String(next);
    if (limit===next) {
      customRow.classList.toggle('custom-active', !PRESET_METRES.includes(limit));
      return;
    }
    limit=next;
    if (!current) return;
    update(current);
    redraw(current);
  }

  for(const metres of PRESET_METRES) {
    const button=node('button',metres+' 米');
    button.type='button';
    button.dataset.metres=String(metres);
    button.addEventListener('click',()=>{
      clearTimeout(inputTimer);
      customHint.hidden=true;
      customInput.value=String(metres);
      if(!current || limit===metres) {
        if (current) update(current);
        return;
      }
      limit=metres;
      update(current);
      redraw(current);
    });
    buttons.append(button);
  }

  customApply.addEventListener('pointerdown',(e)=>{
    e.preventDefault();
  });
  customApply.addEventListener('click',()=>{
    clearTimeout(inputTimer);
    applyLimit(customInput.value, { showClamp: true });
    customInput.blur();
  });
  customInput.addEventListener('keydown',(e)=>{
    if(e.key==='Enter'){
      e.preventDefault();
      clearTimeout(inputTimer);
      applyLimit(customInput.value, { showClamp: true });
    }
  });
  customInput.addEventListener('input',()=>{
    clearTimeout(inputTimer);
    const val=customInput.value.trim();
    const num=Number(val);
    if(val==='' || !Number.isFinite(num) || num<WALK_LIMIT_MIN || num>WALK_LIMIT_MAX) return;
    inputTimer=setTimeout(()=>applyLimit(val, { showClamp: false }), 220);
  });
  customInput.addEventListener('blur',()=>{
    clearTimeout(inputTimer);
    if (customInput.value.trim() === String(limit)) return;
    applyLimit(customInput.value, { showClamp: true });
  });

  for(const prof of Object.values(TRAVELER_PROFILES)) {
    const button=node('button',prof.label);
    button.type='button';
    button.dataset.profile=prof.key;
    button.addEventListener('click',()=>{
      if(!current || profile===prof.key) return;
      profile=prof.key;
      update(current);
      redraw(current);
    });
    profiles.append(button);
  }
  const nav=node('a','用高德打开这段步行路线 ↗','walk-nav');
  nav.target='_blank';
  nav.rel='noopener noreferrer';
  el.append(title,buttons,customRow,customHint,profiles,report,locate,nav);
  function update(data) {
    current=data;
    const {decision,routes,shop}=data;
    el.hidden=!decision?.entrances?.length;
    choice=null;
    if(el.hidden) return;
    for(const b of buttons.children) b.setAttribute('aria-pressed',String(+b.dataset.metres===limit));
    for(const b of profiles.children) b.setAttribute('aria-pressed',String(b.dataset.profile===profile));
    if(document.activeElement!==customInput) customInput.value=String(limit);
    customRow.classList.toggle('custom-active', !PRESET_METRES.includes(limit));
    const opts={profile,shopLocation:shop?.location||null};
    const plan=walkingChoice(decision,routes?.walking,limit,opts);
    const frontier=walkingFrontier(decision,routes?.walking,opts);
    choice=plan.choice;
    locate.hidden=!choice?.path?.length || !window.AMap;
    nav.hidden=true;
    nav.removeAttribute('href');
    const gate=decision.entrances.find(e=>e.id===choice?.id);
    if(gate?.location && shop?.location) {
      try {
        nav.href=buildNavigationUri({from:gate.location,to:shop.location,mode:'walk',name:shop.name});
        nav.hidden=false;
      } catch { /* Missing coordinates leave the comparison usable. */ }
    }
    report.replaceChildren();
    const line=(text,kind='')=>report.append(node('p',text,kind));
    if(!choice) {
      line(!plan.measured?'没有可核实的步行路线':!plan.withinTime?
        '没有步行段通过时间和夜间地标检查':('最短也要走 '+plan.nearestM+' 米，超过上限 '+(plan.nearestM-limit)+' 米（当前上限 '+limit+' 米）'),'walk-head');
      if(frontier.transitions.length) line('步距翻转前沿：'+frontier.note,'walk-frontier');
      if(plan.topology) line(plan.topology.diagnosis,'walk-topo');
      line('保留上方原建议。这里仅比较入口到店的步行段，最多比最快方案多 2 分钟。','walk-note');
      return;
    }
    const timeText=profile==='standard'
      ? ('约 '+choice.minutes+' 分钟')
      : (plan.profile.label+'约 '+choice.adjustedMin+' 分钟（常速 '+choice.minutes+' 分）');
    line(choice.name+' · '+choice.walkM+' 米 · '+timeText+'（上限 '+limit+' 米）','walk-head');
    const turns=Number.isFinite(choice.turns)?choice.turns+' 次转弯，':'';
    const comfortNote=choice.comfortExceeded?('（超出'+plan.profile.label+'舒适建议 '+plan.profile.maxComfortM+'m）'):'';
    line(plan.eligible+' 个入口符合条件，'+turns+(choice.extraMin>0?
      '比最快方案多 '+choice.extraMin+' 分钟。':'与最快方案用时相同。')+comfortNote);
    if(choice.check) {
      const {coveragePct,outsideM,maxGapM,crossings,tortuosity}=choice.check;
      const iso=decision.spatial.isochrone.summary;
      const marginStr=choice.marginM!=null ? (' · 入口距圈边 '+(choice.marginM>=0?'+':'')+choice.marginM+'m') : '';
      const gapStr=outsideM ? ('，约 '+outsideM+' 米在圈外（最长连续出圈 '+maxGapM+'m，穿边 '+crossings+' 次）') : '（全程在可达面内）';
      const tortStr=tortuosity && tortuosity>1.05 ? (' · 路径曲折度 '+tortuosity+'×') : '';
      line('千舆 '+(iso.travelTimeMinutes??10)+' 分钟步行圈覆盖约 '+coveragePct+'%'+gapStr+marginStr+tortStr+'。','walk-source');
      if(plan.shortest.id!==choice.id) {
        line('相比'+plan.shortest.name+'，'+(choice.walkM===plan.shortest.walkM?'距离相同':'多走 '+(choice.walkM-plan.shortest.walkM)+' 米')+'，圈外路段减少约 '+
          (plan.shortest.check.outsideM-outsideM)+' 米。');
      } else if(plan.compared) line('优先选圈外路段短的入口，再按'+plan.profile.label+'代价比较距离与转弯。');
      else if(plan.eligible>1) line('部分路线缺少完整折线，本次只按距离和转弯比较。');
      line('圈外仍可能通行。覆盖按折线估算，公里数以高德规划为准。','walk-note');
    } else {
      const reason=choice.mismatch?'路线长度与规划不符':reachRegions(decision.spatial).length?
        '步行折线不足':decision.spatial?.isochrone?.status==='pending'?'千舆步行圈计算中':'暂无可用的千舆步行圈';
      line(reason+'，仅按'+plan.profile.label+'距离和转弯比较。','walk-note');
    }
    if(frontier.transitions.length) line('步距翻转前沿：'+frontier.note,'walk-frontier');
    if(plan.topology) line(plan.topology.diagnosis,'walk-topo');
    line('只比较入口到店的步行段，限最快方案加 2 分钟内。上方打车建议保持不变。','walk-note');
  }
  function draw(map, layers) {
    if(!choice?.path?.length) return;
    const drawLine=(path,color,width,z,group,style)=>{
      const line=new window.AMap.Polyline({path,strokeColor:color,strokeWeight:width,
        strokeOpacity:.93,lineCap:'round',lineJoin:'round',strokeStyle:style,zIndex:z});
      map.add(line);layers[group].push(line);
    };
    drawLine(choice.path,'#073e49',9,122,'walk','solid');
    drawLine(choice.path,'#66f7ec',5,123,'walk','solid');
    for(const gap of choice.check?.gaps||[]) drawLine(gap,'#ff8c39',6,124,'gaps','dashed');
  }
  function clear() {
    clearTimeout(inputTimer);
    customHint.hidden=true;
    current=null;
    choice=null;
    el.hidden=true;
    locate.hidden=true;
    nav.hidden=true;
    nav.removeAttribute('href');
    report.replaceChildren();
  }
  return {update,clear,draw,getLimit:()=>limit,setLimit:(m)=>applyLimit(m,{showClamp:true})};
}
