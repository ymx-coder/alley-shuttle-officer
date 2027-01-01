// Read polygon fields or GeoJSON only. A task may also contain a centre,
// a bounding box and sample POIs, none of which form a contour.
const numeric = x => typeof x==='number' || (typeof x==='string' && /^[-+]?\d+(?:\.\d+)?$/.test(x.trim()));
function coordinate(p) {
  if(typeof p==='string') p=p.trim().split(',');
  if(p && !Array.isArray(p)) p=[p.lng??p.longitude,p.lat??p.latitude];
  if(!Array.isArray(p)||p.length!==2||!p.every(numeric)) return null;
  const [x,y]=p.map(Number);
  return x>=73 && x<=136 && y>=3 && y<=54 ? [x,y] : null;
}
const equal=(a,b)=>a && b && a[0]===b[0] && a[1]===b[1];

function signedArea(points) {
  const [x,y]=points[0];
  let area=0;
  for(let i=1;i<points.length-1;i++){
    const [a,b]=points[i], [c,d]=points[i+1];
    area+=(a-x)*(d-y)-(b-y)*(c-x);
  }
  return area*.5;
}
export function summarizeIsochrone(input) {
  const regions=[];
  let pointCount=0, dedupedPointCount=0, reason=null, seen=0;
  function ring(list) {
    if(typeof list==='string') list=list.trim().replace(/;+$/,'').split(';');
    if(!Array.isArray(list)||list.length<3) return null;
    pointCount+=list.length;
    if(pointCount>4000){reason='boundary_limit';return null;}
    const pts=[];
    for(const pair of list){
      const pt=coordinate(pair);
      if(!pt) return null;
      if(!equal(pt,pts.at(-1))) pts.push(pt);
    }
    if(pts.length<3 || Math.abs(signedArea(pts))<1e-13) return null;
    dedupedPointCount+=pts.length;
    return pts;
  }
  function add(rings) {
    if(reason) return;
    if(!Array.isArray(rings)||!rings.length||rings.length>128||regions.length>=128){
      reason='bad_boundary'; return;
    }
    const part=rings.map(ring);
    if(part.some(r=>!r)) {reason=reason || 'bad_boundary';return;}
    regions.push(part);
  }
  function visit(v,depth=0,explicit=false) {
    if(!v||depth>9||reason) return;
    if(++seen>8000){reason='boundary_limit';return;}
    if(typeof v==='string'){
      if(explicit || depth===0 || /^\d{2,3}\.\d+,\d+\.\d+;/.test(v.trim())){
        for(const part of v.split('|')) add([part]);
      }
      return;
    }
    if(Array.isArray(v)){
      if(coordinate(v[0])) {add([v]);return;}
      for(const p of v) visit(p,depth+1,explicit);
      return;
    }
    if(typeof v!=='object') return;
    if(v.type==='Polygon') return add(v.coordinates);
    if(v.type==='MultiPolygon'&&Array.isArray(v.coordinates)){
      for(const group of v.coordinates) add(group);
      return;
    }
    if(v.type==='Point'||v.type==='LineString'||v.type==='MultiPoint') return;
    const shapes=Object.keys(v).filter(k=>/^(polygon[s]?|polyline[s]?|boundary|boundaries|rings|path[s]?|coordinates|points)$/i.test(k));
    if(shapes.length) { visit(v[shapes[0]],depth+1,true); return; }
    for(const [k,val] of Object.entries(v)){
      if(!/^(bbox|center|properties|location|metadata|poi[s]?|origin|destination)$/i.test(k)) visit(val,depth+1);
    }
  }
  visit(input);
  const empty={pointCount,polygon:[],bbox:null,areaKm2:null};
  if(reason||!regions.length) return {...empty,reason:reason||'no_boundary'};
  const pts=regions.flat(2), xs=pts.map(p=>p[0]), ys=pts.map(p=>p[1]);
  const bbox=[Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)];
  const scale=111.32*110.57*Math.cos((bbox[1]+bbox[3])*Math.PI/360);
  let area=0;
  for(const [outer,...holes] of regions){
    const net=Math.abs(signedArea(outer))-holes.reduce((sum,h)=>sum+Math.abs(signedArea(h)),0);
    if(net<=0) return {...empty,reason:'bad_holes'};
    area+=net*scale;
  }
  // Disjoint polygon parts in GeoJSON are additive. Do not invent a corridor
  // across water or through a hole by sampling every Nth boundary point.
  const multi=regions.length!==1 || regions[0].length!==1;
  return {pointCount,dedupedPointCount,polygon:multi?[]:regions[0][0],
    ...(multi?{regions}:{}),bbox,areaKm2:+area.toFixed(3)};
}

