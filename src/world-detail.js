// Small reusable geometry factories. All spruce geometry is batched and instanced;
// no extra draw call per branch. Dimensions are in the original stage units.
import THREE from './three-runtime.js';

export function spruceGeometry({ snowy = true, seed = 19, detail = 1, farLite = false } = {}) {
  let s = seed >>> 0;
  const rng = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  const p = [], colors = [], indices = [];
  const dark = new THREE.Color('#15382e'), light = new THREE.Color('#386958');
  const frost = new THREE.Color('#a5bbc0'), wood = new THREE.Color('#564235');
  const c = new THREE.Color();
  // Each curved needle fan is a tapered loft, not a solid radial cone.
  // Asymmetry, airy outer gaps, and forked tips break the silhouette at every tier.
  function spray(x, y, z, angle, length, width, rise, snow, tint = 1) {
    // Far mobile trees are genuinely 3D crossed tapered sprays: 6 instead
    // of 16 triangles per branch, retaining both top and side silhouettes.
    if(farLite){
      const k=p.length/3, dx=Math.cos(angle),dz=Math.sin(angle);
      const pts=[[0,0,0],[length*.42,-width,0],[length*.51,0,width*.46],[length,0,0],[length*.42,width,0],[length*.51,0,-width*.35]];
      for(const [d,b,h] of pts){
        p.push(x+dx*d-dz*b,y+(d===length?rise:rise*d/length)+h-(d===length?0:length*.025),z+dz*d+dx*b);
        c.copy(dark).lerp(light,.26+.38*Math.max(0,h/Math.max(.01,width))).multiplyScalar(tint);
        if(snowy)c.lerp(frost,snow*Math.max(0,h/Math.max(.01,width))*.85);
        colors.push(c.r,c.g,c.b);
      }
      indices.push(k,k+1,k+2,k+1,k+3,k+2,k,k+2,k+4,k+2,k+3,k+4,k,k+4,k+5,k+4,k+3,k+5,k,k+5,k+1,k+5,k+3,k+1);
      return;
    }
    const start = p.length / 3, sides = detail ? 5 : 4, rings = detail ? 4 : 3;
    for (let j = 0; j < rings; j++) {
      const t = j / (rings - 1);
      const w = width * (0.035 + 0.965 * Math.pow(Math.sin(Math.PI * t), .72)) * (1 - .36 * t);
      for (let k = 0; k < sides; k++) {
        const a = 2 * Math.PI * k / sides;
        const side = Math.cos(a) * w * (1 + .16 * Math.sin(k * 3.4 + j * 2.3));
        const high = Math.sin(a) * w * .50;
        const d = t * length;
        p.push(x + Math.cos(angle) * d - Math.sin(angle) * side,
          y + rise * t - .055 * length * Math.sin(Math.PI * t) + high,
          z + Math.sin(angle) * d + Math.cos(angle) * side);
        c.copy(dark).lerp(light, .25 + .44 * Math.max(0, Math.sin(a)) + .18 * t).multiplyScalar(tint);
        if (snowy && snow) c.lerp(frost, Math.max(0, Math.sin(a)) * (0.55 + 0.25 * Math.sin(j * 1.8 + angle)) * snow * Math.sin(Math.PI * t));
        colors.push(c.r,c.g,c.b);
      }
    }
    for(let j=0;j<rings-1;j++) for(let k=0;k<sides;k++){
      const a=start+j*sides+k,b=start+j*sides+(k+1)%sides;
      indices.push(a,a+sides,b,b,a+sides,b+sides);
    }
    if(detail && length>.10){
      const n=6+Math.floor(rng()*4);
      for(let i=0;i<n;i++){
        const t=.22+.72*(i+.3)/n, w=width*Math.sin(Math.PI*t)*(.85-.25*t);
        for(const side of [-1,1]){
          const a=angle+side*(.60+rng()*.55);
          const d=t*length, offset=side*w*.6;
          const bx=x+Math.cos(angle)*d-Math.sin(angle)*offset;
          const bz=z+Math.sin(angle)*d+Math.cos(angle)*offset;
          const by=y+rise*t-.055*length*Math.sin(Math.PI*t)+(rng()-.5)*width*.37;
          const len=length*(.10+rng()*.12), half=width*(.15+rng()*.07);
          const k=p.length/3;
          p.push(bx-Math.sin(a)*half,by,bz+Math.cos(a)*half,
            bx+Math.sin(a)*half,by+.007,bz-Math.cos(a)*half,
            bx+Math.cos(a)*len,by+(rng()-.35)*len*.38,bz+Math.sin(a)*len);
          c.copy(dark).lerp(light,.23+rng()*.47);
          if(snowy)c.lerp(frost,snow*(.10+rng()*.27));
          colors.push(c.r,c.g,c.b,c.r,c.g,c.b,c.r*.85,c.g*.85,c.b*.85);indices.push(k,k+1,k+2);
        }
      }
    }
  }
  const trunkGeo = new THREE.CylinderGeometry(.035,.15,5.05,9,5);
  trunkGeo.translate(0,2.5,0);
  const tr = trunkGeo.attributes.position;
  for(let i=0;i<tr.count;i++){p.push(tr.getX(i),tr.getY(i),tr.getZ(i)); colors.push(wood.r,wood.g,wood.b);}
  indices.push(...trunkGeo.index.array); trunkGeo.dispose();
  const levels=detail?(11+Math.floor(rng()*2)):farLite?6:8;
  for(let level=0;level<levels;level++){
    const t=level/(levels-1), y=.70+t*4.31+(rng()-.5)*.19,
      radius=(1.47*Math.pow(1-t,.82)+.07)*(0.86+rng()*.28);
    const count=level>levels*.7?3+Math.floor(rng()*2):detail?6+Math.floor(rng()*2):farLite?4:5+Math.floor(rng()*2);
    for(let j=0;j<count;j++){
      const a=(j/count)*Math.PI*2+level*2.399+(rng()-.5)*.44;
      const len=radius*(.68+rng()*.51), off=(rng()-.5)*.28;
      const sn=snowy?(.4+rng()*.58):0, tint=.78+rng()*.33;
      spray(0,y+off,0,a,len,(detail?.19:.26)*radius,-.25+.28*t,sn,tint);
      for(const side of [-1,1]){
        const d=len*(.29+rng()*.17);
        spray(Math.cos(a)*d,y+off-.045,Math.sin(a)*d,a+side*(.46+rng()*.25),len*(.48+rng()*.25),radius*(detail?.128:.17),-.08+.12*t,sn*.85,tint);
        if(detail && level<levels-2){
          const tip=len*(.60+rng()*.15);
          spray(Math.cos(a)*tip,y+off-.07,Math.sin(a)*tip,a+side*(.32+rng()*.22),len*.34,radius*.067,-.035,sn*.70,tint);
        }
      }
    }
    // Short irregular inner sprays bridge the visible trunk gaps; lower branches
    // remain naturally open between whorls, but the upper leader is leafy.
    for(let j=0;j<(detail?4:farLite?2:3);j++){
      const a=level*1.87+(j/(detail?4:farLite?2:3))*6.283+rng()*.4;
      spray(0,y+.14+rng()*.10,0,a,radius*(.42+rng()*.26),radius*.16,-.055+.11*t,snowy?.48:0,.86+rng()*.15);
    }
  }
  spray(0,4.76,0,rng()*6.28,.04,.075,.68,.3,1.2);
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));
  g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  g.setIndex(indices);g.computeVertexNormals();g.computeBoundingSphere();
  return g;
}

export function roundedVolume(w,h,d,r,segments=12,warp=null) {
  const geo=new THREE.BoxGeometry(w,h,d,segments,segments,segments), pos=geo.attributes.position;
  const half=new THREE.Vector3(w/2,h/2,d/2), core=half.clone().addScalar(-r), v=new THREE.Vector3(), q=new THREE.Vector3();
  for(let i=0;i<pos.count;i++){
    v.fromBufferAttribute(pos,i);
    q.set(THREE.MathUtils.clamp(v.x,-core.x,core.x),THREE.MathUtils.clamp(v.y,-core.y,core.y),THREE.MathUtils.clamp(v.z,-core.z,core.z));
    v.sub(q).normalize().multiplyScalar(r).add(q);
    if(warp) warp(v,half);
    pos.setXYZ(i,v.x,v.y,v.z);
  }
  geo.computeVertexNormals();
  // BoxGeometry duplicates face-border vertices for UVs. Average coincident
  // normals so satin/cloth highlights do not show six artificial face seams.
  const n=geo.attributes.normal, sums=new Map(), keys=[];
  for(let i=0;i<pos.count;i++){
    const key=[pos.getX(i),pos.getY(i),pos.getZ(i)].map(x=>Math.round(x*1e5)).join(',');
    keys.push(key);
    if(!sums.has(key))sums.set(key,new THREE.Vector3());
    sums.get(key).add(v.fromBufferAttribute(n,i));
  }
  for(const sum of sums.values())sum.normalize();
  for(let i=0;i<n.count;i++){const a=sums.get(keys[i]);n.setXYZ(i,a.x,a.y,a.z);}
  return geo;
}

export function ribbonStrip(curve,width,steps=40) {
  const p=[],uv=[],idx=[];
  for(let i=0;i<=steps;i++){
    const t=i/steps,v=curve.getPoint(t);
    // Ribbon is a satin surface with a curled section, not a thick torus.
    for(let k=0;k<=4;k++){
      const s=k/4-.5;
      p.push(v.x,v.y+Math.cos(s*Math.PI)*width*.12,v.z+s*width);
      uv.push(t,k/4);
      if(i<steps&&k<4){const a=i*5+k;idx.push(a,a+5,a+1,a+1,a+5,a+6);}
    }
  }
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));g.setIndex(idx);g.computeVertexNormals();return g;
}
export function foldedFabric(w,h,d,r,amplitude=.08) {
  return roundedVolume(w,h,d,r,28,(v,half)=>{
    const u=v.x/half.x, z=v.z/half.z;
    if(v.y>0) v.y += amplitude*(.48*Math.sin(u*11+z*2.7)+.25*Math.sin(z*9-u*3)+.32*Math.cos(z*3.1))*Math.min(1,v.y/half.y);
    v.z += amplitude*.55*Math.sin(u*12+z)*Math.pow(Math.abs(z),3);
  });
}

// Seeded forest reservations avoid trees protruding into the route or gate.
// All sizes remain the same across devices; only individual geometry LOD varies.
export function forestPlan(seed=20261222){
  let state=seed>>>0;
  const random=()=>((state=(Math.imul(state,1664525)+1013904223)>>>0)/4294967296);
  const range=(a,b)=>a+(b-a)*random(), result=[];
  function place(x,z,s,kind){
    const radius=1.95*s, center=Math.sin(z*.045)*7;
    if(kind==='near'||Math.abs(x-center)<5.7+radius){
      const side=x-center>=0?1:-1;
      x=center+side*Math.max(Math.abs(x-center),5.7+radius+range(.2,1.5));
    }
    if(z>-39-radius&&z<-11+radius&&Math.abs(x-.5)<11.5+radius)
      x=.5+(x>=.5?1:-1)*(11.5+radius+range(.5,2.5));
    // Rear mountain refuges have clear roofs and doors from every angle.
    if(Math.hypot(x-20,z-34)<6.5+radius||Math.hypot(x+17,z-43)<5+radius)return false;
    // don't stack two trees at the same origin: reject candidates instead of
    // shifting them back into the protected track.
    if(result.some(o=>Math.hypot(x-o.x,z-o.z)<.55*(radius+o.radius)))return false;
    result.push({x,z,s,radius,kind,variant:Math.floor(random()*3),angle:range(0,6.28),sx:range(.90,1.08),sz:range(.90,1.08),tint:range(.83,1.12)});
    return true;
  }
  for(let i=0;i<16;i++){
    const side=i%2?1:-1,z=3-Math.floor(i/2)*3.4+range(-.65,.65),s=range(.85,1.32);
    place(Math.sin(z*.045)*7+side*range(9.0,12.5),z,s,'near');
  }
  const fill=(count,kind,sample)=>{
    let added=0;
    for(let n=0;n<count*35&&added<count;n++){const a=sample();if(place(...a,kind))added++;}
  };
  fill(150,'forest',()=>[range(-52,52),range(-62,-6),range(.78,1.95)]);
  fill(130,'ring',()=>{const a=range(-Math.PI,Math.PI),r=range(26,49);return [Math.sin(a)*r,8-Math.cos(a)*r,range(.85,2.05)];});
  return result;
}

// A narrow ribbon follows the outside of a rounded paper rectangle. Two
// independent wraps have physical separation, not two intersecting slabs.
export function wrapBand(w,h,d,r,width,axis='z',lift=.003){
  const a=h/2-r,b=(axis==='z'?d:w)/2-r;
  const p=[],uv=[],idx=[];
  const n=64;
  for(let i=0;i<=n;i++){
    const angle=i/n*Math.PI*2,co=Math.cos(angle),si=Math.sin(angle);
    const y=Math.sign(co)*a+(r+lift)*co,z=Math.sign(si)*b+(r+lift)*si;
    // A straight run between quarter-circle corners. At the cardinal points
    // successive samples interpolate along the face, keeping the same height.
    for(let j=0;j<=2;j++){
      const u=(j/2-.5)*width;
      p.push(...(axis==='z'?[u,y,z]:[z,y,u]));uv.push(i/n,j/2);
      if(i<n&&j<2){const k=i*3+j;idx.push(k,k+3,k+1,k+1,k+3,k+4);}
    }
  }
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));g.setIndex(idx);g.computeVertexNormals();return g;
}

// Soft sheet hangs past the mattress sides. The side drape is meshed rather
// than a rectangular solid; the top remains gently quilted.
export function drapedQuilt(w,d){
  const g=new THREE.PlaneGeometry(w,d,34,36);g.rotateX(-Math.PI/2);
  const p=g.attributes.position;
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),z=p.getZ(i),u=x/(w/2),v=z/(d/2);
    const edge=THREE.MathUtils.smoothstep(Math.abs(v),.76,1);
    const folds=.034*Math.sin(x*5.5+z*2.1)+.018*Math.sin(x*10.4-z*2.3);
    const quilt=.04*Math.pow(Math.sin(x*2.3),2)*Math.pow(Math.cos(z*2.7),2);
    p.setXYZ(i,x+.035*Math.sin(z*4)*edge,1.115+quilt+folds*(.42+.65*edge)-edge*(.42+.06*Math.sin(x*3.2)),z);
  }
  g.computeVertexNormals();return g;
}
