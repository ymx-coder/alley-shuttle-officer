import { applyTextureAnisotropy, loadTexture, makeCanvas } from './stage-textures.js';
import THREE from './three-runtime.js';
import { mergeGeometries } from './three-utils.js';
import { roundedVolume } from './world-detail.js';

const atlasCache = new Map();
const placeholders = {
  cedar: '#6b4024', pantile: '#4d5b63', 'eave-snow': '#cccccc', 'lake-ice': '#808000',
  'mtn-albedo': '#22323e', 'mtn-normal': '#8080ff', 'mtn-mask': '#b8d880',
  'spruce-needle-v15': '#426658', 'spruce-far-v15': '#496761', 'bark-color': '#534535',
  'tread-v8': 'transparent', boot: 'transparent', 'tree-shadow-v9': 'transparent',
  'sled-contact-v11': 'transparent', 'sled-mark-v7': 'transparent', 'dash-v15': '#213443'
};
// 解码前先画出枝叶轮廓，右侧保留实体针叶和积雪的色块。
function spruceSilhouette(near) {
  const c=makeCanvas(64,32),ctx=c.getContext('2d');
  const end=near?56:64;
  ctx.strokeStyle='#385847';
  ctx.lineWidth=2;
  ctx.beginPath();
  ctx.moveTo(0,16);
  ctx.lineTo(end,16);
  for(let x=0;x<end-5;x+=3) {
    const reach=12*(1-x/end*.72);
    ctx.moveTo(x+5,16-reach);
    ctx.lineTo(x,16);
    ctx.lineTo(x+5,16+reach);
  }
  ctx.stroke();
  if(near){
    ctx.fillStyle='#41634c';
    ctx.fillRect(56,0,8,18);
    ctx.fillStyle='#c1d7da';
    ctx.fillRect(56,18,8,14);
  }
  return c;
}

export function polarTexture(name, srgb=true, repeat=1) {
  // Keep callers from older stage versions compatible while selecting v13 snow maps.
  if(/^snow-(color|normal|rough)-v(7|8|11)$/.test(name))name=name.replace(/-v(7|8|11)$/,'-v13');
  const id=name+'|'+srgb+'|'+repeat;
  if(atlasCache.has(id))return atlasCache.get(id);
  const t=loadTexture('./src/assets/polar-'+name+'.webp', placeholders[name]);
  if(name.startsWith('spruce-') && t.image?.width===2){
    t.image=spruceSilhouette(name.includes('needle'));
    t.needsUpdate=true;
  }
  t.name='polar-'+name;t.colorSpace=srgb?THREE.SRGBColorSpace:THREE.NoColorSpace;
  t.wrapS=t.wrapT=THREE.RepeatWrapping;t.repeat.set(repeat,repeat);applyTextureAnisotropy(t);
  atlasCache.set(id,t);return t;
}
const rngFor=seed=>()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
const V=(x,y,z)=>new THREE.Vector3(x,y,z);
const vectorY=V(0,1,0);
function tubeBetween(a,b,r0,r1=r0,n=7){
  const g=new THREE.CylinderGeometry(r1,r0,a.distanceTo(b),n,1,false);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(vectorY,b.clone().sub(a).normalize()));
  g.translate(...a.clone().add(b).multiplyScalar(.5));return g;
}
function collect(parts,g,x=0,y=0,z=0,rx=0,ry=0,rz=0){
  if(rx)g.rotateX(rx);if(ry)g.rotateY(ry);if(rz)g.rotateZ(rz);g.translate(x,y,z);parts.push(g);return g;
}
function merge(parts){
  const hasIdx=parts.some(x=>x.index),hasNon=parts.some(x=>!x.index);
  const norm=(hasIdx&&hasNon)?parts.map(x=>x.index?x.toNonIndexed():x):parts;
  const g=mergeGeometries(norm,false);
  norm.forEach(x=>{if(!parts.includes(x))x.dispose();});
  parts.forEach(x=>x.dispose());
  return g;
}
function tubePath(pts,r,segments=18,sides=6){
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts),segments,r,sides,false);
}
function triangles(root){
  let tris=0,meshes=0;root.traverse(o=>{if(o.isMesh){meshes++;tris+=(o.geometry.index?.count||o.geometry.attributes.position.count)/3*(o.isInstancedMesh?o.count:1);}});
  return {triangles:Math.round(tris),meshBatches:meshes};
}
function finish(steps) {
  let result;
  do { result = steps.next(); } while (!result.done);
  return result.value;
}

export const spruceV6Prototype = options => finish(spruceSteps(options));
export function* spruceSteps({seed=19,lod='near',compact=false}={}){
  const rng=rngFor(seed),p=[],uv=[],col=[],ix=[],wood=[];
  const near=lod==='near',mid=lod==='mid',N=near?11:mid?9:7,segments=near?(compact?3:4):mid?3:2;
  const trunk=new THREE.CylinderGeometry(.018,.16,5.0,near?(compact?8:12):7,near?(compact?4:8):2);
  const a=trunk.attributes.position;
  function trunkAt(y) {
    const t=y/5;
    return V(.115*t**1.8*Math.sin(t*2.7+seed), y, .065*Math.sin(t*5+seed)*t);
  }
  for(let i=0;i<a.count;i++){
    const y=a.getY(i)+2.5,x=a.getX(i),z=a.getZ(i),angle=Math.atan2(z,x);
    const shape=1+.13*Math.sin(angle*5)+.05*Math.sin(angle*9+y*4);
    const center = trunkAt(y);
    a.setXYZ(i,x*shape+center.x,y,z*shape+center.z);
  }
  trunk.computeVertexNormals();wood.push(trunk);

  // 所有针叶、侧枝和积雪沿同一折线生长，弯枝中段承雪下垂。
  function branchAt(a,b,t,sag) {
    const center=a.clone().lerp(b,t);
    center.y -= sag * Math.min(t/.47,(1-t)/.53);
    return center;
  }
  const woodP=[],woodUv=[],woodIx=[];
  function branch(a,b,root,tip,n=4) {
    const offset=woodP.length/3;
    const tangent=b.clone().sub(a).normalize();
    const right=V(-tangent.z,0,tangent.x).normalize();
    const up=right.clone().cross(tangent);
    for (let k=0;k<=n;k++) {
      const angle=k/n*Math.PI*2;
      const d=right.clone().multiplyScalar(Math.cos(angle)).addScaledVector(up,Math.sin(angle));
      woodP.push(a.x+root*d.x, a.y+root*d.y, a.z+root*d.z,
                 b.x+tip*d.x, b.y+tip*d.y, b.z+tip*d.z);
      woodUv.push(k/n,0,k/n,1);
      const j=offset+k*2;
      if(k<n) woodIx.push(j,j+1,j+2, j+2,j+1,j+3);
    }
  }
  let fans=0,branches=1,solidNeedles=0,snowCaps=0;
  function fan(start,angle,length,width,drop,cross,tint,sag=0){
    const base=p.length/3,dx=Math.cos(angle),dz=Math.sin(angle);
    const sides=near||mid?[-1,0,1]:[-1,1],stride=sides.length;
    for(let j=0;j<=segments;j++){
      const t=j/segments,ww=width*(.36+.64*Math.sin(Math.PI*t*.94))*(1+.11*Math.sin(8*t+angle*2));
      const y=start.y+drop*t-sag*Math.min(t/.47,(1-t)/.53);
      const twist=cross+.24*Math.sin(5*t+angle);
      for(const side of sides){
        const off=side*ww;
        p.push(start.x+dx*t*length-dz*off*Math.cos(twist),
          y+off*Math.sin(twist)-Math.abs(off)*.36,
          start.z+dz*t*length+dx*off*Math.cos(twist));
        uv.push(lod==='far'?t:t*.875,(side+1)/2);
        const v=tint*(.73+.22*t+.12*(1-Math.abs(side)));col.push(v,v,v);
      }
      if(j<segments)for(let i=0;i<stride-1;i++){
        const k=base+j*stride+i;
        ix.push(k,k+1,k+stride,k+stride,k+1,k+stride+1);
      }
    }
    fans++;
  }
  const tip=V(), edgeA=V(), edgeB=V(), ridge=V();
  function needleFace(a,b,swatch,tint) {
    const k=p.length/3,v=1-(swatch+.5)*96/512;
    p.push(a.x,a.y,a.z,b.x,b.y,b.z,tip.x,tip.y,tip.z);
    uv.push(.902,v-.045,.9335,v,.965,v+.045);
    col.push(tint,tint,tint,tint,tint,tint,tint,tint,tint);
    ix.push(k,k+1,k+2);
  }
  function solidNeedle(root,angle,length,swatch,tint,tilt=.8){
    const c=Math.cos(angle),s=Math.sin(angle),w=.012;
    const scale=1/Math.sqrt(1+tilt*tilt);
    tip.set(c,tilt,s).multiplyScalar(length*scale).add(root);
    edgeA.set(-s*w,0,c*w).add(root);
    edgeB.set(s*w,0,-c*w).add(root);
    ridge.set(tilt*c,-1,tilt*s).multiplyScalar(w*.86*scale).add(root);
    needleFace(edgeA,edgeB,swatch,tint);
    needleFace(edgeB,ridge,swatch,tint*.92);
    needleFace(ridge,edgeA,swatch,tint*1.08);
    solidNeedles++;
  }
  function snowCap(center,angle,length,width,height,tint){
    const d=V(Math.cos(angle),0,Math.sin(angle)),cross=V(-Math.sin(angle),0,Math.cos(angle));
    const base=p.length/3,N=compact?5:7,rows=compact?2:3;
    for(let row=0;row<rows;row++){const a=rows===2?(row-.5)*.95:(row-1)*.73,ring=Math.cos(a),dy=Math.sin(a)*height;for(let k=0;k<N;k++){const t=k/N*2*Math.PI,dist=1+.10*Math.sin(t*3+angle),q=center.clone().addScaledVector(d,Math.cos(t)*length*ring*dist).addScaledVector(cross,Math.sin(t)*width*ring*dist).add(V(0,dy,0));p.push(q.x,q.y,q.z);uv.push(.902+.068*k/(N-1),1-((row===0?3:4)+.5)*96/512+(row-1)*.04);col.push(tint,tint,tint);}}
    const bottom=p.length/3;p.push(center.x,center.y-height,center.z);uv.push(.935,1-3.5*96/512);col.push(tint*.9,tint*.9,tint*.9);
    const top=p.length/3;p.push(center.x,center.y+height,center.z);uv.push(.935,1-4.5*96/512);col.push(tint,tint,tint);
    for(let k=0;k<N;k++){const n=(k+1)%N;ix.push(bottom,base+k,base+n,top,base+(rows-1)*N+n,base+(rows-1)*N+k);for(let row=0;row<rows-1;row++){const a=base+row*N+k,b=base+row*N+n;ix.push(a,a+N,b,b,a+N,b+N);}}snowCaps++;
  }
  for(let tier=0;tier<N;tier++){
    if (near && tier % 3 === 2) yield;
    const t=tier/(N-1), y=.55+4.23*t+(rng()-.5)*.43;
    const radius=(1.78*Math.pow(1-t,.70)+.165)*(.66+rng()*.52),count=t>.74?(near?4:3):(near?6:mid?5:5);
    const twirl=tier*2.399+seed+(rng()-.5)*.67;
    for(let j=0;j<count;j++){
      const angle=j/count*6.283+twirl+(rng()-.5)*.46;
      const len=radius*(.71+.51*rng()),drop=-.39*(1-t)+.24*t+(rng()-.5)*.32, tint=.72+.48*rng();
      const a=trunkAt(y+(rng()-.5)*.21),b=a.clone().add(V(Math.cos(angle)*len,drop,Math.sin(angle)*len));
      const sag=len*(near?.14:.10);
      // 全档位松林皆生成真实弯曲主枝与叉枝（手机远中景松林不再是无枝干扁平贴片）
      if(near){
        const bend=branchAt(a,b,.47,sag);
        branch(a,bend,Math.max(.016,.056*(1-t)),.026*(1-t)+.006,5);
        branch(bend,branchAt(a,b,.94,sag),.026*(1-t)+.006,.006,4);
        branches++;
      } else {
        const bend=branchAt(a,b,.52,sag);
        branch(a,bend,Math.max(.015,.052*(1-t)),.022*(1-t)+.006,4);
        branch(bend,branchAt(a,b,.92,sag),.022*(1-t)+.006,.005,4);
        branches++;
        // 中远景松树也加入二分叉次级枝干与立体交错松针，彻底告别扁平水平横条
        for(const sign of [-1,1]){
          const forkRoot=branchAt(a,b,.36+.24*rng(),sag);
          const l2=len*(.44+.16*rng()), angle2=angle+sign*(.52+.26*rng()), drop2=drop*.35+.05;
          const forkTip=forkRoot.clone().add(V(Math.cos(angle2)*l2,drop2,Math.sin(angle2)*l2));
          branch(forkRoot,forkTip,Math.max(.008,.020*(1-t)),.004,3);
          branches++;
          fan(forkRoot,angle2,l2,Math.min(.38,radius*.26),drop2,.38+.26*rng(),tint*.90,l2*.08);
        }
      }
      fan(a,angle,len,Math.min(near?.46:.52,radius*(near?.36:.38)),drop,.22+rng()*.28,tint,sag);
      if((j+tier)%2===0)
        fan(a,angle+.04,len*.96,Math.min(near?.32:.42,radius*(near?.24:.30)),drop*.88,.94+rng()*.46,tint*.84,sag);
      if(near){
        const cap=branchAt(a,b,.48+.17*Math.sin(j+seed+tier),sag);
        cap.y+=.024;
        if((j+tier)%3!==1)snowCap(cap,angle,len*.19,Math.min(.117,len*.085),Math.min(.054,len*.042),.94);
        const mainNeedles=compact?5:18, sideNeedles=compact?2:8;
        for(let k=0;k<mainNeedles;k++){
          const f=.12+(compact?.16:.046)*k,root=branchAt(a,b,f,sag);
          const azimuth=angle+(k%2?1:-1)*(.76+.41*Math.sin(k+seed));
          const tilt=.35+.77*Math.cos(k*2.4+angle);
          solidNeedle(root,azimuth,Math.min(.23,len*.25)*(.84+.16*Math.sin(k*3.3)),k%3,tint,tilt);
        }
        for(const sign of [-1,1]){
          const k=.14+.38*rng(), a2=branchAt(a,b,k,sag);const l2=len*(.46+rng()*.2);
          const angle2=angle+sign*(.54+rng()*.34),drop2=drop*.26+.045;
          fan(a2,angle2,l2,radius*.19,drop2,.36+.18*Math.sin(tier+j),tint*.91);
          for(let k=0;k<sideNeedles;k++){const f=.16+(compact?.34:.10)*k,r=a2.clone().add(V(Math.cos(angle2)*l2*f,drop2*f,Math.sin(angle2)*l2*f));solidNeedle(r,angle2+(k%2?1:-1)*1.16,Math.min(.19,l2*.30),k%3,.91+.05*Math.cos(k),.15+.75*(k%4)/3);}
          if((tier+j+sign)%4===0)fan(a2,angle2,l2*.93,radius*.17,drop2,1.02,tint*.82);
          branch(a2,a2.clone().add(V(Math.cos(angle2)*l2*.86,drop2*.86,Math.sin(angle2)*l2*.86)),Math.max(.008,.024*(1-t)),.004);branches++;
        }
      }
    }
  }
  // Narrow upward leader, irregular living needles around the tip.
  for(let j=0;j<4;j++)fan(trunkAt(4.63),j*1.57+seed,.34,.13,.46,.7,1);
  if (near) yield;
  const foliage=new THREE.BufferGeometry();
  foliage.setAttribute('position',new THREE.Float32BufferAttribute(p,3));foliage.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  foliage.setAttribute('color',new THREE.Float32BufferAttribute(col,3));foliage.setIndex(ix);foliage.computeVertexNormals();
  if(woodIx.length) {
    const twigs=new THREE.BufferGeometry();
    twigs.setAttribute('position',new THREE.Float32BufferAttribute(woodP,3));
    twigs.setAttribute('uv',new THREE.Float32BufferAttribute(woodUv,2));
    twigs.setIndex(woodIx);
    twigs.computeVertexNormals();
    wood.push(twigs);
  }
  foliage.computeBoundingSphere();
  const trunkAndBranches=wood.length===1?wood[0]:merge(wood);
  return {foliage, wood:trunkAndBranches, inventory:{fans,woodBranches:branches,solidNeedles,snowCaps,triangles:ix.length/3+trunkAndBranches.index.count/3}};
}
export function newSpruceMaterials(){
  const needles=polarTexture('spruce-needle-v15'),farNeedles=polarTexture('spruce-far-v15');
  return {
    foliage:new THREE.MeshStandardMaterial({map:needles,color:'#d8ebe4',emissive:'#385a50',emissiveMap:needles,emissiveIntensity:.12,vertexColors:true,roughness:.96,alphaTest:.28,side:THREE.DoubleSide}),
    // 中远景松针改用受光标准材质，带真实月光受光体积明暗，告别黑绿锯齿剪纸片
    foliageFar:new THREE.MeshStandardMaterial({map:farNeedles,color:'#c2dbd5',emissive:'#264642',emissiveMap:farNeedles,emissiveIntensity:.10,vertexColors:true,roughness:.96,alphaTest:.30,side:THREE.DoubleSide}),
    bark:new THREE.MeshStandardMaterial({map:polarTexture('bark-color'),color:'#e4cdb4',emissive:'#46382e',emissiveMap:polarTexture('bark-color'),emissiveIntensity:.14,normalMap:polarTexture('bark-normal',false),normalScale:new THREE.Vector2(.75,.75),roughness:.94})
  };
}
// 流线型雪地摩托有机曲面放样（平滑椭圆流线断面，杜绝方盒子棱角感）
function loft(sections,n=16){
  const p=[],uv=[],idx=[];
  sections.forEach(([z,y,w,h],i)=>{
    for(let j=0;j<=n;j++){
      const a=j/n*2*Math.PI,co=Math.cos(a),si=Math.sin(a);
      p.push(w*Math.sign(co)*Math.pow(Math.abs(co),.95),y+h*Math.sign(si)*Math.pow(Math.abs(si),.92),z);
      uv.push(j/n,i/(sections.length-1));
      if(i<sections.length-1&&j<n){
        const k=i*(n+1)+j;
        idx.push(k,k+1,k+n+1,k+1,k+n+2,k+n+1);
      }
    }
  });
  const end=(sections.length-1)*(n+1);
  for (let j=1;j<n-1;j++) idx.push(0,j+1,j,end,end+j,end+j+1);
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
// Sample the actual polygonal cross-sections, not an idealized ellipse.
// This keeps relief seam tips embedded as the hood/saddle taper.
function loftSurface(sections,n,z,theta,offset=0){
 let i=0;while(i<sections.length-2&&z>sections[i+1][0])i++;
 const a=sections[i],b=sections[i+1],t=Math.max(0,Math.min(1,(z-a[0])/(b[0]-a[0])));
 const q=((theta/(2*Math.PI))*n+n)%n,j=Math.floor(q),f=q-j;
 function sample(row,k){
  const ang=k/n*2*Math.PI,co=Math.cos(ang),si=Math.sin(ang);
  return V(row[2]*Math.sign(co)*Math.pow(Math.abs(co),.95),row[1]+row[3]*Math.sign(si)*Math.pow(Math.abs(si),.92),z);
 }
 // The loft is split along a diagonal: interpolate using barycentric weights
 // so even the lowest-tier polygon lies directly beneath the seam.
 let p;
 if(t+f<=1)p=sample(a,j).multiplyScalar(1-t-f).addScaledVector(sample(a,j+1),f).addScaledVector(sample(b,j),t);
 else p=sample(b,j+1).multiplyScalar(t+f-1).addScaledVector(sample(a,j+1),1-t).addScaledVector(sample(b,j),1-f);
 p.x+=Math.cos(theta)*offset;p.y+=Math.sin(theta)*offset;return p;
}
function skiGeometry(){
  // A curled front ski, widened at the tip with raised structural channel.
  const p=[],uv=[],ix=[];
  const n=14;
  for(let i=0;i<=n;i++){
    const t=i/n,z=-2.35+t*2.72,up=t<.2?Math.pow((.2-t)/.2,1.75)*.28:0;
    const w=.18+.11*Math.sin(Math.PI*t*.95)+.055*(1-t);
    for(const [side,y] of [[-1,0],[1,0],[1,.07],[-1,.07]]){
      p.push(side*w,.002+y+up,z);uv.push((side+1)/2,t);
    }
    if(i<n)for(let j=0;j<4;j++){const k=i*4+j,l=i*4+(j+1)%4;ix.push(k,l,k+4,l,l+4,k+4);}
  }
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));g.setIndex(ix);g.computeVertexNormals();return g;
}
function makeSledMats(color){
  const env=polarTexture('winter-env-v15');env.mapping=THREE.EquirectangularReflectionMapping;env.wrapS=THREE.RepeatWrapping;env.wrapT=THREE.ClampToEdgeWrapping;
  const metal=new THREE.MeshStandardMaterial({color:'#d3dce0',roughness:.43,metalness:.64,envMap:env,envMapIntensity:1.02,map:polarTexture('alloy-v15',true,2),normalMap:polarTexture('alloy-normal-v15',false,2),roughnessMap:polarTexture('alloy-rough-v15',false,2),normalScale:new THREE.Vector2(.48,.48)});
  const supplied=new THREE.Color(color);
  const paintTone=new THREE.Color('#a6acb0').lerp(supplied,.68);
  const painted=new THREE.MeshStandardMaterial({color:paintTone,metalness:.18,roughness:.79,envMap:env,envMapIntensity:.83,map:polarTexture('enamel-v15'),normalMap:polarTexture('enamel-normal-v15',false),roughnessMap:polarTexture('enamel-rough-v15',false),normalScale:new THREE.Vector2(.43,.43)});
  const black=new THREE.MeshStandardMaterial({color:'#515c63',roughness:.86,metalness:.07,normalMap:polarTexture('leather-normal',false,3),normalScale:new THREE.Vector2(.62,.62)});
  const seat=new THREE.MeshStandardMaterial({color:'#59646a',roughness:.86,map:polarTexture('seat-v10',true,2),normalMap:polarTexture('seat-normal-v10',false,3),roughnessMap:polarTexture('seat-rough-v10',false,2),normalScale:new THREE.Vector2(.81,.81)});
  const snow=new THREE.MeshStandardMaterial({color:'#ebf4fa',roughness:.87,map:polarTexture('snow-color-v7',true,2),normalMap:polarTexture('snow-normal-v7',false,2)});
  const glass=new THREE.MeshStandardMaterial({color:'#bce3f0',map:polarTexture('glass-v15'),emissive:'#68a8c4',emissiveIntensity:.18,metalness:.14,roughness:.14,envMap:env,envMapIntensity:.75,transparent:true,opacity:.68,side:THREE.DoubleSide,depthWrite:false});
  const lensMap=polarTexture('lamp-v11');
  const lens=new THREE.MeshStandardMaterial({color:'#fff2d4',map:lensMap,emissiveMap:lensMap,emissive:'#ffe4a8',emissiveIntensity:1.85,roughness:.18,metalness:.10});
  const tailMap=polarTexture('tail-v11');
  const tail=new THREE.MeshStandardMaterial({color:'#e84a52',map:tailMap,emissiveMap:tailMap,emissive:'#e61826',emissiveIntensity:1.75,roughness:.24});
  const trim=new THREE.MeshStandardMaterial({color:'#ffe0ab',metalness:.12,roughness:.62});
  const accent=new THREE.MeshStandardMaterial({color:'#c8ad86',metalness:.26,roughness:.56,envMap:env,envMapIntensity:.55,map:polarTexture('enamel-v15'),side:THREE.DoubleSide});
  const grit=new THREE.MeshStandardMaterial({color:'#adb5b2',metalness:0,roughness:.93,map:polarTexture('grit-v15',true,3),normalMap:polarTexture('grit-normal-v15',false,3)});
  return {metal,painted,black,seat,snow,glass,lens,tail,trim,accent,grit};
}
function windscreenGeometry(w=1.20,h=.72){
  // 流线后掠环抱式曲面挡风罩（清晰弧面、上沿微收与前倾角度，远近皆可辨）
  const p=[],ix=[],uv=[],N=20,M=5;
  for(let i=0;i<=N;i++){
    const u=i/N,x=(u-.5)*w, side=Math.abs(u-.5)*2;
    const wrap=-.22*Math.cos((u-.5)*Math.PI);
    for(let j=0;j<=M;j++){
      const v=j/M;
      const arch=Math.sin(v*Math.PI)*.055;
      p.push(x*(1-.20*v),.02+h*v*(1-.26*side*side),wrap+.44*v-arch);
      uv.push(u,v);
    }
    if(i<N)for(let j=0;j<M;j++){const k=i*(M+1)+j;ix.push(k,k+M+1,k+1,k+1,k+M+1,k+M+2);}
  }
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));g.setIndex(ix);g.computeVertexNormals();return g;
}
export const buildPolarSled = options => finish(sledSteps(options));
export function* sledSteps({economy=false,color='#773430',distant=false}={}){
  const group=new THREE.Group();group.name='polar-sled-v6';
  const mats=makeSledMats(color),p={};for(const name in mats)p[name]=[];
  const N=economy?14:22;
  // 流线楔形底盘与光滑曲面车头导流罩（彻底消除方盒堆叠感）
  collect(p.black,loft([[-2.18,.44,.07,.07],[-1.84,.55,.52,.20],[-1.05,.58,.64,.28],[.42,.53,.52,.20],[1.68,.50,.36,.12],[1.96,.56,.12,.07]],N));
  const hood=[[-2.24,.62,.045,.065],[-1.95,.75,.42,.23],[-1.46,.95,.66,.35],[-.84,1.02,.64,.36],[-.32,.96,.52,.30],[.18,.82,.32,.15],[.34,.80,.06,.035]];
  collect(p.painted,loft(hood,N));
  // 光滑流线弧形后整流尾翼与护膝侧整流罩（以曲面放样替代笔直长方侧板）
  for(const sx of [-1,1]){
    const sideFairing=loft([[-1.65,.69,.04,.07],[-1.12,.76,.14,.17],[-.38,.73,.14,.16],[.52,.66,.12,.14],[1.42,.63,.10,.11],[1.82,.64,.03,.05]],10);
    collect(p.painted,sideFairing,sx*.48,0,0);
    collect(p.metal,roundedVolume(.11,.085,2.56,.035,3),sx*.52,.35,.58);
    if(!distant){collect(p.metal,roundedVolume(.040,.065,.62,.015,2),sx*.555,.51,.28);collect(p.metal,roundedVolume(.038,.056,.52,.014,2),sx*.555,.51,1.05);}
    collect(p.black,loft([[-1.90,.70,.025,.050],[-1.38,.77,.092,.115],[-.72,.75,.088,.122],[-.38,.66,.028,.045]],10),sx*.54,0,0);
    collect(p.accent,loft([[-.15,.65,.02,.04],[.28,.66,.042,.058],[.88,.64,.038,.052],[1.32,.63,.015,.03]],8),sx*.565,0,0);
    collect(p.metal,roundedVolume(.044,.062,.52,.017,3),sx*.548,.64,1.13);
    collect(p.accent,loft([[-1.48,.83,.018,.032],[-1.12,.87,.036,.056],[-.78,.85,.020,.034]],8),sx*.595,0,0);
    if(!distant){const seam=[];for(let k=0;k<=16;k++){const z=-1.72+1.86*k/16,th=.56+.12*Math.sin(k*.20);seam.push(loftSurface(hood,N,z,sx>0?th:Math.PI-th,-.0005));}collect(p.black,tubePath(seam,.008,16,4));}
    collect(p.grit,roundedVolume(.095,.12,1.68,.035,3),sx*.53,.374,.68);
    yield;
    // Vents and visible fasteners inset along side panels instead of floating decals.
    for(let i=0;i<(distant?3:economy?6:9);i++){
      const z=-1.33+i*(economy?.099:.071),theta=sx>0?.12:Math.PI-.12,vs=[loftSurface(hood,N,z-.023,theta-.10,.002),loftSurface(hood,N,z+.018,theta-.10,.002),loftSurface(hood,N,z+.023,theta+.09,.002),loftSurface(hood,N,z-.018,theta+.09,.002)];
      const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(vs.flatMap(v=>[v.x,v.y,v.z]),3));g.setAttribute('uv',new THREE.Float32BufferAttribute([0,0,1,0,1,1,0,1],2));g.setIndex(sx>0?[0,2,1,0,3,2]:[0,1,2,0,2,3]);g.computeVertexNormals();collect(p.black,g);
    }
    for(let i=0;i<(distant?2:7);i++) {
      collect(p.metal,new THREE.CylinderGeometry(.019,.019,.018,6),sx*.546,.716,-.37+i*.29,0,0,Math.PI/2);
    }
    if(!distant) for(const [angle,z] of [[.43,-1.4],[-.27,-.73],[-.28,-1.37]]) {
      const point=loftSurface(hood,N,z,sx>0?angle:Math.PI-angle,.002);
      collect(p.metal,new THREE.CylinderGeometry(.022,.022,.014,6),point.x,point.y,point.z,0,0,sx*(angle-Math.PI/2));
    }
    // Fuel tank seam, seat grip step-plate holes and independent steel footwell.
    collect(p.black,tubePath([V(sx*.43,.52,-1.5),V(sx*.65,.69,-.75),V(sx*.51,.65,.0),V(sx*.49,.66,1.68)],.014,22,5));
    collect(p.black,roundedVolume(.19,.07,1.72,.026,3),sx*.54,.40,.57);
    for(let i=0;i<(distant?3:8);i++)collect(p.grit,new THREE.BoxGeometry(.155,.009,.030),sx*.54,.441,-.02+i*.176,0,.24*sx,0);
    // Twin skis, raised rails, front spindle, A-arm and coil-over.
    collect(p.black,skiGeometry(),sx*.58,0,0);
    collect(p.grit,tubePath([V(sx*.58,.22,-2.22),V(sx*.58,.07,-1.82),V(sx*.58,.07,-.26)],.047,14,6));
    collect(p.metal,tubePath([V(sx*.58,.32,-2.26),V(sx*.58,.11,-1.84),V(sx*.58,.087,-.33)],.038,13,6));
    for(const zz of [-1.63,-.80])collect(p.metal,tubeBetween(V(sx*.26,.51,zz),V(sx*.58,.118,-1.39),.034,.028,6));
    const A=V(sx*.58,.118,-1.39),B=V(sx*.37,.80,-1.32);
    collect(p.metal,tubeBetween(A,B,.045,.032,7));
    if(!distant){
      const axis=B.clone().sub(A),right=V(1,0,0),front=V(0,0,1),helix=[];
      for(let k=0;k<=45;k++){const t=k/45,a=t*6*Math.PI*2;helix.push(A.clone().addScaledVector(axis,.14+.74*t).addScaledVector(right,.068*Math.cos(a)).addScaledVector(front,.068*Math.sin(a)));}
      collect(p.trim,tubePath(helix,.014,economy?20:36,4));
    }
    yield;
    // Handlebars and control housings attached to actual steering column.
    collect(p.metal,tubePath([V(0,1.24,-.30),V(sx*.27,1.42,-.31),V(sx*.55,1.50,-.25)],.028,10,8));
    collect(p.black,new THREE.CylinderGeometry(.041,.046,.18,12),sx*.56,1.50,-.25,0,0,Math.PI/2);
    if(!distant)for(let q=0;q<3;q++)collect(p.black,new THREE.TorusGeometry(.043,.0025,4,8),sx*(.497+q*.044),1.50,-.25,0,Math.PI/2);
    collect(p.metal,tubePath([V(sx*.48,1.48,-.27),V(sx*.59,1.45,-.41),V(sx*.68,1.44,-.41)],.013,8,5));
    // 锐利后掠双 LED 鹰眼大灯 + 侧位琥珀示宽灯 + 纤细红色 LED 尾灯组
    collect(p.black,roundedVolume(.38,.22,.115,.045,3),sx*.29,.88,-1.80,-.22,sx*.18,0);
    collect(p.lens,roundedVolume(.31,.15,.055,.030,3),sx*.29,.89,-1.87,-.22,sx*.18,0);
    collect(p.tail,roundedVolume(.25,.095,.070,.022,3),sx*.17,.74,1.84);
    if(!distant)collect(p.metal,roundedVolume(.235,.018,.02,.007,2),sx*.17,.80,1.875);
    collect(p.trim,roundedVolume(.08,.055,.03,.01,3),sx*.46,.68,1.74);
  }
  yield;
  // 曲面阶梯皮革双人鞍座与弧形靠背（无缝贴合车身曲线）
  collect(p.black,loft([[.00,.82,.15,.12],[.26,.82,.36,.19],[1.29,.76,.30,.17],[1.66,.78,.24,.14],[1.80,.75,.06,.065]],10));
  const saddle=[[.0,1.00,.10,.06],[.30,1.06,.41,.17],[.72,1.08,.40,.17],[1.15,1.06,.36,.15],[1.59,1.12,.32,.13],[1.76,1.08,.08,.05]];collect(p.seat,loft(saddle,N));
  for(let i=0;i<(distant?3:economy?6:11);i++){
    const z=.30+i*.112;
    const seam=[];for(let q=0;q<=8;q++){const th=.52+(Math.PI-1.04)*q/8;seam.push(loftSurface(saddle,N,z,th,-.0008));}collect(p.black,tubePath(seam,.005,8,4));
  }
  for(const sx of [-1,1]){const seam=[];for(let q=0;q<=15;q++)seam.push(loftSurface(saddle,N,.08+1.60*q/15,sx>0?.37:Math.PI-.37,-.001));collect(p.black,tubePath(seam,.007,15,4));}
  // 弧形前后防撞管架 + 铝制车头护板 + 流线圆筒探险卷包（杜绝尾部大方盒）
  collect(p.metal,tubePath([V(-.41,.76,1.73),V(-.38,.94,1.90),V(.38,.94,1.90),V(.41,.76,1.73)],.026,14,6));
  collect(p.metal,tubePath([V(-.44,.46,-1.98),V(-.36,.42,-2.28),V(.36,.42,-2.28),V(.44,.46,-1.98)],.024,12,5));
  collect(p.metal,roundedVolume(.60,.12,.52,.03,3),0,.38,-1.98,.48);
  for(let g=0;g<4;g++) collect(p.metal,new THREE.BoxGeometry(.48,.018,.024),0,.58+g*.048,-2.12+g*.045,-.28);
  collect(p.lens,roundedVolume(.46,.042,.04,.014,2),0,.52,-2.22);
  collect(p.metal,tubePath([V(-.34,.96,1.28),V(-.36,1.10,1.34),V(-.34,1.10,1.84),V(.34,1.10,1.84),V(.36,1.10,1.34),V(.34,.96,1.28)],.018,16,5));
  collect(p.tail,roundedVolume(.54,.048,.040,.014,2),0,.94,1.92);
  if(!distant){
    // 圆筒形防水探险卷包 + 捆扎绑带（曲面造型，绝非方箱）
    const rollBag=new THREE.CylinderGeometry(.14,.14,.56,12).rotateZ(Math.PI/2);
    collect(p.accent,rollBag,0,1.08,1.56);
    for(const sx of [-.16,.16]) collect(p.black,new THREE.TorusGeometry(.146,.014,6,12),sx,1.08,1.56,0,Math.PI/2,0);
  }
  yield;
  // 醒目后部橡胶履带总成 + 粗犷人字履带抓雪齿 + 外露金属滑轨与大尺寸辐条负重轮 + 弧形挡泥板（履带一目了然）
  collect(p.black,loft([[-.56,.27,.08,.09],[-.34,.27,.42,.26],[.04,.27,.45,.265],[1.52,.27,.43,.26],[1.82,.27,.34,.21],[1.98,.27,.07,.05]],16));
  // 后弧形防雪挡泥板
  collect(p.black,roundedVolume(.72,.38,.04,.015,2),0,.34,1.98,.38);
  for(let i=0;i<(distant?10:22);i++){
    const z=-.28+i*(distant?.21:.096);
    for(const sx of [-1,1]){
      const lug=new THREE.BoxGeometry(.34,.068,.066);const a=lug.attributes.position;for(let k=0;k<a.count;k++){const x=a.getX(k),y=a.getY(k),zz=a.getZ(k);a.setXYZ(k,x*(y>0?.84:1),y,zz*(y>0?.60:1));}lug.computeVertexNormals();collect(p.grit,lug,sx*.22,.038,z,0,sx*.22,0);
      // 履带外缘侧面凸齿，从前/侧 3/4 视角一眼读出机械履带咬合感
      if(!distant&&i%2===0)collect(p.grit,new THREE.BoxGeometry(.052,.115,.058),sx*.465,.28,z,0,sx*.16,0);
      if(i%3===0){const crust=new THREE.BoxGeometry(.09,.026,.067);const v=crust.attributes.position;for(let j=0;j<v.count;j++){const x=v.getX(j),y=v.getY(j),z=v.getZ(j);v.setXYZ(j,x*(.76+.23*Math.sin(y*111+z*91)),y*(.75+.24*Math.cos(x*93)),z*(.85+.13*Math.cos(y*73+x*96)));}crust.computeVertexNormals();collect(p.snow,crust,sx*.32,.062,z,0,sx*.27,0);}
    }
  }
  // 外露金属滑轨与大尺寸驱动/负重轮组
  for(const sx of [-1,1]){
    collect(p.metal,roundedVolume(.055,.085,1.92,.02,2),sx*.455,.16,.76);
    for(let i=0;i<(distant?2:4);i++){
      const z=-.02+i*(distant?1.52:.52);
      collect(p.black,new THREE.CylinderGeometry(.225,.225,.095,14),sx*.41,.27,z,0,0,Math.PI/2);
      collect(p.metal,new THREE.CylinderGeometry(.142,.142,.118,14),sx*.435,.27,z,0,0,Math.PI/2);
      for(let k=0;k<(distant?3:6);k++){
        const a=k*6.283/6;
        collect(p.black,new THREE.CylinderGeometry(.024,.024,.018,6),sx*.498,.27+.084*Math.sin(a),z+.084*Math.cos(a),0,0,Math.PI/2);
      }
    }
  }
  yield;
  // 环抱曲面高透挡风玻璃 + 连续金属框边与导流反光镜
  collect(p.glass,windscreenGeometry(),0,1.14,-.76);
  if(!distant){
    collect(p.black,roundedVolume(.48,.24,.13,.045,3),0,1.32,-.56,-.52);
    collect(p.metal,tubePath([V(-.45,1.41,-.26),V(-.35,1.27,-.17),V(-.12,1.04,-.27)],.011,8,4));
    collect(p.black,roundedVolume(.12,.07,.10,.022,3),-.39,1.50,-.26);
    collect(p.tail,roundedVolume(.055,.021,.05,.01,2),-.39,1.54,-.26);
    collect(p.black,roundedVolume(.12,.07,.10,.022,3),.39,1.50,-.26);
  }
  const rim=[];for(let j=0;j<=20;j++){const u=j/20,x=(u-.5)*1.20,side=Math.abs(u-.5)*2;rim.push(V(x*.80,1.16+.72*(1-.26*side*side),-.76-.22*Math.cos((u-.5)*Math.PI)+.44));}collect(p.metal,tubePath(rim,.011,22,6));
  for(const side of [-1,1]){
    collect(p.metal,tubeBetween(V(.60*side,1.16,-.76),V(.48*side,1.69,-.32),.015,.010));
    collect(p.black,tubeBetween(V(.60*side,1.16,-.76),V(.55*side,1.06,-.76),.028,.04));
  }
  const lower=[];for(let j=0;j<=16;j++){const u=j/16;lower.push(V((u-.5)*1.20,1.16,-.76-.22*Math.cos((u-.5)*Math.PI)));}collect(p.black,tubePath(lower,.013,16,5));
  for(let i=0;i<5;i++)collect(p.snow,roundedVolume(.13,.035,.19,.015,2),(i%2?1:-1)*(.5+.02*i),.44,-.94+.22*i);
  yield;
  if(!distant){
    for(const sx of [-1,1]){
      const r=rngFor(sx+9021);
      for(let i=0;i<(economy?13:22);i++){
        const z=-1.60+r()*3.18,y=.35+.12*r();
        const g=new THREE.IcosahedronGeometry(.038+r()*.035,0);g.scale(.48,.57,1.58);g.rotateY(r()*3.14);
        collect(p.snow,g,sx*(.54+r()*.045),y,z);
      }
    }
  }
  const paintGeo=(geo,c)=>{
    const g=geo.index?geo.toNonIndexed():geo;
    if(geo.index)geo.dispose();
    const n=g.attributes.position.count,arr=new Float32Array(n*3);
    for(let i=0;i<n;i++){arr[i*3]=c.r;arr[i*3+1]=c.g;arr[i*3+2]=c.b;}
    g.setAttribute('color',new THREE.BufferAttribute(arr,3));
    return g;
  };
  const targetMeshes=[];
  if(distant){
    // 远景伴行雪橇合批为车身 + 独立前大灯/红尾灯，杜绝白发亮尾灯块
    const bodyGeos=[];
    if(p.painted.length){
      const pg=merge(p.painted);const g=pg.index?pg.toNonIndexed():pg;if(pg.index)pg.dispose();
      const pos=g.attributes.position,arr=new Float32Array(pos.count*3),c=mats.painted.color;
      for(let j=0;j<pos.count;j++){const y=pos.getY(j),z=pos.getZ(j),v=.93+.07*THREE.MathUtils.smoothstep(y,.49,1.05)-.045*Math.max(0,Math.sin(z*10.1+pos.getX(j)*17))*(1-THREE.MathUtils.smoothstep(y,.48,.92));arr[j*3]=c.r*v;arr[j*3+1]=c.g*v;arr[j*3+2]=c.b*v;}
      g.setAttribute('color',new THREE.BufferAttribute(arr,3));bodyGeos.push(g);
    }
    for(const k of ['accent','trim','metal','black','seat','grit','snow','glass']){
      if(p[k].length)bodyGeos.push(paintGeo(merge(p[k]),k==='glass'?new THREE.Color('#6b8f9c'):mats[k].color));
    }
    if(bodyGeos.length){
      mats.painted.color.set('#ffffff');mats.painted.vertexColors=true;
      const m=new THREE.Mesh(merge(bodyGeos),mats.painted);m.name='sled-painted';group.add(m);targetMeshes.push(m);
    }
    if(p.lens.length){const m=new THREE.Mesh(merge(p.lens),mats.lens);m.name='sled-headlights';group.add(m);targetMeshes.push(m);}
    if(p.tail.length){const m=new THREE.Mesh(merge(p.tail),mats.tail);m.name='sled-taillights';group.add(m);targetMeshes.push(m);}
  }else if(economy){
    // 低端/移动合批：保留独立暖白前大灯与正红 LED 尾灯（修复合并 emissive 变白块问题）
    const bodyGeos=[];
    if(p.painted.length){
      const pg=merge(p.painted);const g=pg.index?pg.toNonIndexed():pg;if(pg.index)pg.dispose();
      const pos=g.attributes.position,arr=new Float32Array(pos.count*3),c=mats.painted.color;
      for(let j=0;j<pos.count;j++){const y=pos.getY(j),z=pos.getZ(j),v=.93+.07*THREE.MathUtils.smoothstep(y,.49,1.05)-.045*Math.max(0,Math.sin(z*10.1+pos.getX(j)*17))*(1-THREE.MathUtils.smoothstep(y,.48,.92));arr[j*3]=c.r*v;arr[j*3+1]=c.g*v;arr[j*3+2]=c.b*v;}
      g.setAttribute('color',new THREE.BufferAttribute(arr,3));bodyGeos.push(g);
    }
    if(p.accent.length)bodyGeos.push(paintGeo(merge(p.accent),mats.accent.color));
    if(p.trim.length)bodyGeos.push(paintGeo(merge(p.trim),mats.trim.color));
    if(bodyGeos.length){
      mats.painted.color.set('#ffffff');mats.painted.vertexColors=true;
      const m=new THREE.Mesh(merge(bodyGeos),mats.painted);m.name='sled-painted';group.add(m);targetMeshes.push(m);
    }
    if(p.metal.length){const m=new THREE.Mesh(merge(p.metal),mats.metal);m.name='sled-metal';group.add(m);targetMeshes.push(m);}
    const matteGeos=[];
    for(const k of ['black','seat','grit','snow']){
      if(p[k].length)matteGeos.push(paintGeo(merge(p[k]),mats[k].color));
    }
    if(matteGeos.length){
      mats.black.color.set('#ffffff');mats.black.vertexColors=true;
      const m=new THREE.Mesh(merge(matteGeos),mats.black);m.name='sled-black';group.add(m);targetMeshes.push(m);
    }
    if(p.lens.length){const m=new THREE.Mesh(merge(p.lens),mats.lens);m.name='sled-headlights';group.add(m);targetMeshes.push(m);}
    if(p.tail.length){const m=new THREE.Mesh(merge(p.tail),mats.tail);m.name='sled-taillights';group.add(m);targetMeshes.push(m);}
    if(p.glass.length){const m=new THREE.Mesh(merge(p.glass),mats.glass);m.name='sled-glass';group.add(m);targetMeshes.push(m);}
  }else{
    for(const [name,parts] of Object.entries(p)){
      if(!parts.length)continue;
      const geo=merge(parts);
      if(name==='painted'){const pos=geo.attributes.position,colors=[];for(let j=0;j<pos.count;j++){const y=pos.getY(j),z=pos.getZ(j),v=.93+.07*THREE.MathUtils.smoothstep(y,.49,1.05)-.045*Math.max(0,Math.sin(z*10.1+pos.getX(j)*17))*(1-THREE.MathUtils.smoothstep(y,.48,.92));colors.push(v,v,v);}geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));mats[name].vertexColors=true;}
      const m=new THREE.Mesh(geo,mats[name]);m.name='sled-'+name;
      group.add(m);targetMeshes.push(m);
    }
  }
  if(!distant){
    const markMat=new THREE.MeshBasicMaterial({map:polarTexture('sled-mark-v7'),alphaTest:.32,side:THREE.DoubleSide});
    const labels=[];
    for(const sx of [-1,1]){
      const label=new THREE.PlaneGeometry(1,1,10,4);
      const {position,uv}=label.attributes;
      for(let i=0;i<position.count;i++){
        const z=-.56-sx*(uv.getX(i)-.5)*.40;
        const angle=(uv.getY(i)-.5)*.38+.025;
        const point=loftSurface(hood,N,z,sx>0?angle:Math.PI-angle,.003);
        position.setXYZ(i,point.x,point.y,point.z);
      }
      labels.push(label);
    }
    group.add(new THREE.Mesh(merge(labels),markMat));
    const dash=new THREE.Mesh(new THREE.PlaneGeometry(.416,.184),new THREE.MeshBasicMaterial({map:polarTexture('dash-v15'),side:THREE.DoubleSide}));
    dash.position.set(0,1.325,-.477);dash.rotation.x=-.65;dash.name='sled-dash-v8';group.add(dash);
  }
  const dust=new THREE.BufferGeometry(),pos=new Float32Array((economy?28:80)*3);
  dust.setAttribute('position',new THREE.BufferAttribute(pos,3));
  const mist=new THREE.Points(dust,new THREE.PointsMaterial({color:'#cadce2',size:.065,transparent:true,opacity:.0,depthWrite:false,blending:THREE.AdditiveBlending}));
  mist.visible=false;mist.name='sled-snowdust';group.add(mist);
  const r=rngFor(91218),particles=Array.from({length:pos.length/3},()=>[r()-.5,r(),r()]);
  group.userData.motion={mist,particles,materials:mats};
  group.userData.inventory={...triangles(group),skis:2,suspensionArms:4,trackLugs:distant?18:42,roadWheels:distant?4:8,headlampLenses:2,tailLenses:2,ventOpenings:2*(distant?3:economy?6:9),panelFasteners:distant?4:20,seatSeams:distant?3:economy?6:11,handlebarGrips:2,grimeClumps:distant?0:2*(economy?13:22),sideGraphics:distant?0:2};
  return {group,targetMeshes,inventory:group.userData.inventory,tick(age,amp){
    const e=Math.max(0,Math.min(1,amp||0)),a=Math.max(0,age||0);
    mats.lens.emissiveIntensity=1.7+e*.65; mats.tail.emissiveIntensity=1.6+e*.55;
    mist.visible=e>.015;mist.material.opacity=e*.49;
    if(mist.visible){for(let i=0;i<particles.length;i++){const [x,u,v]=particles[i],t=(a*.48+v)%1;pos[3*i]=x*(.64+t*.83);pos[3*i+1]=.11+u*t*.48;pos[3*i+2]=1.25+t*2.1;}dust.attributes.position.needsUpdate=true;}
  }};
}
// 轮印沿两条雪槽连续展 UV，脚印交替镜像。每种印记只提交一个批次。
export function polarTrackDetails(surfaceHeight,{economy=false}={}){
  const group = new THREE.Group();
  group.name='polar-track-v6';
  const route=z=>Math.sin(z*.045)*7;
  const r=rngFor(11882);
  const segments=economy?108:192, steps=economy?36:60;
  for (const name of ['tread-v8','boot']) {
    const positions=[],uv=[],indices=[];
    function patch(rows, sample) {
      const base=positions.length/3;
      for(let j=0;j<=rows;j++) for(let i=0;i<=2;i++) {
        const [x,z,height,u,v]=sample(i/2,j/rows);
        positions.push(x,surfaceHeight(x,z)+height,z);
        uv.push(u,v);
        const k=base+j*3+i;
        if(j<rows&&i<2) indices.push(k,k+1,k+3,k+1,k+4,k+3);
      }
    }
    if(name==='tread-v8') {
      for (const side of [-1,1]) patch(segments,(u,v)=>{
        const z=37-v*76;
        const x=route(z)+side*1.16+(u-.5)*(.72+.02*Math.cos(z));
        const pressed=.004+.011*Math.cos(z*10.5+Math.abs(u-.5)*3.5);
        return [x,z,pressed+.008,u,v*72];
      });
    } else {
      // 双路清晰雪地脚印：一路沿道旁延伸至右侧圣诞树（手机 390 构图清晰可见），一路沿左侧雪坡蜿蜒
      for (let i=0;i<steps;i++) {
        const sign=i%2?1:-1;
        let x, z, angle;
        if (i < Math.floor(steps * 0.55)) {
          const k = i / Math.max(1, Math.floor(steps * 0.55) - 1);
          // 从前景雪道右侧绕行至极光圣诞树 (3.6, -16.5) 树下礼盒边
          z = 3.2 - k * 18.0 + .08 * (r() - .5);
          const curveX = (1 - k) * (route(z) + 2.35) + k * 2.75 + Math.sin(k * Math.PI) * 1.15;
          x = curveX + sign * .15;
          angle = -.22 * (1 - k) + .12 * k + sign * .12;
        } else {
          const j = i - Math.floor(steps * 0.55);
          z = 9.5 - j * .72 + .10 * (r() - .5);
          x = route(z) - 2.65 + sign * .14 + .28 * Math.sin(j * .24);
          angle = Math.atan(.315 * Math.cos(z * .045)) + sign * .14 + .06 * (r() - .5);
        }
        const size=1.08+r()*.12;
        patch(3,(u,v)=>{
          const across=(u-.5)*.30*size, along=(v-.5)*.48*size;
          return [x+across*Math.cos(angle)-along*Math.sin(angle),
                  z-across*Math.sin(angle)-along*Math.cos(angle),
                  .014+.010*Math.abs(u-.5), sign>0?u:1-u,v];
        });
      }
    }
    const geo=new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
    geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
    geo.setIndex(indices);
    const mesh=new THREE.Mesh(geo,new THREE.MeshBasicMaterial({
      map:polarTexture(name), color:name==='boot'?'#4a6882':'#5b7c96', transparent:true, depthWrite:false, opacity:name==='boot'?.92:.82,
      polygonOffset:true, polygonOffsetFactor:-1
    }));
    mesh.name='polar-'+name+'-prints';
    group.add(mesh);
  }
  // 实体凹陷雪地脚印暗窝与压边微雪埂（确保即使低清纹理下脚印在雪坡上依然立体可读）
  const cupCount = economy ? 22 : 36;
  const cupGeo = new THREE.CylinderGeometry(.11, .14, .035, 8);
  cupGeo.scale(.85, 1, 1.48);
  const cups = new THREE.InstancedMesh(cupGeo, new THREE.MeshStandardMaterial({ color:'#5a7a96', roughness:.96, metalness:0 }), cupCount);
  const cm4 = new THREE.Matrix4(), cp = new THREE.Vector3(), cq = new THREE.Quaternion(), ce = new THREE.Euler(), cs = new THREE.Vector3(1,1,1);
  for (let i = 0; i < cupCount; i++) {
    const k = i / Math.max(1, cupCount - 1);
    const sign = i % 2 ? 1 : -1;
    const z = 2.8 - k * 17.5;
    const x = (1 - k) * (route(z) + 2.35) + k * 2.75 + Math.sin(k * Math.PI) * 1.15 + sign * .15;
    ce.set(0, -.18 + sign * .10, 0); cq.setFromEuler(ce);
    cm4.compose(cp.set(x, surfaceHeight(x, z) + .012, z), cq, cs);
    cups.setMatrixAt(i, cm4);
  }
  cups.instanceMatrix.needsUpdate = true;
  cups.name = 'polar-boot-cups';
  group.add(cups);
  group.userData.inventory={treads:144,footprints:steps,...triangles(group)};
  return group;
}
export function polarSledShadow(surfaceHeight,x,z,width=2.4,length=4.6,yaw=(z>12?2.65:-.30)){
  const g=new THREE.PlaneGeometry(width,length,4,8);g.rotateX(-Math.PI/2);g.rotateY(yaw);const p=g.attributes.position;
  for(let i=0;i<p.count;i++){const xx=p.getX(i)+x,zz=p.getZ(i)+z;p.setXYZ(i,xx,surfaceHeight(xx,zz)+.018,zz);}
  g.computeVertexNormals();
  const m=new THREE.Mesh(g,new THREE.MeshBasicMaterial({map:polarTexture('sled-contact-v11'),transparent:true,opacity:.94,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2}));m.name='polar-sled-contact-v11';return m;
}
export function polarSledShadows(surfaceHeight,specs){
  const geos=specs.map(([x,z,width=2.4,length=4.6,yaw=(z>12?2.65:-.30)])=>{
    const g=new THREE.PlaneGeometry(width,length,4,8);g.rotateX(-Math.PI/2);g.rotateY(yaw);const p=g.attributes.position;
    for(let i=0;i<p.count;i++){const xx=p.getX(i)+x,zz=p.getZ(i)+z;p.setXYZ(i,xx,surfaceHeight(xx,zz)+.018,zz);}
    g.computeVertexNormals();return g;
  });
  const m=new THREE.Mesh(merge(geos),new THREE.MeshBasicMaterial({map:polarTexture('sled-contact-v11'),transparent:true,opacity:.94,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2}));
  m.name='polar-sled-contact-v11';return m;
}
// 压实深蓝阴影车辙沟槽 + 两侧风塑隆起月光雪埂 + 雪粒晶光颗粒（去塑料青带，强化雪地明暗层次）
export function polarSnowRelief(surfaceHeight,{economy=false}={}){
 const group=new THREE.Group();group.name='polar-snow-relief-v7';
 const route=z=>Math.sin(z*.045)*7,segments=economy?108:192;
 const parts=[],light=new THREE.Color('#e6f2fa'),dark=new THREE.Color('#3f5d7a'),mid=new THREE.Color('#7f9db5'),shade=new THREE.Color();
 for(const side of [-1,1]){
   const p=[],u=[],c=[],ix=[],N=12;
   for(let j=0;j<=segments;j++){
     const z=37-j/segments*76;
     for(let i=0;i<=N;i++){
       const t=i/N*2-1,x=route(z)+side*1.16+t*.68;
       const drift=.82+.18*Math.sin(2.4*z+side)+.11*Math.sin(z*6.8+t);
       const lip=.17*drift*Math.exp(-Math.pow((Math.abs(t)-.76)/.15,2));
       const rutCenter=Math.exp(-Math.pow(t/.44,2));
       const taper=Math.max(0,1-Math.pow(Math.abs(t),8));
       const treadRib=.016*Math.cos(z*11.5+Math.abs(t)*3.2)*rutCenter;
       const y=surfaceHeight(x,z)+(lip-rutCenter*.032+treadRib)*taper+.012;
       p.push(x,y,z);u.push(i/N,j/segments*24);
       // 槽底深冷蓝阴影、雪埂顶面月光银白、外坡自然过渡融入雪丘
       const crestFactor=Math.min(1,lip/.17);
       shade.copy(dark).lerp(mid,Math.min(1,Math.abs(t)*1.1)).lerp(light,crestFactor*.88);
       c.push(shade.r,shade.g,shade.b);
       if(i<N&&j<segments){const k=j*(N+1)+i;ix.push(k,k+1,k+N+1,k+1,k+N+2,k+N+1);}
     }
   }
   const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(p,3));geo.setAttribute('uv',new THREE.Float32BufferAttribute(u,2));geo.setAttribute('color',new THREE.Float32BufferAttribute(c,3));geo.setIndex(ix);geo.computeVertexNormals();parts.push(geo);
 }
 const berm=new THREE.Mesh(merge(parts),new THREE.MeshStandardMaterial({vertexColors:true,color:'#edf5fa',map:polarTexture('snow-color-v7'),normalMap:polarTexture('snow-normal-v7',false),normalScale:new THREE.Vector2(.88,.88),roughness:.92,roughnessMap:polarTexture('snow-rough-v7',false),side:THREE.DoubleSide}));group.add(berm);
 const count=economy?140:340,crystal=new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1,0),new THREE.MeshStandardMaterial({color:'#e4f2fb',metalness:.15,roughness:.24,emissive:'#9ec5dc',emissiveIntensity:.26}),count);
 const random=rngFor(82642),o=new THREE.Object3D();
 for(let i=0;i<count;i++){
   const z=-26+random()*38,side=i%2?1:-1,x=route(z)+side*(.9+random()*5.8);
   o.position.set(x,surfaceHeight(x,z)+.028,z);
   const s=.022+Math.pow(random(),2.1)*.062;o.scale.set(s,.46*s,.84*s);o.rotation.set(random()*.8,random()*6.283,random()*.55);o.updateMatrix();crystal.setMatrixAt(i,o.matrix);
 }group.add(crystal);group.userData.inventory={...triangles(group),iceCrystals:count,grooves:2,riverbedSegments:segments};return group;
}
// Directionally projected alpha silhouettes are baked from our own needle
// atlas and aligned with the moon key. Actual per-tree positions/scale and a
// terrain-conforming mesh avoid the old uniform round contact blob.
export function polarTreeShadows(plan,surfaceHeight,{economy=false}={}){
 const selected=plan.slice().sort((a,b)=>Math.hypot(a.x,a.z-6)-Math.hypot(b.x,b.z-6)).slice(0,economy?32:75);
 const dir=V(-.65,0,.76),cross=V(dir.z,0,-dir.x),p=[],u=[],ix=[];
 for(const t of selected){
   const radius=t.s*1.5,len=t.s*6.1,base=p.length/3;
   for(let j=0;j<=8;j++)for(let i=0;i<=4;i++){
     const f=j/8,d=f*len-.19,x=t.x+dir.x*d+cross.x*(i/4-.5)*radius*2,z=t.z+dir.z*d+cross.z*(i/4-.5)*radius*2;
     p.push(x,surfaceHeight(x,z)+.054,z);u.push(i/4,f);
     if(j<8&&i<4){const k=base+j*5+i;ix.push(k,k+5,k+1,k+1,k+5,k+6);}
   }
 }
 const geo=new THREE.BufferGeometry();
 geo.setAttribute('position',new THREE.Float32BufferAttribute(p,3));
 geo.setAttribute('uv',new THREE.Float32BufferAttribute(u,2));
 geo.setIndex(ix);
 const m=new THREE.Mesh(geo,new THREE.MeshBasicMaterial({map:polarTexture('tree-shadow-v9'),transparent:true,opacity:.66,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2}));m.name='polar-projected-tree-shadows';m.userData.inventory={projectedTrees:selected.length,triangles:m.geometry.index.count/3};return m;
}
// Front cockpit partial view at bottom, flush to actual bars and controls.
export function buildPolarCockpit({economy=false}={}){
  const group=new THREE.Group();group.name='polar-cockpit-v6';
  const matte=new THREE.MeshStandardMaterial({color:'#55646e',roughness:.69,metalness:.08,map:polarTexture('enamel-v7'),normalMap:polarTexture('leather-normal',false,3),normalScale:new THREE.Vector2(.5,.5)});
  const rubber=new THREE.MeshStandardMaterial({color:'#34454b',roughness:.91,normalMap:polarTexture('leather-normal',false,5),normalScale:new THREE.Vector2(.75,.75)});
  const metal=new THREE.MeshStandardMaterial({color:'#c2d1d6',roughness:.56,metalness:.18,normalMap:polarTexture('enamel-normal-v7',false)});
  const glass=new THREE.MeshStandardMaterial({color:'#c0dce6',map:polarTexture('glass-v15'),emissive:'#6ca8b4',emissiveIntensity:.06,transparent:true,opacity:.47,roughness:.14,metalness:.08,side:THREE.DoubleSide,depthWrite:false});
  const p={matte:[],rubber:[],metal:[],glass:[]}, mats={matte,rubber,metal,glass};
  collect(p.matte,roundedVolume(1.58,.33,.58,.14,10),0,-1.03,-1.51);
  collect(p.matte,roundedVolume(.77,.43,.12,.056,7),0,-.83,-1.63,-.63);
  collect(p.rubber,roundedVolume(.715,.365,.068,.035,5),0,-.81,-1.59,-.63);
  const d=new THREE.Mesh(new THREE.PlaneGeometry(.66,.33),new THREE.MeshBasicMaterial({map:polarTexture('dash-v15')}));
  d.position.set(0,-.792,-1.564);d.rotation.x=-.63;group.add(d);
  collect(p.glass,windscreenGeometry(1.56,.38),0,-.91,-1.87);
  collect(p.metal,tubePath([V(-.73,-.94,-1.9),V(-.68,-.69,-1.7),V(0,-.53,-1.73),V(.68,-.69,-1.7),V(.73,-.94,-1.9)],.009,28,6));
  // Front screen lower seal and two visible mounting clamps.
  collect(p.rubber,tubePath([V(-.70,-.928,-1.87),V(-.34,-.902,-1.96),V(.0,-.895,-2.00),V(.34,-.902,-1.96),V(.70,-.928,-1.87)],.016,22,6));
  const mirrors=[];
  for(const side of [-1,1]){
    collect(p.metal,tubePath([V(0,-.89,-1.35),V(side*.36,-.77,-1.30),V(side*.74,-.744,-1.24)],.025,13,8));
    collect(p.rubber,new THREE.CylinderGeometry(.048,.055,.24,12),side*.77,-.744,-1.24,0,0,Math.PI/2);
    for(let i=0;i<7;i++)collect(p.matte,new THREE.TorusGeometry(.047,.004,5,14),side*(.67+i*.031),-.744,-1.24,0,Math.PI/2);
    collect(p.matte,roundedVolume(.12,.09,.115,.025,4),side*.59,-.73,-1.24);
    collect(p.rubber,roundedVolume(.058,.023,.072,.011,3),side*.59,-.675,-1.23);
    collect(p.metal,roundedVolume(.070,.023,.044,.010,3),side*.48,-.72,-1.27);
    collect(p.metal,tubePath([V(side*.62,-.72,-1.24),V(side*.74,-.71,-1.43),V(side*.93,-.74,-1.40)],.015,10,6));
    collect(p.metal,tubePath([V(side*.60,-.74,-1.26),V(side*.58,-.95,-1.31),V(side*.24,-1.0,-1.40)],.011,9,5));
    collect(p.metal,tubeBetween(V(side*.66,-.73,-1.25),V(side*.82,-.54,-1.34),.014,.011,6));
    const mg=new THREE.CircleGeometry(.087,20);mg.scale(1.4,.72,1);mg.rotateY(-side*.2);mg.translate(side*.84,-.535,-1.35);mirrors.push(mg);
    const rim=new THREE.TorusGeometry(.091,.008,7,32);rim.scale(1.4,.72,1);collect(p.matte,rim,side*.84,-.535,-1.347,0,-side*.2);
    collect(p.metal,new THREE.CylinderGeometry(.023,.023,.015,8),side*.32,-.87,-1.556,Math.PI/2,0,0);
    for(const [x,y,z] of [[side*.56,-.917,-1.78],[side*.28,-.883,-1.53],[side*.35,-.66,-1.55],[side*.71,-.89,-1.79]])collect(p.metal,new THREE.CylinderGeometry(.017,.017,.019,6),x,y,z,Math.PI/2,0,0);
    // Raised seam and different tactile shoulder pad materials.
    collect(p.rubber,tubePath([V(side*.38,-.94,-1.38),V(side*.61,-.94,-1.45),V(side*.73,-.98,-1.68)],.022,10,6));
  }
  group.add(new THREE.Mesh(merge(mirrors),new THREE.MeshBasicMaterial({color:'#9ec6d9',map:polarTexture('enamel-v7')})));
  if(economy){
    const paintC=(geo,c)=>{const g=geo.index?geo.toNonIndexed():geo;if(geo.index)geo.dispose();const n=g.attributes.position.count,a=new Float32Array(n*3);for(let i=0;i<n;i++){a[i*3]=c.r;a[i*3+1]=c.g;a[i*3+2]=c.b;}g.setAttribute('color',new THREE.BufferAttribute(a,3));return g;};
    matte.color.set('#ffffff');matte.vertexColors=true;
    group.add(new THREE.Mesh(merge([paintC(merge(p.matte),new THREE.Color('#55646e')),paintC(merge(p.rubber),new THREE.Color('#34454b'))]),matte));
    group.add(new THREE.Mesh(merge(p.metal),metal),new THREE.Mesh(merge(p.glass),glass));
  }else{
    for(const [name,parts] of Object.entries(p))group.add(new THREE.Mesh(merge(parts),mats[name]));
  }
  group.visible=false;group.userData.inventory=triangles(group);return {group,dashDisplay:d};
}
// 写实丝滑极光帘幕：纯解析 C∞ 平滑多谐波渐变 + 柔边波浪底缘 + 紫红电离上缘（彻底消除像素抖动纹、哈希噪点与 2x2 块效应）
const AURORA_CURTAIN_FRAG_BODY = `
  float x=vUv.x,y=vUv.y,t=uTime;
  // 丝滑多谐波波浪下裙边（柔化平滑淡入，绝无锯齿 discard 硬切）
  float waveA=sin(x*6.8+ph+t*.16);
  float waveB=sin(x*14.6+ph*1.65-t*.11);
  float waveC=cos(x*22.2-ph*.85+t*.09);
  float hem=.13+.115*waveA+.056*waveB+.024*waveC;
  float yy=max(0.,y-hem);
  float bottomSoft=smoothstep(0.,.048,y-hem);

  // 丝滑宏/中尺度明暗光带（纯解析三角平滑过渡，零像素抖动与块状伪影）
  float b1=.5+.5*sin(x*5.2+ph*.8+t*.08);
  float b2=.5+.5*sin(x*11.7-ph*1.3-t*.06+waveA*.75);
  float b3=.5+.5*cos(x*18.4+ph*2.1+t*.10-waveB*.6);
  float darkBrightBand=smoothstep(.18,.86,b1*.48+b2*.34+b3*.18);
  float knotBoost=pow(max(1e-4,smoothstep(.42,.95,b1*.55+b2*.45)),2.2);

  // 柔和飘逸的垂向丝绸极光射线（仅用低中频平滑谐波叠加，完全去除 hash/fwidth 噪点）
  float uFlow=x+waveA*.028+sin(y*2.4+x*6.0+t*.12)*.012;
  float ray1=.5+.5*sin(uFlow*26.0+ph*1.7+t*.14);
  float ray2=.5+.5*sin(uFlow*43.5-ph*2.3-t*.10+b1*2.4);
  float ray3=.5+.5*cos(uFlow*61.0+ph*.9+t*.08-b2*1.8);
  float silkyRays=.44+.56*smoothstep(.15,.88,ray1*.48+ray2*.34+ray3*.18);

  // 明亮柔滑波浪下缘 + 垂向丝绸渐淡主体 + 紫红电离层高空渐变
  float lowerRibbon=bottomSoft*exp(-yy*8.2);
  float lowerVioletRim=bottomSoft*exp(-yy*18.5)*knotBoost;
  float midBody=bottomSoft*exp(-yy*2.35);
  float upperCurtain=smoothstep(.14,.42,yy)*exp(-max(0.,yy-.30)*3.2);

  vec3 emerald=vec3(.08,.86,.50);
  vec3 brightMint=vec3(.42,1.00,.74);
  vec3 cyanMid=vec3(.12,.60,.82);
  vec3 upperViolet=vec3(.56,.22,.88);
  vec3 magentaFringe=vec3(.82,.26,.72);

  vec3 rgb=mix(emerald,brightMint,clamp(lowerRibbon*1.45+knotBoost*.45,0.,1.));
  rgb=mix(rgb,cyanMid,smoothstep(.12,.42,yy)*.62);
  float purpleBand=smoothstep(.22,.62,yy)*(.58+.42*b2);
  rgb=mix(rgb,mix(upperViolet,magentaFringe,smoothstep(.46,.82,yy)*b1),purpleBand*.92);
  rgb=mix(rgb,vec3(.86,.34,.78),lowerVioletRim*.50);

  float feather=smoothstep(0.,.13,x)*smoothstep(0.,.13,1.-x)*smoothstep(0.,.18,1.-y);
  float lum=(midBody*.44*silkyRays+lowerRibbon*.56*(.62+.38*ray1)+upperCurtain*.30*(.55+.45*b2));
  float alpha=lum*feather*(.14+1.08*darkBrightBand+.42*knotBoost)*(1.+.38*uBoost);
  gl_FragColor=vec4(rgb,clamp(alpha,0.,.88));
`;

export function polarAuroraCurtain(width,height,shift=0,{economy=false}={}){
  const geo=new THREE.PlaneGeometry(width,height,economy?72:136,12);
  const mat=new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,side:THREE.DoubleSide,blending:THREE.AdditiveBlending,
    uniforms:{uTime:{value:0},uShift:{value:shift},uBoost:{value:0}},
    vertexShader:`
      varying vec2 vUv; uniform float uTime,uShift;
      void main(){
        vUv=uv;vec3 p=position;float x=uv.x,t=uTime;
        float folds=sin(x*7.2+uShift+t*.18)*6.8+sin(x*16.4+uShift*1.6-t*.11)*3.2+cos(x*4.2-t*.09)*4.2;
        p.z+=folds*(1.-uv.y*.70);
        p.y+=(sin(x*6.2+uShift+t*.12)*4.0+sin(x*14.8+uShift*1.3-t*.07)*1.7)*(1.-uv.y*.55);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
      }`,
    fragmentShader:`
      varying vec2 vUv;uniform float uTime,uShift,uBoost;
      void main(){
        float ph=uShift;
        ${AURORA_CURTAIN_FRAG_BODY}
      }`
  });
  const mesh=new THREE.Mesh(geo,mat);mesh.userData.mat=mat;return mesh;
}
// 合批极光幕：多道幕布共用 1 个平滑解析 ShaderMaterial 与 1 次 DrawCall，丝滑渐变 + 波浪边零抖动
export function polarAuroraCurtainBatch(specs,{economy=false}={}){
  const geos=[], m4=new THREE.Matrix4(), q=new THREE.Quaternion(), e=new THREE.Euler(), p=new THREE.Vector3(), s=new THREE.Vector3(1,1,1);
  for(const [x,y,z,w,h,shift,ry] of specs){
    const g=new THREE.PlaneGeometry(w,h,economy?64:112,12);
    const n=g.attributes.position.count, shifts=new Float32Array(n).fill(shift);
    const nx=Math.sin(ry), nz=Math.cos(ry);
    const foldAxis=new Float32Array(n*3);
    for(let i=0;i<n;i++){foldAxis[i*3]=nx;foldAxis[i*3+1]=0;foldAxis[i*3+2]=nz;}
    e.set(0,ry,-0.05);q.setFromEuler(e);m4.compose(p.set(x,y,z),q,s);
    g.applyMatrix4(m4);
    g.setAttribute('aShift',new THREE.BufferAttribute(shifts,1));
    g.setAttribute('aFoldDir',new THREE.BufferAttribute(foldAxis,3));
    geos.push(g);
  }
  const geo=merge(geos);
  const mat=new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,side:THREE.DoubleSide,blending:THREE.AdditiveBlending,
    uniforms:{uTime:{value:0},uBoost:{value:0}},
    vertexShader:`
      attribute float aShift; attribute vec3 aFoldDir;
      varying vec2 vUv; varying float vShift; uniform float uTime;
      void main(){
        vUv=uv;vShift=aShift;vec3 pos=position;float x=uv.x,t=uTime;
        float folds=sin(x*7.2+aShift+t*.18)*6.8+sin(x*16.4+aShift*1.6-t*.11)*3.2+cos(x*4.2-t*.09)*4.2;
        pos+=aFoldDir*(folds*(1.-uv.y*.70));
        pos.y+=(sin(x*6.2+aShift+t*.12)*4.0+sin(x*14.8+aShift*1.3-t*.07)*1.7)*(1.-uv.y*.55);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(pos,1.);
      }`,
    fragmentShader:`
      varying vec2 vUv; varying float vShift; uniform float uTime,uBoost;
      void main(){
        float ph=vShift;
        ${AURORA_CURTAIN_FRAG_BODY}
      }`
  });
  const mesh=new THREE.Mesh(geo,mat);mesh.name='aurora-curtain-batch';mesh.userData.mat=mat;return mesh;
}

const cabins = [
  { x: 20, z: 34, scale: 1.05, yaw: -.16, foundation: .15 },
  { x: -17, z: 43, scale: .74, yaw: .23, foundation: 4.36 }
];
const lake = { x: 4.7, z: -16, y: -2.46, rx: 3.9, rz: 6.1 };

// 地形网格与所有地表物体共用同一湖岸、木屋台地与风塑自然雪丘起伏（雪道两侧雕出高低错落雪丘，去平白平板感）
export function polarBasin(x, z, h) {
  const { smoothstep, lerp } = THREE.MathUtils;
  // 风塑雪丘起伏：避开雪道车辙、门楼广场与圣诞树落点，在前景与路侧形成真实高低错落雪丘
  const trackDist = Math.abs(x - Math.sin(z * .045) * 7);
  const archDist = Math.hypot(x - .5, z + 30);
  const treeDist = Math.hypot(x - 3.6, z + 16.5);
  const moundEnv = smoothstep(trackDist, 2.3, 6.2) * smoothstep(archDist, 9.0, 14.5) * smoothstep(treeDist, 2.2, 5.2);
  const driftWave = (.46 * Math.sin(x * .34 + z * .26) * Math.cos(z * .21 - x * .14)
                   + .26 * Math.sin(x * .72 - z * .52 + 1.1)
                   + .12 * Math.cos(x * 1.35 + z * 1.15)) * moundEnv;
  // 两条车辙中心轻微下凹，加强雪地真实压痕纵深
  const rutL = Math.exp(-Math.pow((x - (Math.sin(z * .045) * 7 - 1.16)) / .42, 2));
  const rutR = Math.exp(-Math.pow((x - (Math.sin(z * .045) * 7 + 1.16)) / .42, 2));
  const rutDip = (rutL + rutR) * .085 * smoothstep(archDist, 7.0, 11.5);
  let y = h + driftWave - rutDip;
  if (z > 25) {
    for (const c of cabins) {
      const d = Math.hypot(x - c.x, z - c.z) / c.scale;
      if (d < 7.4) return lerp(c.foundation, y, smoothstep(d, 5.3, 7.4));
    }
  }
  const u = (x - lake.x) / lake.rx, v = (z - lake.z) / lake.rz;
  if (Math.abs(u) > 1.68 || Math.abs(v) > 1.68) return y;
  const radius = Math.hypot(u + .09 * Math.sin(5 * v), v + .05 * Math.sin(7 * u));
  const rim = smoothstep(radius, .65, .92);
  const bed = lake.y - .36 + rim * (.65 + .045 * Math.cos(11 * u + 7 * v));
  return lerp(bed, y, smoothstep(radius, 1.19, 1.57));
}

export function polarIceLake(curtain) {
  // 镜面反射射线与前方光幕相交，沿用光幕的时间和触碰亮度。
  const material = new THREE.ShaderMaterial({
    uniforms: {
      ice: { value: polarTexture('lake-ice', false) },
      uTime: curtain.uTime, uBoost: curtain.uBoost
    },
    vertexShader: `
      varying vec3 vWorld;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vWorld = (modelMatrix * vec4(position,1.)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(vWorld,1.);
      }`,
    fragmentShader: `
      varying vec3 vWorld;
      varying vec2 vUv;
      uniform float uTime, uBoost;
      uniform sampler2D ice;
      void main() {
        vec4 field = texture2D(ice, vUv);
        vec3 normal = normalize(vec3((field.r-.5)*.17,1.,(field.g-.5)*.16));
        vec3 eye = normalize(cameraPosition - vWorld);
        vec3 ray = reflect(-eye,normal);
        vec3 hit = vWorld + ray * ((52.+vWorld.z) / max(.05,-ray.z));
        float u = hit.x / 152. + .5;
        float curtainBase = 6. + 2.8*sin(u*14.) + 1.8*sin(u*9.+uTime*.09);
        float distanceUp = max(0., hit.y - curtainBase);
        float light = smoothstep(0.,2.,distanceUp) * exp(-distanceUp*.083);
        light *= .7 + .21*sin(u*61.+uTime*.27) + .09*sin(u*420.);
        float fresnel = .045 + .955*pow(max(1e-4,1.-clamp(dot(eye,normal),0.,1.)),5.);
        vec3 reflection = vec3(.034,.082,.15) + vec3(.073,.69,.41)*light*(1.+uBoost*.4);
        vec3 color = mix(vec3(.021,.086,.12), reflection, fresnel);
        float frosted = clamp((field.a-.13)*.5 + field.b*.47 + smoothstep(.72,.97,length(vUv*2.-1.)),0.,1.);
        gl_FragColor = vec4(mix(color,vec3(.48,.70,.76),frosted),1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  });
  const ice = new THREE.Mesh(new THREE.CircleGeometry(1, 44), material);
  ice.name = 'ice-lake';
  ice.scale.set(lake.rx * 1.07, lake.rz * 1.07, 1);
  ice.rotation.x = -Math.PI / 2;
  ice.position.set(lake.x, lake.y, lake.z);
  return ice;
}

export function winterRefuges(surfaceHeight, snowNormal) {
  const group = new THREE.Group();
  group.name = 'rear-refuge';
  const wood = {
    map: polarTexture('cedar'), normalMap: polarTexture('cedar-normal', false),
    roughnessMap: polarTexture('cedar-rough', false), roughness: 1, normalScale: new THREE.Vector2(.35,.35)
  };
  const timber = new THREE.MeshStandardMaterial(wood);
  const beamWood = new THREE.MeshStandardMaterial({ ...wood, color: '#a89986' });
  const roofMat = new THREE.MeshStandardMaterial({ color: '#364750', roughness: .94 });
  const snow = new THREE.MeshStandardMaterial({
    color: '#cedee5', roughness: .95, map: polarTexture('snow-color-v13', true, 2),
    normalMap: snowNormal, normalScale: new THREE.Vector2(.16,.16)
  });
  const amber = new THREE.MeshBasicMaterial({ color: '#ffc37c' });
  const dim = new THREE.MeshBasicMaterial({ color: '#c27c4c' });
  const glowCanvas=makeCanvas(64,64), ctx=glowCanvas.getContext('2d');
  const fade=ctx.createRadialGradient(32,32,1,32,32,32);
  fade.addColorStop(0,'#ffc173');
  fade.addColorStop(1,'rgba(255,172,82,0)');
  ctx.fillStyle=fade;
  ctx.fillRect(0,0,64,64);
  const spill = new THREE.MeshBasicMaterial({
    map:new THREE.CanvasTexture(glowCanvas), transparent:true, blending:THREE.AdditiveBlending,
    depthWrite:false, opacity:.28
  });
  const parts = new Map();
  for (const c of cabins) {
    const base = new THREE.Matrix4().makeRotationY(c.yaw);
    base.scale(V(c.scale, c.scale, c.scale)).setPosition(c.x, surfaceHeight(c.x,c.z), c.z);
    function add(mat, geo, x, y, z, tilt=0, yaw=0, roll=0) {
      if (!parts.has(mat)) parts.set(mat, []);
      collect(parts.get(mat), geo, x, y, z, tilt, yaw, roll).applyMatrix4(base);
    }
    function box(mat, w, h, d, x, y, z, roll=0) {
      const g = new THREE.BoxGeometry(w, h, d);
      if (mat === timber || mat === beamWood) {
        const { position, uv } = g.attributes;
        for (let i=0; i<uv.count; i++) {
          const u = w > d ? position.getX(i) : position.getZ(i);
          const v = position.getY(i);
          if (h > Math.max(w,d)) uv.setXY(i, v/3.6, u+.12*x);
          else uv.setXY(i, u/3.6+y*.71, v*.82+y*.43);
        }
      }
      add(mat, g, x, y, z, 0, 0, roll);
    }
    box(roofMat, 7.8,1.6,5.5, 0,-.5,0);
    box(beamWood, 7.36,3.71,5.08, 0,2.15,0);
    const gable = new THREE.BoxGeometry(7.36,2.04,5.08);
    const position = gable.attributes.position;
    for (let i=0;i<position.count;i++) if (position.getY(i)>0) position.setX(i, position.getX(i)*.012);
    gable.computeVertexNormals();
    add(timber, gable, 0,5,0);
    for (const side of [-1,1]) {
      for (let row=0;row<16;row++) {
        const y = .42 + row*.23;
        box(timber,7.42,.205,.085,0,y,side*2.55);
        box(timber,.085,.205,5.06,side*3.68,y,0);
      }
      for (const end of [-1,1]) box(beamWood,.24,3.77,.24,side*3.68,2.14,end*2.53);
      const slope = -side*.52;
      box(roofMat, 4.84,.25,6.2, side*2.06,4.87,0,slope);
      const cap = roundedVolume(4.88,.27,6.26,.12,6, v => {
        v.y += .043 * Math.sin(v.z*3.4+side) + .03 * Math.cos(v.x*4.5 + v.z);
      });
      add(snow,cap, side*2.06,5.1,0,0,0,slope);
      for (let k=0;k<9;k++) {
        const z = -2.72+k*.68, d = .11+.24*Math.abs(Math.sin(z*3.9+side));
        box(beamWood, .27,.14,.27,side*4,3.64,z);
        add(snow, new THREE.CylinderGeometry(.047,.004,d,6),side*4,3.58-d*.5,z+.1);
      }
      const wx=side*2.05;
      add(spill,new THREE.PlaneGeometry(2.6,3.6),wx,.018,-3.3,-Math.PI/2);
      box(beamWood,1.31,1.37,.12,wx,2.4,-2.64);
      box(side<0?amber:dim,1.12,1.16,.055,wx,2.4,-2.723);
      box(beamWood,.052,1.15,.07,wx,2.4,-2.76);
      box(beamWood,1.14,.053,.07,wx,2.4,-2.76);
      box(snow,1.47,.089,.25,wx,1.74,-2.7);
    }
    box(beamWood,.6,1.81,.67,2,5.7,1.25);
    box(snow,.8,.13,.84,2,6.67,1.25);
    box(beamWood,1.17,2.34,.18,0,1.45,-2.66);
    box(dim,.98,.38,.07,0,2.22,-2.78);
    box(amber,.035,.095,.061,.35,1.24,-2.78);
    for(let row=0;row<4;row++) for(let i=0;i<4-row;i++) {
      add(timber,new THREE.CylinderGeometry(.143,.154,.94,8),-2.34+i*.299+row*.15,.14+row*.26,-3.18,Math.PI/2);
    }
    box(roofMat,2.1,.29,1.03,0,.13,-2.99);
    box(snow,2.16,.062,1.08,0,.29,-2.99);
  }
  for (const [mat, geometries] of parts) group.add(new THREE.Mesh(merge(geometries), mat));
  return { group, timber, beamWood, roofMat };
}
