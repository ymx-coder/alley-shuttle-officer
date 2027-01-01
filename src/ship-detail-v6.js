import { surface } from './craft-v26.js';
import { applyTextureAnisotropy, loadTexture, makeCanvas } from './stage-textures.js';
// Original procedural deck fittings and spacecraft detailing for v6.
// No imported game assets. Shared instanced geometries budget the smallest detail.
import THREE from './three-runtime.js';
import {mergeGeometries} from './three-utils.js';
import {detailMap,groundContactMap} from './detail-materials.js';
import {roundedVolume, ribbonStrip, wrapBand} from './world-detail.js';
import {SPLAT_MATS, splatCloud} from './stage-helpers.js';
const TAU=Math.PI*2;
const v3=a=>new THREE.Vector3(...a);
const color=(c)=>new THREE.Color(c);

export function earthTexture() {
 const texture = loadTexture('./src/assets/detail-ship-earth-color.webp', '#234d75');
 texture.colorSpace = THREE.SRGBColorSpace;
 texture.wrapS = THREE.RepeatWrapping;
 return applyTextureAnisotropy(texture);
}

export function earthMaskTexture() {
 const texture = loadTexture('./src/assets/detail-ship-earth-masks.webp', '#804000');
 texture.colorSpace = THREE.NoColorSpace;
 texture.wrapS = THREE.RepeatWrapping;
 return applyTextureAnisotropy(texture);
}

export function earthReliefTexture() {
 const texture = loadTexture('./src/assets/detail-ship-earth-relief.webp', '#808040');
 texture.colorSpace = THREE.NoColorSpace;
 texture.wrapS = THREE.RepeatWrapping;
 return applyTextureAnisotropy(texture);
}

export function moonReliefTexture() {
 const texture = loadTexture('./src/assets/detail-ship-moon-relief.webp', '#808070');
 texture.colorSpace = THREE.NoColorSpace;
 texture.wrapS = THREE.RepeatWrapping;
 return applyTextureAnisotropy(texture);
}

export function planetRidgeTextures() {
 const load = (name, srgb, fallback) => {
   const t = loadTexture('./src/assets/detail-ship-ridge-' + name + '.webp', fallback);
   t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
   t.wrapS = t.wrapT = THREE.RepeatWrapping;
   return applyTextureAnisotropy(t);
 };
 return {
   albedo: load('albedo', true, '#242c38'),
   normal: load('normal', false, '#8080ff'),
   mask: load('mask', false, '#b0d860'),
 };
}

// One draw, with layered deep space: far pinpoint stars + structured Milky Way band + near volumetric dust.
// Dedicated lightweight static-Points GPU shader: keeps all 38,000 stars, zero CPU updates,
// Gaussian-splat-like rational radial falloff (zero exp / zero discard) for silky soft volumetric glow.
export function shipStars(count, radius, palette, size) {
 const tones = palette.map(color);
 const bandWarm = color('#ffe0b0'), bandCool = color('#cfd8e2'), dustTint = color('#9aa7b4'), dustWarm = color('#cfa980');
 const xyz = new Float32Array(count*3), rgb = new Float32Array(count*3);
 const sizes = new Float32Array(count), alpha = new Float32Array(count), phase = new Float32Array(count), layer = new Float32Array(count);
 let seed = 222878;
 const random = () => (seed = (Math.imul(seed,1664525)+1013904223) >>> 0) / 4294967296;
 const farEnd = Math.floor(count * 0.62);
 const bandEnd = Math.floor(count * 0.92);
 const cTmp = new THREE.Color();
 for (let i = 0; i < count; i++) {
   const theta = TAU * random(), dx = Math.cos(theta), dz = Math.sin(theta);
   if (i < farEnd) {
     // Layer 0: 远景深空恒星海（真实星等分布 + 光谱色温）
     layer[i] = 0.0;
     const altitude = Math.max(-0.92, Math.min(0.96, random() * 1.28 - 0.28));
     const depth = random(), r = radius * (1.20 - depth * 0.22);
     const radial = r * Math.sqrt(Math.max(0.01, 1 - altitude * altitude));
     xyz[i*3] = radial * dx;
     xyz[i*3+1] = r * altitude * 0.78 + 4;
     xyz[i*3+2] = radial * dz - 18;
     tones[Math.floor(random() * tones.length)].toArray(rgb, i*3);
     const mag = random();
     if (mag > 0.986) {
       sizes[i] = 3.2 + random() * 1.7;
       alpha[i] = 0.94 + random() * 0.06;
     } else if (mag > 0.87) {
       sizes[i] = 1.9 + random() * 1.05;
       alpha[i] = 0.70 + random() * 0.24;
     } else {
       const intensity = random() ** 2.3;
       sizes[i] = 1.05 + size * 6.0 + intensity * 1.15;
       alpha[i] = 0.31 + 0.28 * depth + intensity * 0.46;
     }
   } else if (i < bandEnd) {
     // Layer 1: 斜贯舷窗的银河星带（核心星团聚簇 + 暗尘裂隙 + 冷暖星云层次）
     layer[i] = 1.0;
     const spread = (random() + random() + random() - 1.5) * 0.145;
     const clump = Math.sin(theta * 3.0 + 0.8) * 0.06 + Math.cos(theta * 7.0 - 1.2) * 0.03;
     const rawAlt = -.086 + .573 * dx + spread + clump*.36;
     const altitude = Math.max(-0.88, Math.min(0.94, rawAlt));
     const depth = random(), r = radius * (1.14 - depth * 0.18);
     const radial = r * Math.sqrt(Math.max(0.01, 1 - altitude * altitude));
     xyz[i*3] = radial * dx;
     xyz[i*3+1] = r * altitude * 0.76 + 4;
     xyz[i*3+2] = radial * dz - 18;
     const coreProx = Math.max(0, 1 - Math.abs(spread) / 0.22);
     cTmp.copy(bandCool).lerp(bandWarm, 0.25 + 0.55 * coreProx * random());
     if (random() > 0.72) cTmp.lerp(tones[0], 0.45);
     cTmp.toArray(rgb, i*3);
     const mag = random();
     sizes[i] = mag > .973 ? (2.6 + random()*1.4) : (.98 + coreProx*.56 + random() ** 2 * 1.02);
     alpha[i] = (.32 + .52*coreProx)*(.62 + .38*random());
   } else {
     // Layer 2: 近景深空宇宙微尘与柔和散景高斯光斑（严格置于舷窗外 z < -24，营造空间纵深与体积感）
     layer[i] = 2.0;
     const spread = (random() + random() - 1.0) * 0.55;
     const px = (random() - 0.5) * 103;
     const py = 5.5 + spread * 34 + px * 0.24;
     const pz = -26 - random() * 48;
     xyz[i*3] = px;
     xyz[i*3+1] = py;
     xyz[i*3+2] = pz;
     cTmp.copy(random() < 0.65 ? dustTint : dustWarm).lerp(tones[Math.floor(random() * tones.length)], 0.35);
     cTmp.toArray(rgb, i*3);
     sizes[i] = 2.6 + random() * 3.4;
     alpha[i] = 0.05 + random() * 0.09;
   }
   phase[i] = random() * TAU;
 }
 const geo = new THREE.BufferGeometry();
 geo.setAttribute('position', new THREE.BufferAttribute(xyz, 3));
 geo.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
 geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
 geo.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1));
 geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
 geo.setAttribute('aLayer', new THREE.BufferAttribute(layer, 1));
 const mat = new THREE.ShaderMaterial({
   transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true,
   uniforms: {
     uTime: { value: 0 },
     uOpacity: { value: 1.06 },
     uBoost: { value: 1.30 },
     uPixelRatio: { value: Math.min(globalThis.devicePixelRatio || 1, 2) },
     uTwinkle: { value: 0.26 },
     uFlow: { value: 0.95 },
   },
   vertexShader: `
     attribute float aSize; attribute float aAlpha; attribute float aPhase; attribute float aLayer;
     uniform float uTime; uniform float uPixelRatio; uniform float uTwinkle; uniform float uBoost;
     varying vec3 vColor; varying float vAlpha; varying float vLayer; varying float vSize;
     void main(){
       vColor = color;
       vLayer = aLayer;
       float speed = mix(1.45, 0.55, step(1.5, aLayer));
       float tw = 1.0 - uTwinkle + uTwinkle * (0.5 + 0.5 * sin(uTime * speed + aPhase));
       vec4 mv = modelViewMatrix * vec4(position, 1.0);
       float depth = max(14.0, -mv.z);
       float boostScale = mix(1.0, 1.18, clamp(uBoost - 1.0, 0.0, 0.6));
       float distAtten = mix(clamp(96.0 / depth, 0.85, 1.30), clamp(64.0 / depth, 0.80, 1.85), step(1.5, aLayer));
       float px = clamp(aSize * distAtten * boostScale, 1.15, mix(5.4, 11.5, step(1.5, aLayer)));
       vSize = px;
       vAlpha = aAlpha * tw;
       gl_PointSize = px * min(max(uPixelRatio, 1.0), 2.0);
       gl_Position = projectionMatrix * mv;
     }`,
   fragmentShader: `
     uniform float uOpacity; uniform float uBoost;
     varying vec3 vColor; varying float vAlpha; varying float vLayer; varying float vSize;
     void main(){
       vec2 d = (gl_PointCoord - 0.5) * 2.0;
       float r2 = dot(d, d);
       float win = max(0.0, 1.0 - r2);
       float w2 = win * win;
       float isDust = step(1.5, vLayer);
       float isBand = step(0.5, vLayer) * (1.0 - isDust);
       // 高斯泼溅式柔边光点：平滑有理高斯核（无分支剔除、无指数运算），亮芯凝练、边缘柔和丝滑有体积感
       float kCore = mix(10.5, 2.0, isDust);
       float gCore = 1.0 / (1.0 + r2 * kCore);
       gCore = gCore * gCore * gCore * w2;
       float gHalo = 1.0 / (1.0 + r2 * mix(2.6, 1.6, isDust));
       gHalo = gHalo * gHalo * w2;
       // 亮恒星微弱柔和十字星芒
       float starMask = smoothstep(2.8, 4.4, vSize) * (1.0 - isDust);
       float rayX = 1.0 / (1.0 + d.y * d.y * 38.0 + d.x * d.x * 2.2);
       float rayY = 1.0 / (1.0 + d.x * d.x * 38.0 + d.y * d.y * 2.2);
       float flare = (rayX * rayX + rayY * rayY) * 0.14 * w2 * starMask;
       float splat = mix(gCore * 0.90 + gHalo * (0.28 + 0.16 * isBand) + flare, gHalo * 0.58 + gCore * 0.18, isDust);
       vec3 col = mix(vColor, vec3(1.0, 0.99, 0.96), gCore * 0.58 * (1.0 - isDust)) * uBoost;
       float a = clamp(splat * vAlpha * uOpacity, 0.0, 1.0);
       gl_FragColor = vec4(col, a);
     }`,
 });
 SPLAT_MATS.add(mat);
 const stars = new THREE.Points(geo, mat);
 stars.userData.splatCount = count;
 stars.userData.gpuAnimated = true;
 stars.frustumCulled = false;
 return stars;
}

let giftGeometry;
function wrappingGeometry() {
 const body = roundedVolume(1,.78,1,.045,8).translate(0,.39,0);
 const lid = roundedVolume(1.08,.19,1.08,.045,8).translate(0,.855,0);
 // The overhang shades the upper edge of the paper.
 const shading = [];
 for (const g of [body,lid]) {
   const p = g.attributes.position;
   for (let i = 0; i < p.count; i++) {
     const shade = g===lid ? 1.09 : 1-.36*THREE.MathUtils.smoothstep(p.getY(i),.61,.77);
     shading.push(shade, shade, shade);
   }
 }
 const paper = mergeGeometries([body,lid]);
 paper.setAttribute('color',new THREE.Float32BufferAttribute(shading,3));
 const tag = roundedVolume(.21,.025,.13,.01,4).rotateY(-.31).translate(.28,.963,-.22);
 const bands = [
   roundedVolume(.17,.105,.20,.05,6).translate(0,1.008,0),
   new THREE.CylinderGeometry(.043,.043,.012,16).translate(.28,.982,-.22)
 ];
 for (const [w,h,y] of [[1,.78,.39],[1.08,.19,.855]]) {
   for (const [axis,lift] of [['z',.005],['x',.009]]) {
     bands.push(wrapBand(w,h,w,.045,.16,axis,lift).translate(0,y,0));
   }
 }
 for (const dir of [-1,1]) {
   const loop = new THREE.CatmullRomCurve3([[0,1.02,0],[dir*.17,1.15,dir*.015],[dir*(dir>0?.35:.32),1.13,dir*.035],[dir*.31,1.04,dir*.02],[dir*.11,1.005,0],[0,1.02,0]].map(v3));
   const tail = new THREE.CatmullRomCurve3([[0,1.009,0],[dir*.18,.985,.045],[dir*.36,.974,.085],[dir*.51,.979,.10],[dir*.585,.955,.12],[dir*.595,.81,.13]].map(v3));
   bands.push(ribbonStrip(loop,.16,28),ribbonStrip(tail,.13,18));
 }
 return {paper, tag, ribbon:mergeGeometries(bands)};
}

export function giftBox(color, ribbon) {
 const gift = new THREE.Group();
 gift.name = 'gift';
 const geo = giftGeometry ??= wrappingGeometry();
 const paintBody = (raw, tint, mulColor) => {
   const g = raw.index ? raw.toNonIndexed() : raw.clone();
   const pos = g.attributes.position, col = g.attributes.color;
   const c = new THREE.Color(tint), arr = new Float32Array(pos.count * 3);
   for (let i = 0; i < pos.count; i++) {
     const s = mulColor && col ? col.getX(i) : 1;
     arr[i * 3] = c.r * s; arr[i * 3 + 1] = c.g * s; arr[i * 3 + 2] = c.b * s;
   }
   g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
   return g;
 };
 const paperAndTag = mergeGeometries([paintBody(geo.paper, color, true), paintBody(geo.tag, '#d7c39c', false)], false);
 const paper = new THREE.MeshStandardMaterial({color:'#ffffff',vertexColors:true,roughness:.86,
   map:detailMap('paper-color',2,true),normalMap:detailMap('paper-normal',2),normalScale:new THREE.Vector2(.40,.40)});
 const satin = new THREE.MeshStandardMaterial({color:ribbon,roughness:.53,metalness:.14,side:THREE.DoubleSide,
   normalMap:detailMap('weave-normal',3),normalScale:new THREE.Vector2(.18,.18)});
 gift.add(new THREE.Mesh(paperAndTag,paper),new THREE.Mesh(geo.ribbon,satin));
 return gift;
}

export const SHIP_DETAIL_COUNTS=Object.freeze({deckPlates:32,deckBolts:128,hullSeams:12,hullRivets:144,solarCells:72,nozzleVanes:16,sidePanels:16,sideBolts:64,sideVents:48,windowPortholes:6,airlockFasteners:32,quiltSeams:1,signs:9});
function meshBudget(root){
 let triangles=0,drawObjects=0;
 root.traverse(o=>{if(o.isMesh&&o.geometry){triangles+=(o.geometry.index?o.geometry.index.count:o.geometry.attributes.position.count)/3*(o.isInstancedMesh?o.count:1);drawObjects++;}});
 return {triangles,drawObjects};
}
function newSurface(c,kind='hull',repeat=1,roughness=.63,economy=false){
 if(kind==='deck') return brushedMetal(c,'walkway',repeat,roughness,.46,economy);
 const material = new THREE.MeshStandardMaterial({color:c,metalness:.62,roughness,
  map:detailMap(economy?'ship-v11-'+kind+'-ao-color':'ship-v6-'+kind+'-color',repeat,true),
  normalMap:detailMap('ship-v6-'+kind+'-normal',repeat),
  roughnessMap:economy?null:detailMap('ship-v6-'+kind+'-rough',repeat),
  aoMap:economy?null:detailMap('ship-v6-'+kind+'-ao',repeat),
  normalScale:new THREE.Vector2(.48,.48),aoMapIntensity:.7});
 return material;
}
function panel(parent,geom,mat,x,y,z,q=null){
 const o=new THREE.Mesh(geom,mat);o.position.set(x,y,z);if(q)o.quaternion.copy(q);
 o.userData.shipV6Static=true;
 parent.add(o);return o;
}
// Keep repeated window/pod geometries grouped geometrically for construction
// then flatten their local transforms so a single material batch spans all bays.
function flattenFittings(parent,fittings){
 fittings.updateMatrix();
 for(const child of [...fittings.children]){
   child.updateMatrix();child.matrix.premultiply(fittings.matrix);
   child.matrix.decompose(child.position,child.quaternion,child.scale);
   parent.add(child);
 }
 fittings.removeFromParent();
}
function* mergeStaticFitout(root, economy = false){
 const parents=[];root.traverse(o=>{if(o.children.length)parents.push(o);});
 for(const parent of parents){
   const groups=new Map();
   for(const mesh of parent.children){
     if(!mesh.isMesh||mesh.isInstancedMesh||!mesh.userData.shipV6Static||Array.isArray(mesh.material))continue;
     if(mesh.material.transparent && !mesh.material.userData.flatGlazing)continue;
     const g=mesh.geometry;
     if(!g?.attributes.position||!g.attributes.normal||!g.attributes.uv)continue;
     const k=mesh.material.uuid;
     if(!groups.has(k))groups.set(k,[]);
     groups.get(k).push(mesh);
   }
   let mergedCount=0;
   for(const ms of groups.values()){
     if(ms.length<2)continue;
     const indexed=ms.every(m=>m.geometry.index);
     const gs=ms.map(m=>{
       m.updateMatrix();
       const g=!indexed&&m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
       return g.applyMatrix4(m.matrix);
     });
     const merged=mergeGeometries(gs,false);
     gs.forEach(g=>g.dispose());
     if(!merged)continue;
     const batch=new THREE.Mesh(merged,ms[0].material);
     batch.name='v6-static-fittings-batch';
     batch.userData.shipV6Static=true;
     for(const m of ms){m.removeFromParent();m.geometry.dispose();}
     parent.add(batch);
     mergedCount+=ms.length;
     if(mergedCount>=45){yield;mergedCount=0;}
   }
   if(!economy)continue;
   // 移动端合批：同一父节点内共享纹理签名（或纯色）的静态网格通过顶点色合批，保持外观一致并大幅压低 DrawCalls。
   const ecoGroups=new Map();
   for(const mesh of parent.children){
     if(!mesh.isMesh||mesh.isInstancedMesh||!mesh.userData.shipV6Static||Array.isArray(mesh.material))continue;
     const m=mesh.material;
     if(m.transparent||m.alphaTest||m.emissiveMap)continue;
     if(!(m.isMeshStandardMaterial||m.isMeshBasicMaterial))continue;
     const g=mesh.geometry;
     if(!g?.attributes.position||!g.attributes.normal||!g.attributes.uv)continue;
     const sig=[
       m.type,
       m.map?.uuid||'',
       m.normalMap?.uuid||'',
       m.roughnessMap?.uuid||'',
       m.aoMap?.uuid||'',
       m.envMap?.uuid||'',
       m.side,
       m.toneMapped,
       m.fog
     ].join('|');
     if(!ecoGroups.has(sig))ecoGroups.set(sig,[]);
     ecoGroups.get(sig).push(mesh);
   }
   for(const ms of ecoGroups.values()){
     if(ms.length<2)continue;
     const baseMat=ms[0].material.clone();
     baseMat.color.set('#ffffff');
     baseMat.vertexColors=true;
     const gs=ms.map(m=>{
       m.updateMatrix();
       const g=m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
       g.applyMatrix4(m.matrix);
       const pos=g.attributes.position, prev=g.attributes.color, c=m.material.color;
       const arr=new Float32Array(pos.count*3);
       for(let i=0;i<pos.count;i++){
         const r=prev?prev.getX(i):1, gr=prev?prev.getY(i):1, b=prev?prev.getZ(i):1;
         arr[i*3]=r*c.r; arr[i*3+1]=gr*c.g; arr[i*3+2]=b*c.b;
       }
       g.setAttribute('color',new THREE.BufferAttribute(arr,3));
       return g;
     });
     const merged=mergeGeometries(gs,false);
     gs.forEach(g=>g.dispose());
     if(!merged)continue;
     const batch=new THREE.Mesh(merged,baseMat);
     batch.name='v6-static-fittings-batch';
     for(const m of ms){m.removeFromParent();m.geometry.dispose();}
     parent.add(batch);
   }
 }
}
function batch(parent,geom,mat,transforms,bakeStatic=false){
 if(bakeStatic){
   const m=new THREE.Matrix4(),p=new THREE.Vector3(),q=new THREE.Quaternion(),s=new THREE.Vector3();
   const hasColor=transforms.some(t=>t.c);
   const gs=transforms.map(t=>{
     p.set(...t.p);
     if(t.q)q.copy(t.q);else if(t.r)q.setFromEuler(new THREE.Euler(...t.r));else q.identity();
     s.set(...(t.s||[1,1,1]));
     m.compose(p,q,s);
     const g=geom.index?geom.toNonIndexed():geom.clone();
     g.applyMatrix4(m);
     if(hasColor){
       const c=color(t.c||'#ffffff'),n=g.attributes.position.count,a=new Float32Array(n*3);
       for(let i=0;i<n;i++){a[i*3]=c.r;a[i*3+1]=c.g;a[i*3+2]=c.b;}
       g.setAttribute('color',new THREE.BufferAttribute(a,3));
     }
     return g;
   });
   const merged=mergeGeometries(gs,false);
   gs.forEach(g=>g.dispose());
   const useMat=hasColor?Object.assign(mat.clone(),{vertexColors:true}):mat;
   return panel(parent,merged,useMat,0,0,0);
 }
 const mesh=new THREE.InstancedMesh(geom,mat,transforms.length);const m=new THREE.Matrix4(),p=new THREE.Vector3(),q=new THREE.Quaternion(),s=new THREE.Vector3();
 transforms.forEach((t,i)=>{
    p.set(...t.p);
    if(t.q)q.copy(t.q);else if(t.r)q.setFromEuler(new THREE.Euler(...t.r));else q.identity();
    s.set(...(t.s||[1,1,1]));
    m.compose(p,q,s);mesh.setMatrixAt(i,m);
    if(t.c)mesh.setColorAt(i,color(t.c));
 });
 mesh.instanceMatrix.needsUpdate=true;
 if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;
 mesh.computeBoundingSphere();parent.add(mesh);return mesh;
}
function pipe(parent,mat,r,points,segments=24,sides=6){
 const curve=new THREE.CatmullRomCurve3(points.map(v3));
 return panel(parent,new THREE.TubeGeometry(curve,segments,r,sides),mat,0,0,0);
}
function makePlaques(){
 // Canvas lettering is original ship fiction, not trademark or real mission ID.
 const c=makeCanvas();c.width=1024;c.height=512;const ctx=c.getContext('2d');
 const labels=[
  ['OBSERVATORY 07','ORBITAL TRANSIT / VIEWPORT'],
  ['ACCESS B-12','MAINTENANCE / PRESSURISED'],
  ['CAUTION','SERVICE HATCH / KEEP CLEAR'],
  ['O2 / THERMAL','LIFE SUPPORT / NOMINAL'],
  ['CREW QUARTERS','NIGHT CYCLE / QUIET ZONE'],
  ['AFT AIRLOCK','RING 03 / DOCKING BAY'],
  ['DECK 04','SERVICE / EQUIPMENT'],
  ['HORIZON','SOLAR ARRAY / 48V DC']
 ];
 labels.forEach(([a,b],i)=>{
   const x=i%2*512,y=Math.floor(i/2)*128;ctx.fillStyle='#262d2c';ctx.fillRect(x,y,512,128);ctx.strokeStyle='#bd9d64';ctx.lineWidth=3;ctx.strokeRect(x+3,y+3,506,122);
   ctx.fillStyle=i===2?'#d6a354':'#b8d9d7';ctx.fillRect(x+18,y+16,6,91);
   ctx.font='bold 38px sans-serif';ctx.fillText(a,x+42,y+57);
   ctx.font='16px monospace';ctx.fillStyle='#d3c3a9';ctx.fillText(b,x+43,y+91);
   ctx.strokeStyle='rgba(218,195,157,.16)';for(let j=0;j<9;j++){ctx.beginPath();ctx.moveTo(x+350+j*7,y+105);ctx.lineTo(x+358+j*7,y+105);ctx.stroke();}
 });
 const tex=new THREE.CanvasTexture(c);tex.colorSpace=THREE.SRGBColorSpace;return applyTextureAnisotropy(tex);
}
function label(parent,mat,i,w,h,pos,rotation=[0,0,0]){
 const geom=new THREE.PlaneGeometry(w,h);
 const uv=geom.attributes.uv;
 for(let n=0;n<uv.count;n++)uv.setXY(n,(i%2+uv.getX(n))*.5,(3-Math.floor(i/2)+uv.getY(n))*.25);
 const mesh=panel(parent,geom,mat,...pos);mesh.rotation.set(...rotation);return mesh;
}
// V7 pressure hull: flared engine bay, raised cargo/systems spine, broad
// faceted shoulders, a flattened floor and tapered blunt flight-deck nose.
const STATIONS=[
 [-6.65,1.45,1.82],[-5.78,1.80,2.19],[-4.30,1.64,2.27],
 [-3.44,2.09,2.64],[-1.40,2.12,2.72],[2.22,1.92,2.67],
 [4.52,1.64,2.36],[6.00,1.49,2.16],[7.24,1.27,1.87],[9.50,.72,1.10],[10.12,.43,.67]
];
function radialSize(x){
 let n=0;while(n<STATIONS.length-2&&x>STATIONS[n+1][0])n++;
 const [x0,y0,z0]=STATIONS[n],[x1,y1,z1]=STATIONS[n+1];
 const t=THREE.MathUtils.clamp((x-x0)/(x1-x0),0,1);
 return [THREE.MathUtils.lerp(y0,y1,t),THREE.MathUtils.lerp(z0,z1,t)];
}
function hullPoint(x,a,lift=0){
 const [ry,rz]=radialSize(x);
 const sn=Math.sin(a),cs=Math.cos(a);
 const y=Math.sign(sn)*Math.pow(Math.abs(sn),.72)*(ry+lift)*(sn<0?.68:1);
 return new THREE.Vector3(x,y,Math.sign(cs)*Math.pow(Math.abs(cs),.72)*(rz+lift));
}
function loft(x0,x1,sides=24,sections=18){
 const P=[],uv=[],I=[];
 const cuts=new Set(STATIONS.map(([x])=>x).filter(x=>x>x0&&x<x1));
 for(let j=0;j<=sections;j++)cuts.add(THREE.MathUtils.lerp(x0,x1,j/sections));
 const stations=[...cuts].sort((a,b)=>a-b);
 sections=stations.length-1;
 for(let j=0;j<=sections;j++){
   const x=stations[j];
   for(let k=0;k<=sides;k++){const a=k*TAU/sides,p=hullPoint(x,a);
     P.push(p.x,p.y,p.z);uv.push((x-x0)/(x1-x0),k/sides);
     if(k<sides&&j<sections){const n=j*(sides+1)+k;I.push(n,n+sides+1,n+1,n+1,n+sides+1,n+sides+2);}
   }
 }
 for(const j of [0,sections]){
   const x=j===0?x0:x1,k=P.length/3;P.push(x,0,0);uv.push(.5,.5);
   for(let i=0;i<sides;i++){const a=j*(sides+1)+i;I.push(k,...(j===0?[a,a+1]:[a+1,a]));}
 }
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(P,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));g.setIndex(I);g.computeVertexNormals();
 const n=g.attributes.normal,v=new THREE.Vector3(),w=new THREE.Vector3();
 for(let j=0;j<=sections;j++){
   const i=j*(sides+1);
   v.fromBufferAttribute(n,i).add(w.fromBufferAttribute(n,i+sides)).normalize();
   n.setXYZ(i,v.x,v.y,v.z);n.setXYZ(i+sides,v.x,v.y,v.z);
 }
 return g;
}
function armorPanel(x0,x1,a0,a1,rise=.12,economy=false){
 // Closed raised panel with physical sloping bevels. Four-by-two curved face
 // strips follow the pressure vessel (not a texture line or a floating quad).
 const pts=[],uv=[],idx=[];
 const N=economy?4:6,M=economy?3:4;
 for(let j=0;j<=N;j++)for(let i=0;i<=M;i++){
   const u=j/N,v=i/M,edge=Math.min(u,1-u,v,1-v);
   const p=hullPoint(THREE.MathUtils.lerp(x0,x1,u),THREE.MathUtils.lerp(a0,a1,v),.028+rise*Math.min(1,edge*6));
   pts.push(p.x,p.y,p.z);uv.push(u,v);
   if(j<N&&i<M){const k=j*(M+1)+i;idx.push(k,k+M+1,k+1,k+1,k+M+1,k+M+2);}
 }
 // Physical face bevel connects all perimeter vertices to the shell. No
 // dark floating patch or open gap can show at grazing viewing angles.
 const perimeter=[];
 for(let i=0;i<=M;i++)perimeter.push([0,i]);
 for(let j=1;j<=N;j++)perimeter.push([j,M]);
 for(let i=M-1;i>=0;i--)perimeter.push([N,i]);
 for(let j=N-1;j>0;j--)perimeter.push([j,0]);
 const base=pts.length/3;
 perimeter.forEach(([j,i])=>{
   const u=j/N,v=i/M,p=hullPoint(THREE.MathUtils.lerp(x0,x1,u),THREE.MathUtils.lerp(a0,a1,v),.004);
   pts.push(p.x,p.y,p.z);uv.push(u,v);
 });
 for(let n=0;n<perimeter.length;n++){
   const next=(n+1)%perimeter.length;
   const [j,i]=perimeter[n],[q,k]=perimeter[next];
   const top=j*(M+1)+i,tn=q*(M+1)+k;
   idx.push(top,base+next,base+n,top,tn,base+next);
 }
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(pts,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));g.setIndex(idx);g.computeVertexNormals();return g;
}
function brushedMetal(color, kind, repeat, roughness, metalness, economy=false) {
 if (kind==='aluminium') {
   const arm=surface('alloy-ard',repeat);
   return new THREE.MeshStandardMaterial({color, metalness,roughness:Math.min(1,roughness*2.22),
     map:detailMap('ship-aluminium-color',repeat,true),normalMap:surface('alloy-normal',repeat),
     normalScale:new THREE.Vector2(.72,.72),roughnessMap:arm,aoMap:arm,aoMapIntensity:.7});
 }
 const tile = 'ship-'+kind;
 const packed = detailMap(tile+'-rough',repeat);
 const scale = kind==='walkway' ? .82 : .53;
 return new THREE.MeshStandardMaterial({color,metalness,roughness,
   map:detailMap(tile+'-color',repeat,true), normalMap:detailMap(tile+'-normal',repeat),
   roughnessMap:packed,aoMap:economy?null:packed,aoMapIntensity:.56,
   normalScale:new THREE.Vector2(scale,scale),emissive:'#293745',emissiveIntensity:.08});
}
function alloyMaterial(c,repeat=1,rough=.3,metal=.68){
 return brushedMetal(c,'aluminium',repeat,rough+.13,metal);
}
function hullAtlasMaterial(c,rough=.37){
 return new THREE.MeshStandardMaterial({color:c,metalness:.60,roughness:rough,
  map:detailMap('ship-v13-livery',1,true),normalMap:detailMap('ship-v9-hull-normal',1),
  roughnessMap:detailMap('ship-v12-alloy-rough',1),aoMap:detailMap('ship-v8-atlas-ao',1),
  normalScale:new THREE.Vector2(.72,.72),aoMapIntensity:.65,emissive:'#263746',emissiveIntensity:.055});
}
function softFabric(c,kind='linen',repeat=3){
 return new THREE.MeshStandardMaterial({color:c,roughness:.92,metalness:0,
   map:detailMap(kind==='linen'?'ship-v12-linen-color':'ship-v7-'+kind+'-color',repeat,true),normalMap:detailMap('ship-v7-'+kind+'-normal',repeat),
   roughnessMap:detailMap('ship-v7-'+kind+'-rough',repeat),aoMap:detailMap('ship-v7-'+kind+'-ao',repeat),
   normalScale:new THREE.Vector2(.44,.44),aoMapIntensity:.35,side:THREE.DoubleSide});
}
// V8 layer clearance is defined in bed coordinates. Drops occur beyond the
// mattress shoulder, never through the middle of the fitted sheet or mattress.
const sm=THREE.MathUtils.smoothstep;
export function clothLayerHeight(kind,x,z){
 const sx=sm(Math.abs(x),3.47,3.92),sz=sm(Math.abs(z),1.63,1.96);
 const fitted=.997+.014*Math.sin(x*3.25+z*4.13)+.012*Math.cos(x*2.85-z*3)-Math.max(sx,sz)*.34;
 if(kind==='fitted')return fitted;
 const tx=sm(-x,3.57,4.0),tz=sm(Math.abs(z),1.67,2.08);
 const diagonal=Math.sin(x*2.4+z*2.35+.75*Math.sin(z*2.9))*.63+
   Math.sin(x*4.7-z*1.8+1.2*Math.sin(x*1.55))*.25+Math.cos(z*7.2+x*2.2)*.12;
 const puff=.055*Math.pow(.5+.5*Math.cos(x*1.85+z*.90),1.6)*Math.pow(.5+.5*Math.sin(z*2.4-x*.43),1.3);
 const raisedFold=.075*Math.exp(-((x+3.05+.17*Math.sin(z*2.1))**2)/.047);
 const quilt=Math.max(fitted+.090,1.205+.11*diagonal+puff+raisedFold-Math.max(tx*.94,tz)*.54);
 if(kind==='quilt')return quilt;
 const edge=sm(Math.abs(z),1.32,1.61);
 return quilt+.055+.143*(.5+.5*Math.sin((x+2.55)*7.5+.62*Math.sin(z*3.2)))*(1-.53*edge)+.024*Math.sin(z*6.6+x*4);
}
function beddingSheet(kind,w,d,cx,N=44,M=32){
 const g=new THREE.PlaneGeometry(w,d,N,M);g.rotateX(-Math.PI/2);
 const p=g.attributes.position;
 for(let k=0;k<p.count;k++){
   let x=p.getX(k),z=p.getZ(k),u=x/(w*.5),v=z/(d*.5);
   const edge=sm(Math.abs(v),.9,1),end=sm(Math.abs(u),.92,1);
   // Keep hem variation small and evaluate height after displacing the vertex.
   x+=end*.014*Math.sin(z*5.1);z+=edge*.022*Math.cos(x*4.5);
   p.setXYZ(k,x,clothLayerHeight(kind,x+cx,z),z);
 }
 g.computeVertexNormals();return g;
}
// Closed envelope pillow, broad filled center, pinched stitching perimeter and
// folded corners. Ring sampling avoids the rounded-box triangulation budget.
export function envelopePillow(seed=0,economy=false){
 const sectors=economy?32:48,rings=economy?6:9,P=[],U=[],C=[],I=[];
 for(const sign of [1,-1]){
  for(let j=0;j<=rings;j++)for(let i=0;i<=sectors;i++){
   const r=j/rings,a=i/sectors*TAU,cs=Math.cos(a),sn=Math.sin(a);
   const cx=Math.sign(cs)*Math.pow(Math.abs(cs),.59),cz=Math.sign(sn)*Math.pow(Math.abs(sn),.59);
   const x=.96*r*cx*(1-.045*Math.cos(a*4+seed)),z=.74*r*cz*(1-.055*Math.cos(a*4-seed));
   const puffy=.31*Math.pow(Math.max(0,1-r*r),.57),dent=.055*Math.exp(-(x*x+(z-.16)**2)*5);
   const pleat=.027*Math.sin(12*a+seed)*Math.pow(r,3)*(1-r)*4;
   const edge=.015*Math.sin(a*4+seed)*r;
   const y=sign*(.027+puffy-dent*(1-r)+pleat)+edge;
   P.push(x,y,z);U.push(.5+x/2,.5+z/1.6);
   const seam=r>.95?.94:r>.8?.97:1;
   C.push(seam,seam*.995,seam*.986);
   if(j<rings&&i<sectors){
    const k=(sign===1?0:(rings+1)*(sectors+1))+j*(sectors+1)+i;
    const a0=k,b=k+1,c=k+sectors+1,d=c+1;
    if(sign===1)I.push(a0,b,c,b,d,c);else I.push(a0,c,b,b,c,d);
   }
  }
 }
 const off=(rings+1)*(sectors+1),last=rings*(sectors+1);
 for(let i=0;i<sectors;i++){const a=last+i,b=a+1;I.push(a,b,a+off,b,b+off,a+off);}
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(P,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(U,2));g.setAttribute('color',new THREE.Float32BufferAttribute(C,3));g.setIndex(I);g.computeVertexNormals();return g;
}
export function buildShipBedding({economy=false}={}){
 const bed=new THREE.Group();bed.name='bed-v7';
 const rLinen=economy?2:3, rMat=2, rEdge=economy?2:1;
 const linen=softFabric('#eee7de','linen',rLinen),duvet=softFabric('#8c3a43','quilt',3),
   mattressMat=softFabric('#b9b0a2','linen',rMat),edgeMat=softFabric('#c9beb4','linen',rEdge);
 duvet.map=detailMap('ship-v10-quilt-color',1,true);duvet.normalMap=detailMap('ship-v9-quilt-normal',1);duvet.normalScale.set(.54,.54);
 const mattress=panel(bed,roundedVolume(7.48,.83,3.60,.36,economy?14:18,(v,h)=>{
   const k=Math.max(0,1-(v.x/h.x)**2)*Math.max(0,1-(v.z/h.z)**2);
   if(v.y>0)v.y+=.09*k+.018*Math.sin(v.x*3+v.z*4);
   v.x+=.018*Math.sin(v.z*3);v.z+=.019*Math.sin(v.x*4+v.y*6);
 }),mattressMat,0,.44,0);
 // Fitted sheet extends below the bulged mattress shoulders, exposes rounded foot.
 const fitted=panel(bed,beddingSheet('fitted',7.84,3.92,0,economy?34:44,economy?26:32),linen,0,0,0);
 // Broad fixed contact darkening where the pillows rest, computed per fitted-sheet vertex.
 const fp=fitted.geometry.attributes.position,fc=[];
 for(let i=0;i<fp.count;i++){
   const xx=fp.getX(i),zz=fp.getZ(i);
   const shade=.16*Math.exp(-((xx-2.55)**2/.78+(Math.abs(zz)-.8)**2/.62));
   fc.push(1-shade,1-shade,1-shade*.94);
 }
 fitted.geometry.setAttribute('color',new THREE.Float32BufferAttribute(fc,3));
 fitted.material=linen.clone();fitted.material.vertexColors=true;
 const blanket=panel(bed,beddingSheet('quilt',5.38,4.18,-1.29,economy?36:48,economy?26:38),duvet,-1.29,0,0);
 // Follow the exact, irregular cloth perimeter with a softened textile hem.
 const G=blanket.geometry.attributes.position,N=economy?36:48,M=economy?26:38,per=[];
 const idx=(i,j)=>j*(N+1)+i,at=k=>[G.getX(k)-1.29,G.getY(k)+.014,G.getZ(k)];
 for(let i=0;i<=N;i++)per.push(at(idx(i,0)));
 for(let j=1;j<=M;j++)per.push(at(idx(N,j)));
 for(let i=N-1;i>=0;i--)per.push(at(idx(i,M)));
 for(let j=M-1;j>0;j--)per.push(at(idx(0,j)));
 per.push(per[0]);
 // Actual 0.044-thick quilt edge stitched to perimeter; never projects
 // through the fitted layer verified below. Double-side textile underside.
 const ep=[],eu=[],ei=[];
 for(let i=0;i<per.length;i++){
   const [x,y,z]=per[i];ep.push(x,y-.014,z,x,y-.058,z);
   eu.push(i/16,1,i/16,0);
   if(i<per.length-1){const k=i*2;ei.push(k,k+1,k+2,k+2,k+1,k+3);}
 }
 const eg=new THREE.BufferGeometry();eg.setAttribute('position',new THREE.Float32BufferAttribute(ep,3));eg.setAttribute('uv',new THREE.Float32BufferAttribute(eu,2));eg.setIndex(ei);eg.computeVertexNormals();
 panel(bed,eg,duvet,0,0,0);
 pipe(bed,economy?duvet:softFabric('#713341','quilt',1),.022,per,economy?100:160,5);
 // Stuffed pillows have a broad depressed center, pushed corners and asymmetric
 // bulging edges (not slab boxes). Real piping follows each rounded edge.
 const pillowMat=linen.clone();pillowMat.vertexColors=true;pillowMat.normalScale.set(.66,.66);
 for(let j=0;j<2;j++){
   const z=j===0?-.82:.78,y=1.12+j*.02,x=2.60-j*.11;
   const pillowG=envelopePillow(j*1.7,economy);
   const m=panel(bed,pillowG,pillowMat,x,y+.025,z);m.rotation.set(.025, j===0?-.08:.13,.04*(j?1:-1));
 }
 // One loosely folded blanket end, asymmetric instead of four uniform bars.
 const throwCloth=panel(bed,beddingSheet('throw',1.16,3.24,-2.57,economy?24:34,economy?20:28),softFabric('#bda98a','linen',2),-2.57,0,0);
 // The throw layer samples the duvet below it; no independent rotation that re-intersects it.
 // A low wooden/metal base anchors the sleep station, with true gaps and legs.
 const baseMat=alloyMaterial('#58636c',1,.45,.53);
 panel(bed,roundedVolume(7.58,.16,3.7,.07,5),baseMat,0,.10,0);
 const head=panel(bed,roundedVolume(.23,1.50,3.52,.11,4),baseMat,3.83,.81,0);
 const headPad=softFabric('#d5c2aa','linen',1);headPad.map=detailMap('ship-v14-bedpad-color',1,true);
 const padded=panel(bed,roundedVolume(.24,.84,3.28,.105,5,(v,h)=>{if(v.x<0)v.x-=.018*Math.cos(v.z*7.5);}),headPad,3.60,1.26,0);
 for(const z of [-1.51,1.51])panel(bed,new THREE.BoxGeometry(.21,.085,.12),edgeMat,3.61,1.58,z);
 
 for(const x of [-3.04,3.04])for(const z of [-1.37,1.37])panel(bed,new THREE.CylinderGeometry(.13,.19,.20,12),baseMat,x,.07,z);
 // Soft travel pouch on deck by foot of the bed, with sewn fabric and
 // zipper seam. Real use trace, separate from sleeping layers.
 const travel=panel(bed,roundedVolume(1.13,.39,.72,.19,5,(v,h)=>{v.y+=.035*Math.cos(v.x*4+v.z*5);}),softFabric('#716b53','linen',2),-3.13,.23,-2.47);
 travel.rotation.y=-.28;
 const zipper=panel(bed,new THREE.BoxGeometry(.80,.021,.035),edgeMat,-3.13,.44,-2.47);zipper.rotation.y=-.28;
 const runner=panel(bed,new THREE.PlaneGeometry(9.80,6.04),new THREE.MeshStandardMaterial({map:detailMap('ship-v13-runner-color',1,true),roughness:.96,metalness:0,emissive:'#21332d',emissiveIntensity:.12}),-.12,.064,.07);
 runner.rotation.x=-Math.PI/2;
 const shadowMat=new THREE.MeshBasicMaterial({map:groundContactMap(),transparent:true,opacity:.94,depthWrite:false});
 const under=panel(bed,new THREE.PlaneGeometry(8.6,4.8),shadowMat,0,.069,0);under.rotation.x=-Math.PI/2;
 bed.userData.beddingV7={clothSurfaceVertices:blanket.geometry.attributes.position.count+fitted.geometry.attributes.position.count+throwCloth.geometry.attributes.position.count,realPillows:2,foldedClothLayers:3,analyticLayerClearance:true,envelopePillows:2,quiltPhysicalEdge:.044};
 return {bed,blanket};
}

// Suspend ornaments from the nearest real branch tip, keeping the angular
// distribution while accounting for the irregular height of each whorl.
function dressSpruce(tree, balls, ballCaps, topStar, outer, brass, wood) {
 const threads=[], positions=[], matrix=new THREE.Matrix4();
 const treeH = tree.userData.treeHeight || 9.85;
 const scaleK = treeH / 9.85;
 const stride=Math.max(1,Math.floor(outer.length/640));
 for(let i=0;i<balls.count;i++){
   balls.getMatrixAt(i,matrix);
   const e=matrix.elements;
   let distance=Infinity,tip;
   for(let j=0;j<outer.length;j+=stride){
     const candidate=outer[j];
     const d=(candidate[0]-e[12])**2+(candidate[1]-e[13]-.24*scaleK)**2+(candidate[2]-e[14])**2;
     if(d>=distance)continue;
     if(positions.some(p=>(candidate[0]-p[0])**2+(candidate[1]-p[1])**2+(candidate[2]-p[2])**2<.10*scaleK*scaleK))continue;
     distance=d;tip=candidate;
   }
   if(!tip)continue;
   positions.push(tip);
   const [x,y,z]=tip, drop=(.22+.03*(i%4))*scaleK;
   balls.setMatrixAt(i,matrix.makeTranslation(x,y-drop,z));
   ballCaps.setMatrixAt(i,matrix.makeTranslation(x,y-drop+.145*scaleK,z));
   threads.push(x,y,z,x,y-drop+.16*scaleK,z);
 }
 balls.instanceMatrix.needsUpdate = true;
 ballCaps.instanceMatrix.needsUpdate = true;
 const wires=new THREE.BufferGeometry();
 wires.setAttribute('position',new THREE.Float32BufferAttribute(threads,3));
 tree.add(new THREE.LineSegments(wires,new THREE.LineBasicMaterial({color:'#c29b64'})));
 const planterR = .58 * scaleK, planterH = .54 * scaleK;
 const planter=panel(tree,new THREE.CylinderGeometry(planterR,planterR*.78,planterH,20),wood,0,planterH*.5,0);
 planter.name='spruce-planter';
 panel(tree,new THREE.CylinderGeometry(planterR*1.04,planterR*1.02,.065*scaleK,20),brass,0,planterH*.95,0);
 panel(tree,new THREE.CylinderGeometry(.055*scaleK,.09*scaleK,.58*scaleK,10),brass,0,treeH - .32*scaleK,0);
 // Embossed folded brass 3D star topper with bright glowing golden sheen.
 const facets=[];
 const starR = .58 * scaleK, starIn = .24 * scaleK, starDepth = .17 * scaleK;
 for(const side of [-1,1])for(let i=0;i<10;i++){
   facets.push(0,0,side*starDepth);
   for(const k of [i,i+side]){
     const a=k*TAU/10+Math.PI/2,r=k%2?starIn:starR;
     facets.push(Math.cos(a)*r,Math.sin(a)*r,0);
   }
 }
 topStar.geometry.dispose();
 topStar.material.dispose();
 topStar.geometry=new THREE.BufferGeometry();
 topStar.geometry.setAttribute('position',new THREE.Float32BufferAttribute(facets,3));
 topStar.geometry.computeVertexNormals();
 topStar.material=new THREE.MeshStandardMaterial({color:'#ffe299',metalness:.55,roughness:.30,emissive:'#e89a2c',emissiveIntensity:.95});
 topStar.position.y=treeH + .22 * scaleK;
 topStar.rotation.y=-.43;
}

export function dressShipWorld(options){
 const steps=shipDetailSteps(options);
 let step;
 do {step=steps.next();} while(!step.done);
 return step.value;
}

// 程序化低饱和深胡桃木拼接舱内木地板贴图（沉稳胡桃木色、清晰暗木纤维与错缝微坡口，彻底去过橙饱和与跑道感）
function makeHardwoodFloorTexture() {
  const c = makeCanvas(); c.width = 512; c.height = 512;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#2f2722';
  ctx.fillRect(0, 0, 512, 512);
  const planks = 8, plankW = 512 / planks;
  // 克制低饱和烟熏胡桃木色板（灰棕/深胡桃/雅褐，杜绝亮橘橙调）
  const tones = ['#4a3f37', '#3f352e', '#51453c', '#39302a', '#463b33', '#4d4139', '#3d332d', '#483d35'];
  for (let i = 0; i < planks; i++) {
    const x = i * plankW;
    const joint = ((i * 173 + 61) % 360) + 70;
    for (const [y0, y1, shift] of [[0, joint, 0], [joint, 512, 3]]) {
      ctx.fillStyle = tones[(i + shift) % tones.length];
      ctx.fillRect(x + 1.5, y0 + 1, plankW - 3, y1 - y0 - 2);
      // 细密自然胡桃木导孔与丝光暗纤维纹理
      for (let g = 0; g < 18; g++) {
        const gx = x + 3 + (g / 18) * (plankW - 6);
        ctx.strokeStyle = g % 3 === 0 ? 'rgba(18,14,11,.28)' : 'rgba(154,142,130,.11)';
        ctx.lineWidth = 1 + (g % 2) * 0.6;
        ctx.beginPath();
        ctx.moveTo(gx, y0 + 1);
        ctx.bezierCurveTo(gx + Math.sin(g + i) * 3, (y0 + y1) * 0.35, gx - Math.cos(g * 1.4 + i) * 3, (y0 + y1) * 0.72, gx, y1 - 1);
        ctx.stroke();
      }
      // 柔和年轮波纹与木节微影
      const knotY = y0 + ((i * 89 + shift * 53) % Math.max(40, y1 - y0 - 24)) + 12;
      const kg = ctx.createRadialGradient(x + plankW * 0.5, knotY, 2, x + plankW * 0.5, knotY, 16);
      kg.addColorStop(0, 'rgba(22,17,13,.26)');
      kg.addColorStop(1, 'rgba(22,17,13,0)');
      ctx.fillStyle = kg;
      ctx.fillRect(x + 2, y0 + 1, plankW - 4, y1 - y0 - 2);
    }
    // 清晰胡桃木板拼缝与端接暗缝
    ctx.fillStyle = 'rgba(11,9,8,.74)';
    ctx.fillRect(x, 0, 2, 512);
    ctx.fillRect(x, joint, plankW, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(7, 9);
  return applyTextureAnisotropy(tex);
}

// 舱内局部暖光池柔和径向贴图（用于圣诞树下与客厅茶几/台灯区域的温润暖光晕，外围地板保持沉稳深胡桃木暗调）
function makeWarmLightPoolTexture() {
  const c = makeCanvas(); c.width = 128; c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
  g.addColorStop(0.00, 'rgba(255, 224, 172, 0.36)');
  g.addColorStop(0.35, 'rgba(242, 188, 122, 0.18)');
  g.addColorStop(0.70, 'rgba(210, 148, 86, 0.06)');
  g.addColorStop(1.00, 'rgba(180, 118, 62, 0.00)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// 暖区编织地毯纹理（酒红底色 + 奶白/琥珀金北欧几何镶边 + 细密羊毛经纬编织肌理）
function makeWovenRugTexture() {
  const c = makeCanvas(); c.width = 512; c.height = 512;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#732c2b';
  ctx.fillRect(0, 0, 512, 512);
  // 细密羊毛织物经纬肌理
  for (let y = 0; y < 512; y += 4) {
    ctx.fillStyle = y % 8 === 0 ? 'rgba(235,204,158,.08)' : 'rgba(28,10,10,.12)';
    ctx.fillRect(0, y, 512, 2);
  }
  for (let x = 0; x < 512; x += 6) {
    ctx.fillStyle = x % 12 === 0 ? 'rgba(255,224,180,.06)' : 'rgba(24,8,8,.08)';
    ctx.fillRect(x, 0, 2, 512);
  }
  // 外层温暖米白/森绿/金线几何边框
  ctx.strokeStyle = '#d9c095'; ctx.lineWidth = 14; ctx.strokeRect(20, 20, 472, 472);
  ctx.strokeStyle = '#254a39'; ctx.lineWidth = 10; ctx.strokeRect(38, 38, 436, 436);
  ctx.strokeStyle = '#c99b4f'; ctx.lineWidth = 4;  ctx.strokeRect(52, 52, 408, 408);
  // 中央低调菱形织纹提花
  ctx.strokeStyle = 'rgba(232,208,166,.32)'; ctx.lineWidth = 3;
  for (let row = 0; row < 4; row++) for (let col = 0; col < 5; col++) {
    const cx = 96 + col * 80, cy = 104 + row * 100;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 28); ctx.lineTo(cx + 24, cy); ctx.lineTo(cx, cy + 28); ctx.lineTo(cx - 24, cy);
    ctx.closePath(); ctx.stroke();
    ctx.fillStyle = 'rgba(208,158,76,.22)';
    ctx.beginPath(); ctx.arc(cx, cy, 5, 0, TAU); ctx.fill();
  }
  // 中央柔和微暗暖调渐晕
  const rg = ctx.createRadialGradient(256, 256, 40, 256, 256, 290);
  rg.addColorStop(0, 'rgba(255,212,150,.10)');
  rg.addColorStop(1, 'rgba(32,10,10,.26)');
  ctx.fillStyle = rg;
  ctx.fillRect(0, 0, 512, 512);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return applyTextureAnisotropy(tex);
}

export function* shipDetailSteps({group,ship,frame,moduleWall,aft,bed,gifts,tree,balls,ballCaps,topStar,outer:twigs,floor,hull,noseCone,wing,wing2,lampHead,economy=false}){
 const baseline=meshBudget(group);
 const inventory={...SHIP_DETAIL_COUNTS};
 const shell=new THREE.Group();shell.name='ship-v6-cabin-details';group.add(shell);
 const steel=newSurface('#b7b7b2','hull',1,.75,economy);
 const patina=newSurface('#967a5f','hull',economy?1:2,.66,economy);
 const matte=new THREE.MeshStandardMaterial({color:'#292c2f',roughness:.79,metalness:.53});
 const rubber=new THREE.MeshStandardMaterial({color:'#161c1d',roughness:.94});
 const bright=new THREE.MeshStandardMaterial({color:'#b7a491',roughness:.39,metalness:.78});
 const lamp=new THREE.MeshBasicMaterial({color:'#b0e2ed'});
 const amber=new THREE.MeshBasicMaterial({color:'#efb65c'});
 const labels=new THREE.MeshBasicMaterial({map:makePlaques(),toneMapped:false});
 if(balls&&ballCaps&&topStar&&twigs) dressSpruce(tree,balls,ballCaps,topStar,twigs,bright,patina);
 // 降饱和高级深胡桃木拼接地板 + 局部暖光池（告别过橙饱和地板，营造深邃观星暖木客厅层次）
 const woodTex = makeHardwoodFloorTexture();
 const walnutFloorMat = new THREE.MeshStandardMaterial({
   color:'#ada59e', map:woodTex, roughness:.60, metalness:.08,
   normalMap:detailMap('ship-v6-deck-normal',10), normalScale:new THREE.Vector2(.24,.24),
   emissive:'#141110', emissiveIntensity:.08
 });
 const walnutFurnitureMat = new THREE.MeshStandardMaterial({
   color:'#5c4b3e', map:woodTex, roughness:.54, metalness:.10
 });
 floor.material.dispose(); floor.material = walnutFloorMat;
 // 统一齐平深胡桃木主甲板台面 (顶面严格位于 y = -3.338)，彻底消除暗黑跑道条纹与荧光侧灯
 panel(shell,roundedVolume(24.6,.062,36.6,.024,3),walnutFloorMat,0,-3.369,1.25);
 // 两侧温润黄铜地板嵌条（低调收边，绝无机场跑道横杠与白亮格灯）
 for(const side of [-1,1]){
   const rail=panel(shell,roundedVolume(.11,.028,36.2,.012,2),patina,side*8.6,-3.332,1.2);
   rail.name='deck-amber-guide';
 }
 // 舱内中前景暖区编织羊毛大地毯 (x: -5.95..+2.65, z: -12.8..-6.0, 顶面精确 y = -3.298)
 const rugMat = new THREE.MeshStandardMaterial({
   color:'#dcd0c2', map:makeWovenRugTexture(), roughness:.95, metalness:0,
   emissive:'#1d0d0b', emissiveIntensity:.12
 });
 const rugTrimMat = softFabric('#e0cfa9','linen',2);
 const areaRug = panel(shell,roundedVolume(8.6,.040,6.8,.018,3),rugMat,-1.65,-3.318,-9.4);
 areaRug.name = 'cabin-warm-area-rug';
 for(const sx of [-1,1]) panel(shell,new THREE.BoxGeometry(.16,.016,6.65),rugTrimMat,-1.65+sx*4.36,-3.330,-9.4);
 // 地板局部暖光池（圣诞树下与客厅茶几/边几台灯处投射柔和暖光晕，外围胡桃木自然沉暗）
 const warmPoolTex = makeWarmLightPoolTexture();
 const poolMat = new THREE.MeshBasicMaterial({
   map: warmPoolTex, transparent: true, opacity: 0.78, depthWrite: false, blending: THREE.AdditiveBlending
 });
 const loungeWarmPool = panel(shell, new THREE.PlaneGeometry(7.2, 6.2), poolMat, -1.85, -3.294, -9.25);
 loungeWarmPool.rotation.x = -Math.PI / 2;
 loungeWarmPool.name = 'cabin-lounge-warm-pool';
 const treeFloorPool = panel(shell, new THREE.PlaneGeometry(8.2, 7.6), poolMat, tree.position.x - 0.15, -3.333, tree.position.z + 0.55);
 treeFloorPool.rotation.x = -Math.PI / 2;
 treeFloorPool.name = 'cabin-tree-warm-pool';
 // Tie the snow gate at z=-24 (10.2 x 4.6, scaled 1.15) to the forward sill.
 // The 1.38 m stone footing sits inside a recessed tray. Landing meets the top step at -3.4.
 panel(shell,new THREE.BoxGeometry(12.48,.48,9.78),matte,0,-5.02,-26.17);
 // The side wings run 5.77 local units behind the pillars, beyond the original plinth.
 panel(shell,new THREE.BoxGeometry(11.738,1.38,3.90),matte,0,-4.09,-28.9975);
 panel(shell,new THREE.BoxGeometry(11.49,.368,3.90),steel,0,-3.216,-28.9975);
 panel(shell,new THREE.BoxGeometry(12.48,1.38,4.28),matte,0,-4.09,-19.14);
 const beams=[],guideLights=[],flanges=[];
 for(const sign of [-1,1]){
   const edge=sign*6.06;
   beams.push({p:[edge,-4.09,-26.17],s:[.36,1.38,9.78]});
   flanges.push({p:[edge,-3.345,-24.055],s:[.41,.11,14.01]});
   for(let j=0;j<10;j++){
     const z=-17.76-1.43*j;
     beams.push({p:[edge,-2.94,z],s:[.13,.74,.13]});
     guideLights.push({p:[edge,-2.535,z],s:[.136,.07,.136]});
     if(j<3)flanges.push({p:[sign*3.71,-3.392,z+.14],s:[.13,.016,.82]});
   }
   beams.push({p:[edge,-2.68,-24.195],s:[.11,.084,13.05]});
   guideLights.push({p:[edge,-2.747,-24.195],s:[.05,.05,13.05]});
   guideLights.push({p:[sign*3.36,-3.384,-19.053],s:[.056,.032,4.04]});
 }
 for(let j=0;j<9;j++)flanges.push({p:[0,-3.392,-17.22-j*.36],s:[6.52,.016,.029]});
 batch(shell,new THREE.BoxGeometry(1,1,1),steel,beams,true);
 batch(shell,new THREE.BoxGeometry(1,1,1),patina,flanges,true);
 batch(shell,new THREE.BoxGeometry(1,1,1),amber,guideLights,true);
 // Local floor bounce under the desk lamps, visible even without postprocessing.
 batch(shell,new THREE.PlaneGeometry(1,1),poolMat,[
   {p:[-10.18,-3.331,-6.88],r:[-Math.PI/2,0,0],s:[5.89,5.36,1]},
   {p:[11.39,-3.331,-5.46],r:[-Math.PI/2,0,0],s:[6.65,5.7,1]}]);
 // Grounded panoramic observatory cabin shell: forward knee-wall coaming flanking the viewport,
 // floor anchor stanchions, and high vaulted ceiling hull ribs (well above camera sightline so
 // no horizontal beams ever slice the panoramic view of Earth, mountains & 38k stars).
 for(const side of [-1,1]){
   // Forward lower bulkhead coaming connecting viewport flanks cleanly to port/starboard walls.
   panel(shell,roundedVolume(10.8,1.58,.58,.12,3),steel,side*17.85,-2.60,-17.0);
   panel(shell,roundedVolume(10.9,.18,.78,.05,2),patina,side*17.85,-1.74,-16.95);
   panel(shell,new THREE.BoxGeometry(10.2,.055,.08),amber,side*17.85,-3.22,-16.66);
   // Sleek structural vertical corner mullion & diagonal viewport deck buttress.
   panel(shell,roundedVolume(.48,19.4,.58,.08,2),steel,side*22.9,6.3,-17.0);
   const strut=panel(shell,new THREE.BoxGeometry(.34,2.45,.42),patina,side*12.55,-2.52,-16.05);
   strut.rotation.x=-.46;
   // High overhead corner haunch gusset framing the vaulted glass canopy ceiling.
   pipe(shell,patina,.16,[[side*12.55,16.8,-17.0],[side*17.4,17.4,-17.0],[side*22.9,14.8,-17.0]],12,6);
 }
 // High vaulted cathedral observatory hull ribs (peak y=20.6 clears camera & planet completely — zero stacked bars).
 for(const z of [-16.9,-4.0,19.0]){
   const peakY = z > -10 && z < 10 ? 20.6 : 19.6;
   pipe(shell,steel,.20,[[-23.1,3.2,z],[-21.4,12.2,z],[-13.5,18.2,z],[0,peakY,z],[13.5,18.2,z],[21.4,12.2,z],[23.1,3.2,z]],economy?18:28,6);
   pipe(shell,patina,.065,[[-20.8,11.9,z-.20],[-13.2,17.8,z-.20],[0,peakY-.35,z-.20],[13.2,17.8,z-.20],[20.8,11.9,z-.20]],economy?14:22,5);
 }
 for(const sx of [-1,1]){
   panel(shell,new THREE.BoxGeometry(.24,.30,37.2),steel,sx*13.4,16.8,1.2);
   panel(shell,new THREE.BoxGeometry(.08,.07,35.4),amber,sx*13.2,16.58,1.2);
 }
 // 丰富饱满的观星客厅家具布局（严贴地毯顶面 -3.298 与木地板 -3.338，无跑道空旷感且绝不遮挡星海山脉）：
 // 1) 左侧酒红绒面沙发 + 三只撞色抱枕 + 针织搭毯 + 黄铜边几暖灯
 const lounge=new THREE.Group();lounge.name='cabin-lounge-sofa';lounge.position.set(-5.45,-3.298,-10.75);lounge.rotation.y=.52;shell.add(lounge);
 const upholstery=softFabric('#843237','linen',2);
 const creamFabric=softFabric('#e6dac2','linen',2);
 const pineFabric=softFabric('#234c38','linen',2);
 const goldVelvet=softFabric('#cfa052','linen',2);
 // 实木脚严贴地毯 y=0
 for(const sx of [-1.52,1.52])for(const sz of [-.52,.52])panel(lounge,new THREE.CylinderGeometry(.065,.045,.18,8),walnutFurnitureMat,sx,.09,sz);
 panel(lounge,roundedVolume(3.6,.24,1.45,.08,3),walnutFurnitureMat,0,.28,0);
 panel(lounge,roundedVolume(3.42,.38,1.34,.15,4),upholstery,0,.58,.04);
 panel(lounge,roundedVolume(3.42,.74,.36,.14,4),upholstery,0,1.04,-.50);
 for(const sx of [-1,1])panel(lounge,roundedVolume(.32,.66,1.38,.11,3),upholstery,sx*1.74,.68,0);
 // 沙发抱枕与搭毯
 const pil1=panel(lounge,roundedVolume(.64,.52,.22,.09,3),creamFabric,-1.05,.96,-.26);pil1.rotation.set(-.18,.24,.12);
 const pil2=panel(lounge,roundedVolume(.56,.48,.20,.08,3),pineFabric,.08,.94,-.28);pil2.rotation.set(-.15,-.10,-.08);
 const pil3=panel(lounge,roundedVolume(.58,.50,.20,.08,3),goldVelvet,1.08,.95,-.26);pil3.rotation.set(-.16,-.22,-.10);
 panel(lounge,roundedVolume(.48,.42,.88,.08,3),creamFabric,-1.76,.92,.08);
 // 沙发侧圆木黄铜边几与柔光台灯
 panel(lounge,new THREE.CylinderGeometry(.56,.58,.08,18),walnutFurnitureMat,2.45,.66,.35);
 panel(lounge,new THREE.CylinderGeometry(.09,.18,.62,12),patina,2.45,.31,.35);
 panel(lounge,new THREE.CylinderGeometry(.14,.18,.28,14),amber,2.45,.84,.35);
 if(economy)flattenFittings(shell,lounge);

 // 2) 地毯中央胡桃木黄铜圆形茶几 + 暖光琉璃烛灯 + 双杯热可可 + 精装星图画册（构图核心暖区，严贴地毯 y=-3.298）
 const coffee=new THREE.Group();coffee.name='cabin-coffee-table';coffee.position.set(-1.55,-3.298,-9.25);shell.add(coffee);
 for(let i=0;i<4;i++){
   const a=i*Math.PI/2+Math.PI/4;
   panel(coffee,new THREE.CylinderGeometry(.055,.040,.72,8),patina,Math.cos(a)*.88,.36,Math.sin(a)*.88);
 }
 panel(coffee,new THREE.CylinderGeometry(1.06,1.06,.06,24),walnutFurnitureMat,0,.24,0);
 panel(coffee,new THREE.CylinderGeometry(1.26,1.24,.09,28),walnutFurnitureMat,0,.74,0);
 const tableRim=panel(coffee,new THREE.TorusGeometry(1.25,.032,6,28),patina,0,.745,0);tableRim.rotation.x=Math.PI/2;
 // 桌面黄铜托盘 + 玻璃暖光烛台
 panel(coffee,new THREE.CylinderGeometry(.42,.40,.03,18),patina,.10,.80,-.06);
 panel(coffee,new THREE.CylinderGeometry(.12,.14,.32,12),new THREE.MeshBasicMaterial({color:'#ffcb75'}),.10,.98,-.06);
 panel(coffee,new THREE.CylinderGeometry(.17,.17,.36,14,1,true),new THREE.MeshStandardMaterial({color:'#ffe4b8',transparent:true,opacity:.32,roughness:.18}),.10,.99,-.06);
 // 两只假日热可可陶瓷杯与精装书
 for(const [mx,mz,col] of [[-.52,.36,'#8d3330'],[-.24,.56,'#e8dec8']]){
   panel(coffee,new THREE.CylinderGeometry(.10,.085,.17,12),new THREE.MeshStandardMaterial({color:col,roughness:.35}),mx,.875,mz);
   panel(coffee,new THREE.CylinderGeometry(.082,.082,.015,10),new THREE.MeshStandardMaterial({color:'#3c2214',roughness:.5}),mx,.95,mz);
 }
 const artBook=panel(coffee,roundedVolume(.56,.08,.42,.015,2),new THREE.MeshStandardMaterial({color:'#2c4a64',roughness:.72}),.58,.825,.32);
 artBook.rotation.y=-.34;
 if(economy)flattenFittings(shell,coffee);

 // 3) 左前景奶油绒面单人休闲扶手椅 + 窗边暖驼针织圆坐墩（丰富前景客厅层次，不留空跑道）
 const armchair=new THREE.Group();armchair.name='cabin-accent-armchair';armchair.position.set(-3.65,-3.298,-6.55);armchair.rotation.y=.92;shell.add(armchair);
 for(const sx of [-.52,.52])for(const sz of [-.48,.48])panel(armchair,new THREE.CylinderGeometry(.055,.038,.20,8),walnutFurnitureMat,sx,.10,sz);
 panel(armchair,roundedVolume(1.38,.26,1.28,.10,3),walnutFurnitureMat,0,.30,0);
 panel(armchair,roundedVolume(1.26,.34,1.16,.14,4),creamFabric,0,.56,.04);
 panel(armchair,roundedVolume(1.26,.72,.28,.12,4),creamFabric,0,1.02,-.46);
 for(const sx of [-1,1])panel(armchair,roundedVolume(.24,.54,1.14,.09,3),creamFabric,sx*.64,.70,0);
 const acPil=panel(armchair,roundedVolume(.48,.40,.18,.08,3),upholstery,0,.92,-.24);acPil.rotation.x=-.20;
 if(economy)flattenFittings(shell,armchair);

 const pouf=new THREE.Group();pouf.name='cabin-knit-pouf';pouf.position.set(.48,-3.298,-11.45);shell.add(pouf);
 panel(pouf,new THREE.CylinderGeometry(.56,.52,.44,20),goldVelvet,0,.22,0);
 panel(pouf,new THREE.TorusGeometry(.54,.045,8,20),creamFabric,0,.42,0).rotation.x=Math.PI/2;
 if(economy)flattenFittings(shell,pouf);

 // 4) 舷窗下沿低矮胡桃木观星矮柜（高度仅 0.72 远低于窗框视野，配暖光小烛杯与折毯）
 const bench=new THREE.Group();bench.name='cabin-window-credenza';bench.position.set(-.85,-3.338,-15.35);shell.add(bench);
 for(const sx of [-2.35,0,2.35])for(const sz of [-.42,.42])panel(bench,new THREE.CylinderGeometry(.048,.040,.66,8),patina,sx,.33,sz);
 panel(bench,roundedVolume(5.2,.12,1.10,.03,2),walnutFurnitureMat,0,.69,0);
 panel(bench,roundedVolume(4.9,.08,.96,.02,2),walnutFurnitureMat,0,.28,0);
 for(const [vx,vz,vh] of [[-1.65,.12,.18],[-1.42,-.06,.14],[1.52,.08,.20]]){
   panel(bench,new THREE.CylinderGeometry(.075,.082,vh,10),amber,vx,.75+vh*.5,vz);
 }
 panel(bench,roundedVolume(1.18,.22,.72,.08,3),upholstery,.45,.86,0);
 panel(bench,roundedVolume(1.06,.18,.64,.07,3),creamFabric,.42,1.02,.04);
 if(economy)flattenFittings(shell,bench);

 // 右前景圣诞树红金编织圆毯台（顶面精确 y = -3.2525，与暖木地板及中央编织地毯和谐呼应）
 const tx = tree.position.x, tz = tree.position.z;
 const treeRug=panel(shell,new THREE.CylinderGeometry(2.22,2.35,.045,32),softFabric('#6e2c2e','linen',2),tx,-3.275,tz);
 panel(shell,new THREE.TorusGeometry(2.20,.040,6,32),patina,tx,-3.248,tz).rotation.x=Math.PI/2;
 for(const [dx,dz,sc,rot,col,rib] of [[-1.12,1.10,.58,.38,'#c79d52','#7e3532'],[1.18,1.02,.52,-.44,'#345c4c','#e6d9bc'],[0.42,1.52,.48,.18,'#8c302e','#ebdcb9']]){
   const mini=giftBox(col,rib);mini.position.set(tx+dx,-3.2525,tz+dz);mini.scale.setScalar(sc);mini.rotation.y=rot;
   mini.traverse(o=>{o.userData.shipV6Static=true;});
   flattenFittings(shell,mini);
 }
 yield;
 // Real side utility recesses, bevelled panels/worn edges, inset brass tubes and
 // windows with separated inner luminous surfaces rather than painted discs.
 const walls=[];
 const cabinWallSkin=new THREE.MeshStandardMaterial({color:'#d8cfc1',map:detailMap('ship-v13-wall-color',1,true),roughness:.68,metalness:.20,emissive:'#8e8066',emissiveIntensity:.29});
 const lightCover=new THREE.MeshBasicMaterial({color:'#f5dab0'});
 const cabinWindowOpts={color:'#426679',emissive:'#284756',emissiveIntensity:.16,metalness:.34,roughness:.23};
 const cabinWindowGlass=economy?new THREE.MeshStandardMaterial(cabinWindowOpts):new THREE.MeshPhysicalMaterial({...cabinWindowOpts,clearcoat:1});
 for(const side of [-1,1]){
   const w=new THREE.Group();w.position.set(side*23,-2.9,-4);w.rotation.y=-side*Math.PI/2;
   w.name=side===-1?'port-service-wall':'starboard-service-wall';shell.add(w);walls.push(w);
   panel(w,roundedVolume(23.5,5.8,.38,.14,3),cabinWallSkin,0,2.9,-.12);
   const pp=[],bs=[],vs=[];
   for(let i=0;i<8;i++){
     const x=(i-3.5)*2.76,y=1.2+((i%2)*.08);
     pp.push({p:[x,y,0],c:i%3===0?'#a58865':'#bdc1b8'});
     for(const dx of [-1.02,1.02])for(const dy of [-.66,.66])bs.push({p:[x+dx,y+dy,.19],r:[Math.PI/2,0,0]});
     for(let j=0;j<3;j++)vs.push({p:[x-.25,y-.24+j*.18,.26]});
   }
   batch(w,roundedVolume(2.6,1.84,.31,.09,3),cabinWallSkin,pp,economy);
   batch(w,new THREE.CylinderGeometry(.066,.066,.045,8),bright,bs,economy);
   batch(w,new THREE.BoxGeometry(1.18,.063,.13),rubber,vs,economy);
   for(let i=0;i<3;i++){
     const x=(i-1)*6.7,y=3.65;
     const rim=panel(w,roundedVolume(3.72,2.35,.48,.22,economy?3:6),patina,x,y,.02);
     panel(w,roundedVolume(3.28,1.93,.22,.10,economy?3:6),rubber,x,y,.29);
     const p=panel(w,roundedVolume(3.05,1.68,.13,.055,economy?4:6),cabinWindowGlass,x,y,.44);
     panel(w,new THREE.BoxGeometry(2.25,.032,.025),lamp,x-.12,y+.59,.52);
     panel(w,new THREE.BoxGeometry(.065,1.76,.17),patina,x,y,.50);
     // Structural window bail and retaining brackets.
     pipe(w,bright,.065,[[x-1.62,y-.85,.57],[x-1.44,y-1.04,.72],[x+1.43,y-1.04,.72],[x+1.62,y-.85,.57]],12);
   }
   // Actual luminous recessed strip above viewports; soft amber practical
   // and nonmetal wall paint make the cabin a warm occupied room.
   for(let i=0;i<3;i++){
    const x=(i-1)*6.7;
    panel(w,new THREE.BoxGeometry(3.10,.13,.16),rubber,x,4.91,.49);
    panel(w,new THREE.BoxGeometry(2.93,.075,.025),lightCover,x,4.90,.585);
   }
   for(let i=0;i<2;i++){
     const y=5.05+i*.31;
     pipe(w,i===0?patina:steel,.095,[[-10.9,.5,.45],[-10.9,y-.22,.45],[-10.45,y,.45],[10.1,y,.45],[10.65,y-.34,.45]],economy?34:48);
     for(let j=0;j<8;j++)panel(w,new THREE.BoxGeometry(.19,.29,.35),matte,(j-3.5)*2.73,y,.49);
   }
   label(w,labels,side===-1?4:3,2.9,.72,[-8.4,5.06,.36]);
   yield;
 }
 // On economy group identical mirrored fittings into common material batches;
 // their low-detail walls remain fixed, no change to any interaction registration.
 if(economy)for(const w of walls)flattenFittings(shell,w);
 // Central panoramic viewport border aligned to high vaulted arch (zero center-bar slicing).
 const fS=[];
 for(const y of [-5.4,15.6])for(let i=0;i<20;i++)fS.push({p:[-11.9+i*1.25,y,.42],r:[Math.PI/2,0,0]});
 for(const x of [-12.5,12.5])for(let i=0;i<18;i++)fS.push({p:[x,-4.95+i*1.18,.44],r:[Math.PI/2,0,0]});
 batch(frame,new THREE.CylinderGeometry(.085,.085,.07,8),bright,fS,economy);inventory.viewportFasteners=fS.length;
 for(const x of [-11.85,11.85])panel(frame,new THREE.BoxGeometry(.13,20.2,.16),rubber,x,5.1,.38);
 for(const y of [-4.74,15.05])panel(frame,new THREE.BoxGeometry(22.8,.11,.12),rubber,0,y,.38);
 label(frame,labels,0,5.2,.78,[0,16.15,.18]);
 label(moduleWall,labels,1,4.3,.74,[0,6.12,.12]);
 label(moduleWall,labels,2,3.1,.66,[-3.75,-2.7,.34]);
 // New custom bed already contains true soft drape, pillows and support.
 // Do not add the v6 eight straight stripe-like quilt pipes over its fabric.
 inventory.quiltSeams=1;
 if(bed.userData.beddingV7)Object.assign(inventory,bed.userData.beddingV7);
 const bedside=new THREE.Group();bedside.position.set(lampHead.position.x,-3.38,lampHead.position.z);shell.add(bedside);
 panel(bedside,roundedVolume(2.05,1.32,1.6,.13,4),steel,0,.68,0);
 panel(bedside,roundedVolume(1.81,1.12,.12,.045,4),matte,0,.68,.81);
 for(let i=0;i<2;i++){
   panel(bedside,roundedVolume(1.55,.45,.08,.035,3),i===0?steel:patina,0,.42+i*.51,.90);
   pipe(bedside,bright,.05,[[-.4,.42+i*.51,.99],[-.35,.42+i*.51,1.09],[.35,.42+i*.51,1.09],[.4,.42+i*.51,.99]],10);
 }
 panel(bedside,new THREE.CylinderGeometry(.36,.43,.13,18),patina,0,1.42,0);
 // Compact reading lamp with a grounded stem and shade (not a floating
 // ceiling shade or a pole blocking the mattress). A diary and mug are
 // intentionally asymmetric evidence of habitation.
 panel(bedside,new THREE.CylinderGeometry(.06,.085,.73,10),bright,0,1.80,0);
 lampHead.position.y=-3.38+2.33;
 lampHead.visible=false;
 const shadeMat=new THREE.MeshStandardMaterial({color:'#ecd3ab',map:detailMap('ship-v15-lampshade-color',1,true),roughness:.88,metalness:0,emissive:'#e1a75e',emissiveIntensity:.32,side:THREE.DoubleSide});
 const shade=panel(bedside,new THREE.CylinderGeometry(.22,.48,.56,16,1,true),shadeMat,0,2.36,0);
 const topTrim=panel(bedside,new THREE.TorusGeometry(.222,.018,5,16),patina,0,2.64,0);topTrim.rotation.x=Math.PI/2;
 const lowerTrim=panel(bedside,new THREE.TorusGeometry(.48,.023,5,16),patina,0,2.08,0);lowerTrim.rotation.x=Math.PI/2;
 const lit=new THREE.MeshBasicMaterial({color:'#ffdbad'});
 const bulb=panel(bedside,new THREE.SphereGeometry(.13,10,6),lit,0,2.21,0);
 if(!economy){const practical=new THREE.PointLight('#ffd4a1',5.8,5.4,2);practical.position.set(0,2.03,.08);bedside.add(practical);}
 // Low-end lighting uses a localized warm radial decal, not an additional
 // dynamically evaluated point light in every StandardMaterial shader.
 else {
  const c=makeCanvas();c.width=c.height=64;const ctx=c.getContext('2d');
  const g=ctx.createRadialGradient(32,32,2,32,32,31);g.addColorStop(0,'rgba(255,184,99,.44)');g.addColorStop(.4,'rgba(255,178,83,.22)');g.addColorStop(1,'rgba(255,153,61,0)');ctx.fillStyle=g;ctx.fillRect(0,0,64,64);
  const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;
  const beam=panel(bedside,new THREE.PlaneGeometry(1.9,1.48),new THREE.MeshBasicMaterial({map:t,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending}),0,1.367,0);beam.rotation.x=-Math.PI/2;
 }
 inventory.economyBakedPractical=economy;inventory.economyPackedAO=economy;
 const switchPlate=panel(bedside,new THREE.BoxGeometry(.22,.036,.14),matte,.71,1.36,.49);
 panel(bedside,new THREE.BoxGeometry(.10,.028,.09),amber,.71,1.39,.49);
 const diary=new THREE.MeshStandardMaterial({color:'#824532',roughness:.89});
 const paper=new THREE.MeshStandardMaterial({color:'#d5c6a9',roughness:.94});
 const noteG=new THREE.PlaneGeometry(.35,.23,4,3);
 const notePos=noteG.attributes.position;
 for(let k=0;k<notePos.count;k++){const x=notePos.getX(k),y=notePos.getY(k);notePos.setZ(k,.014*Math.sin(x*13+y*7)+.02*Math.pow(x/.175,2));}
 noteG.computeVertexNormals();
 const note=panel(bedside,noteG,new THREE.MeshStandardMaterial({color:'#e1d4ad',roughness:.91,side:economy?THREE.FrontSide:THREE.DoubleSide}),-.40,1.37,-.47);note.rotation.set(-Math.PI/2,0,.16);
 const book=new THREE.Group();book.position.set(.55,1.39,-.29);book.rotation.y=-.28;bedside.add(book);
 panel(book,new THREE.BoxGeometry(.55,.095,.39),paper,0,.052,0);
 panel(book,new THREE.BoxGeometry(.59,.034,.42),diary,0,.115,0);
 const cover=panel(book,new THREE.PlaneGeometry(.55,.39),new THREE.MeshStandardMaterial({map:detailMap('ship-v11-log-color',1,true),roughness:.94}),0,.133,0);cover.rotation.x=-Math.PI/2;
 panel(book,new THREE.BoxGeometry(.59,.029,.42),diary,0,0,0);
 panel(book,new THREE.BoxGeometry(.035,.14,.42),diary,-.28,.058,0);
 for(let i=0;i<4;i++)panel(book,new THREE.BoxGeometry(.49,.004,.007),matte,0,.026+i*.019,.198);
 panel(book,new THREE.BoxGeometry(.035,.014,.115),amber,.14,.137,.188);
 const ceramic=new THREE.MeshStandardMaterial({color:'#e1e7e2',map:detailMap('ship-v15-ceramic-color',1,true),roughness:.30,metalness:.04});
 panel(bedside,new THREE.CylinderGeometry(.14,.115,.23,16,1,true),ceramic,-.62,1.46,.24);
 panel(bedside,new THREE.CircleGeometry(.127,16),matte,-.62,1.535,.24).rotation.x=-Math.PI/2;
 const lip=panel(bedside,new THREE.TorusGeometry(.14,.012,5,16),ceramic,-.62,1.575,.24);lip.rotation.x=Math.PI/2;
 const handle=panel(bedside,new THREE.TorusGeometry(.073,.019,6,12),ceramic,-.78,1.46,.24);handle.rotation.y=0;
 flattenFittings(bedside,book);
 inventory.livedInCabinProps=3;
 label(bedside,labels,6,1.28,.32,[0,.68,.99]);
 if(economy)flattenFittings(shell,bedside);
 // Gift paper fold seams; preserve v4 touch registry on every added piece.
 if(!economy){
   const foldMat=new THREE.LineBasicMaterial({color:'#b49c73',transparent:true,opacity:.47});
   for(const gift of gifts){
     const points=[];
     for(const z of [-1,1])for(const x of [-1,1]){
       points.push(new THREE.Vector3(x*.48,.025,z*.507),new THREE.Vector3(x*.31,.18,z*.507));
       points.push(new THREE.Vector3(x*.48,.73,z*.507),new THREE.Vector3(x*.31,.59,z*.507));
     }
     const line=new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(points),foldMat);
     gift.add(line);line.userData.gift=gift;
   }
 }
 inventory.giftFoldSeams=gifts.length*8;
 yield;
 // Pressure hull and blunt nose share the same stations at the join.
 hull.geometry.dispose();hull.geometry=loft(-6.65,6.0,economy?20:28,economy?13:18);hull.rotation.set(0,0,0);hull.position.set(0,0,0);
 hull.material=hullAtlasMaterial('#f0f1e9',.56);hull.name='ship-v7-pressure-hull';
 noseCone.geometry.dispose();noseCone.geometry=loft(6.0,10.12,economy?20:28,economy?7:10);noseCone.rotation.set(0,0,0);noseCone.position.set(0,0,0);
 noseCone.material=hullAtlasMaterial('#d3e3e4',.52);
 if(economy){hull.userData.shipV6Static=true;noseCone.userData.shipV6Static=true;}
 const darkAlloy=alloyMaterial('#395b70',1,.48,.53),silver=alloyMaterial('#d9e5e8',1,.36,.60),panelA=alloyMaterial('#bcd0d5',1,.44,.56),panelB=alloyMaterial('#839da9',1,.39,.64);
 const gasket=new THREE.MeshStandardMaterial({color:'#111c27',roughness:.89,metalness:.2,emissive:'#182733',emissiveIntensity:.16});
 const panels=[];
 // Irregular staggered plate intervals, with broader lightly shaded armor
 // plates rather than equally sized, black checkerboard stickers.
 const intervals=[[-5.64,-4.23],[-4.15,-2.60],[-2.02,-.04],[.04,1.64],[1.72,3.73],[3.81,4.95],[5.54,7.07]];
 for(let j=0;j<intervals.length;j++){
   const [x0,x1]=intervals[j];
   for(let k=0;k<8;k++){
     if(k===0||k===4)continue;
     const a=(k-.5)*TAU/8+.032;
     const mat=(j*3+k)%5===0?panelB:panelA;
     const stagger=(k%2)*.065;
     panels.push(panel(ship,armorPanel(x0+stagger,x1-stagger,a,a+TAU/8-.064,.038+((j+k)%3)*.013,economy),mat,0,0,0));
   }
 }
 inventory.raisedHullPanels=panels.length;
 // Seat four fasteners on the actual raised vertices of each 4×3 flange.
 // Their normals follow both the hull taper and the flat underside.
 const bandX=[-5.94,-2.31,5.25],riv=[],wash=[];
 const up=new THREE.Vector3(0,1,0),seat=new THREE.Vector3(),normal=new THREE.Vector3();
 for(const x of bandX){
   for(let i=0;i<12;i++){
     const flange=armorPanel(x-.24,x+.22,i*TAU/12+.014,(i+1)*TAU/12-.014,.083,true);
     panel(ship,flange,i%3===0?silver:panelB,0,0,0);
     for(const vertex of [5,6,13,14]){
       seat.fromBufferAttribute(flange.attributes.position,vertex);
       normal.fromBufferAttribute(flange.attributes.normal,vertex);
       const q=new THREE.Quaternion().setFromUnitVectors(up,normal);
       wash.push({p:seat.addScaledVector(normal,.009).toArray(),q});
       riv.push({p:seat.addScaledVector(normal,.027).toArray(),q});
     }
   }
 }
 inventory.serviceCollars=bandX.length;inventory.collarSegments=36;
 // Bolt head: black gasket shadows, bright hex top. Larger than v6's
 // almost invisible .048 fasteners but proportionate to the segmented shell.
 batch(ship,new THREE.CylinderGeometry(.076,.076,.023,economy?5:8),gasket,wash,economy);
 batch(ship,new THREE.CylinderGeometry(.048,.055,.036,economy?5:6),silver,riv,economy);
 inventory.hullRivets=riv.length;inventory.distinctRivetWashers=wash.length;
 // External cryogenic propellant conduits with mounting clamps along upper/lower hull flanks,
 // plus bow/stern RCS attitude thruster quads & dorsal high-gain telemetry dish mast.
 const clamps=[],rcsPods=[];
 for(const side of [-1,1]){
   const upperRun=[],lowerRun=[];
   for(const x of [-5.85,-4.1,-2.2,0.2,2.4,4.7,5.4]){
     upperRun.push(hullPoint(x,side>0?.78:Math.PI-.78,.11).toArray());
     lowerRun.push(hullPoint(x,side>0?-.78:-Math.PI+.78,.11).toArray());
     const pU=hullPoint(x,side>0?.78:Math.PI-.78,.10);
     clamps.push({p:pU.toArray(),r:[0,0,0]});
   }
   pipe(ship,silver,.055,upperRun,economy?14:22,6);
   pipe(ship,patina,.048,lowerRun,economy?14:22,6);
   for(const x of [-5.1,6.45]){
     const pr=hullPoint(x,side>0?.42:Math.PI-.42,.12);
     rcsPods.push({p:pr.toArray(),r:[0,side>0?0:Math.PI,0]});
   }
 }
 batch(ship,new THREE.BoxGeometry(.16,.18,.18),gasket,clamps,economy);
 batch(ship,roundedVolume(.46,.24,.28,.06,2),darkAlloy,rcsPods,economy);
 // Dorsal high-gain dish & telemetry spire atop forward habitation deck.
 panel(ship,new THREE.CylinderGeometry(.055,.085,.92,8),silver,4.15,2.85,0);
 const dish=panel(ship,new THREE.SphereGeometry(.62,16,8,0,TAU,0,.85),silver,4.28,3.34,0);
 dish.rotation.set(0,0,-.62);
 panel(ship,new THREE.CylinderGeometry(.024,.024,.46,6),bright,4.48,3.46,0).rotation.z=-.62;
 panel(ship,new THREE.SphereGeometry(.075,8,6),new THREE.MeshBasicMaterial({color:'#ff684a'}),4.15,3.78,0);
 yield;
 // Distinct modular superstructure: broad habitation block + stepped forward
 // command cabin + exposed radiator recess. This breaks the capsule silhouette.
 function modulePrism(length,height,depth){
   // Tapered structural habitation pressure vessel with compound curved
   // roof sections, not a flat rectangular extruded box.
   const stations=[[-.50,.50,.72],[-.39,.86,.92],[-.20,1,1],[.19,1,1],[.39,.85,.91],[.5,.46,.72]];
   const rings=12,P=[],U=[],I=[];
   for(let j=0;j<stations.length;j++){
    const [x,w,h]=stations[j];
    for(let i=0;i<=rings;i++){
     const a=i/rings*TAU,sy=Math.sin(a),cz=Math.cos(a);
     const y=height*.5*(sy<0?sy*.65:Math.pow(sy,.72))*h;
     const z=depth*.5*Math.sign(cz)*Math.pow(Math.abs(cz),.71)*w;
     P.push(x*length,y,z);U.push(x+.5,.5+y/height);
     if(j<stations.length-1&&i<rings){const k=j*(rings+1)+i;I.push(k,k+rings+1,k+1,k+1,k+rings+1,k+rings+2);}
    }
   }
   for(const j of [0,stations.length-1]){
    const k=P.length/3;P.push(stations[j][0]*length,0,0);U.push(j?1:0,.5);
    for(let i=0;i<rings;i++){const a=j*(rings+1)+i;I.push(k,...(j?[a+1,a]:[a,a+1]));}
   }
   const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(P,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(U,2));g.setIndex(I);g.computeVertexNormals();return g;
 }
 const moduleSkin=alloyMaterial('#d1dfe7',1,.44,.63);
 moduleSkin.map=detailMap('ship-v11-module-color',1,true);
 panel(ship,modulePrism(4.72,1.05,2.65),moduleSkin,-.82,2.24,0);
 panel(ship,modulePrism(3.2,.83,2.37),moduleSkin,-.92,2.63,0);
 panel(ship,modulePrism(3.45,.91,1.83),moduleSkin,3.26,2.10,0);
 panel(ship,modulePrism(4.8,.53,1.69),darkAlloy,-.75,-1.30,0);
 const cPanels=[],radiator=[];
 for(const side of [-1,1]){
   for(let i=0;i<5;i++){
     cPanels.push({p:[-2.2+i*.50,2.63,side*1.22]});
     radiator.push({p:[1.75+i*.52,2.36,side*.96]});
   }
 }
 batch(ship,new THREE.BoxGeometry(.42,.30,.06),gasket,cPanels,economy);
 batch(ship,new THREE.BoxGeometry(.30,.075,.08),bright,radiator,economy);
 inventory.dorsalHabitationModules=3;
 const armoredDoors=[],ventRidges=[],hinges=[];
 for(const side of [-1,1]){
   armoredDoors.push({p:[-.87,2.56,side*1.25],s:[1.04,1,1]},{p:[3.18,2.17,side*.99],s:[.90,1,1]});
   for(let j=0;j<7;j++)ventRidges.push({p:[-1.48+j*.20,2.51,side*1.31]});
   for(const y of [2.39,2.78])hinges.push({p:[-.18,y,side*1.32]});
 }
 batch(ship,roundedVolume(1.46,.52,.11,.045,2),panelB,armoredDoors,economy);
 batch(ship,new THREE.BoxGeometry(.064,.29,.06),gasket,ventRidges,economy);
 batch(ship,new THREE.BoxGeometry(.12,.10,.072),silver,hinges,economy);
 inventory.dorsalRaisedDoors=armoredDoors.length;inventory.compoundPressureModules=3;inventory.realCoolingRibs=ventRidges.length;

 const propulsionPodGlow=new THREE.MeshBasicMaterial({color:"#3f9dc2"});
 for(const side of [-1,1]){
   const pod=new THREE.Group();pod.position.set(-3.92,-.78,side*2.45);ship.add(pod);
   const p0=panel(pod,roundedVolume(4.45,1.21,1.23,.34,8),panelB,0,0,0);
   panel(pod,roundedVolume(2.86,.81,.22,.10,5),silver,.3,.07,side*.64);
   const nozzlePod=panel(pod,new THREE.CylinderGeometry(.48,.61,.48,16,1,true),darkAlloy,-2.32,0,0);nozzlePod.rotation.z=Math.PI/2;
   const rimPod=panel(pod,new THREE.TorusGeometry(.47,.08,7,24),silver,-2.55,0,0);rimPod.rotation.y=Math.PI/2;
   const glowPod=panel(pod,new THREE.CircleGeometry(.39,24),propulsionPodGlow,-2.58,0,0);glowPod.rotation.y=-Math.PI/2;
   const grille=[];
   for(let j=0;j<6;j++)grille.push({p:[-.88+j*.38,.09,side*.77],r:[0,0,-.12]});
   batch(pod,new THREE.BoxGeometry(.13,.47,.032),gasket,grille,economy);
   flattenFittings(ship,pod);
 }
 inventory.sidePropulsionPods=2;
 // Broad segmented flight-deck glazing follows the actual compound nose
 // hull. The former two stick-on turquoise boxes are removed entirely.
 const cockpitMap=detailMap('ship-v14-cockpit-color',1,true);
 const cockpitOpts={color:'#a9cbd2',map:cockpitMap,metalness:.48,roughness:.22,emissive:'#375660',emissiveMap:cockpitMap,emissiveIntensity:.32};
 const cockpit=economy?new THREE.MeshStandardMaterial(cockpitOpts):new THREE.MeshPhysicalMaterial({...cockpitOpts,clearcoat:1,clearcoatRoughness:.15});
 const cockpitGrid=[.20,.73,1.27,1.86,2.4,2.94];
 for(let i=0;i<cockpitGrid.length-1;i++){
   const a=cockpitGrid[i],b=cockpitGrid[i+1];
   // Stiff black structural rim, optical glazing set concentrically within.
   panel(ship,armorPanel(7.12,9.30,a,b,.080,economy),gasket,0,0,0);
   panel(ship,armorPanel(7.26,9.16,a+.045,b-.045,.116,economy),cockpit,0,0,0);
 }
 // Low-profile forward maneuvering fins: angular, tapered outboard geometry,
 // visually distinguish a true vehicle nose from the capsule pressure vessel.
 for(const side of [-1,1]){
   const fin=new THREE.Shape();fin.moveTo(0,0);fin.lineTo(-1.5,.83);fin.lineTo(.11,.77);fin.lineTo(1.4,.12);fin.closePath();
   const g=new THREE.ExtrudeGeometry(fin,{depth:.17,bevelEnabled:true,bevelThickness:.045,bevelSize:.045,bevelSegments:1,steps:1});g.rotateX(side*Math.PI/2);g.translate(0,0,0);
   panel(ship,g,metalFin(),7.31,-.40,side*1.57);
 }
 function metalFin(){return panelB;}
 inventory.flightDeckCanopyPanes=5;inventory.forwardManeuveringFins=2;
 yield;
 // Recessed actual metal rings around windows, each has deep dark back plate,
 // separate glazing and warm inner shafts; no fully illuminated oval pills.
 function chamferShape(w,h,ch){
  const s=new THREE.Shape();s.moveTo(-w/2+ch,-h/2);s.lineTo(w/2-ch,-h/2);s.lineTo(w/2,-h/2+ch);s.lineTo(w/2,h/2-ch);s.lineTo(w/2-ch,h/2);s.lineTo(-w/2+ch,h/2);s.lineTo(-w/2,h/2-ch);s.lineTo(-w/2,-h/2+ch);s.closePath();return s;
 }
 const outer=chamferShape(1.08,.78,.13),hole=chamferShape(.83,.56,.095);
 outer.holes.push(hole);
 const frameGeo=new THREE.ExtrudeGeometry(outer,{depth:.145,bevelEnabled:true,bevelThickness:.027,bevelSize:.032,bevelSegments:economy?1:2,steps:1});
 const bayAtlas=detailMap('ship-v12-bay-back',1,true);
 const windowOpts={color:'#eadcca',map:bayAtlas,metalness:.14,roughness:.34,emissive:'#ffcb90',emissiveMap:bayAtlas,emissiveIntensity:.92};
 const windowGlass=economy?new THREE.MeshStandardMaterial(windowOpts):new THREE.MeshPhysicalMaterial({...windowOpts,clearcoat:1,clearcoatRoughness:.18});
 function glazedBay(i){
   const g=new THREE.ShapeGeometry(chamferShape(.83,.56,.095));
   const uv=g.attributes.uv,p=g.attributes.position;
   for(let k=0;k<p.count;k++)uv.setXY(k,(i+(.5+p.getX(k)/.83)*.98+.01)/6,.01+.98*(.5+p.getY(k)/.56));
   return g;
 }
 // A small environment map specific to the exterior approximates reflected
 // sun key, blue planet limb and muted backlight on metal and glazing.
 // It is shared by every exterior reflective material (one texture, no probes per object).
 const orbitReflection=loadTexture('./src/assets/detail-ship-v14-reflection.webp');
 orbitReflection.mapping=THREE.EquirectangularReflectionMapping;orbitReflection.colorSpace=THREE.SRGBColorSpace;
 inventory.originalWindowBayVariants=6;inventory.shipLocalReflection=true;
 const cabinOchre=new THREE.MeshStandardMaterial({color:'#a38459',roughness:.79,metalness:.11,emissive:'#6b5034',emissiveIntensity:.25});
 const cabinBlue=new THREE.MeshStandardMaterial({color:'#365f6d',roughness:.62,metalness:.37,emissive:'#24404b',emissiveIntensity:.28});
 const cabinLight=new THREE.MeshBasicMaterial({color:'#b2dbe1'});
 const cabinWarm=new THREE.MeshBasicMaterial({color:'#ffb859',toneMapped:false});
 const glaze=new THREE.MeshPhysicalMaterial({color:'#81bccf',metalness:.32,roughness:.19,transparent:true,opacity:.12,depthWrite:false,clearcoat:1});
 glaze.userData.flatGlazing=true;
 const innerMetal=alloyMaterial('#728b98',1,.39,.50);
 const glassSeal=new THREE.MeshStandardMaterial({color:'#263642',roughness:.76,metalness:.23});
 // Each side has a continuous skin-reinforcement sill running under frames.
 // Windows are recessed into the sill's bevel rather than looking like black boxes.
 for(const angle of [0,Math.PI])for(const [start,end] of [[-5.5,-4.30],[-4.30,-3.44],[-3.44,-2.56],[-2.06,2.22],[2.22,4.52],[4.52,4.96]]){
   panel(ship,armorPanel(start,end,angle-.34,angle+.34,.046,true),panelB,0,0,0);
   panel(ship,armorPanel(start,end,angle-.37,angle-.34,.024,true),silver,0,0,0);
   panel(ship,armorPanel(start,end,angle+.34,angle+.37,.023,true),darkAlloy,0,0,0);
 }
 const backing=roundedVolume(1.12,.83,.22,.045,economy?2:4);
 for(const side of [-1,1])for(let i=0;i<6;i++){
   const x=[-4.82,-3.12,-1.51,.50,2.47,4.14][i], width=[.82,.91,.78,1.25,1.27,.88][i];
   const p=hullPoint(x,side>0?.13:Math.PI-.13,.117);
   const slope=(radialSize(x+width*.5)[1]-radialSize(x-width*.5)[1])/width;
   const w=new THREE.Group();w.position.copy(p);
   w.rotation.y=(side>0?0:Math.PI)-side*Math.atan(slope);
   w.scale.set(width,i===3||i===4?1.13:.92,1);ship.add(w);
   panel(w,backing.clone(),glassSeal,0,0,-.054);
   panel(w,glazedBay(i),windowGlass,0,0,.078);
   panel(w,frameGeo.clone(),innerMetal,0,0,.084);
   // Floor/ceiling and two window returns give visible parallax at orbit obliques.
   panel(w,new THREE.BoxGeometry(.76,.028,.15),cabinBlue,0,-.25,.154);
   panel(w,new THREE.BoxGeometry(.75,.031,.042),i%3===1?cabinLight:cabinWarm,-.012,.226,.142);
   for(const sx of [-1,1]) panel(w,new THREE.BoxGeometry(.026,.43,.12),glassSeal,sx*.38,-.01,.15);
   // Actual three-dimensional seating bench, control pedestal, bookcase,
   // and illuminated display alternate across the six separate cabin bays.
   const xside=i%2?-.14:.14;
   if(i%3===0){
    panel(w,new THREE.BoxGeometry(.28,.09,.075),cabinOchre,xside,-.155,.18);
    panel(w,new THREE.BoxGeometry(.28,.16,.024),cabinOchre,xside,-.102,.13);
    panel(w,new THREE.BoxGeometry(.025,.085,.05),silver,xside-.09,-.216,.18);
    panel(w,new THREE.BoxGeometry(.025,.085,.05),silver,xside+.09,-.216,.18);
   }else if(i%3===1){
    panel(w,new THREE.BoxGeometry(.26,.20,.055),cabinBlue,xside,-.11,.145);
    panel(w,new THREE.BoxGeometry(.19,.073,.018),cabinLight,xside,-.06,.18);
    for(let k=0;k<3;k++)panel(w,new THREE.BoxGeometry(.024,.024,.019),cabinWarm,xside-.065+k*.065,-.125,.19);
   }else{
    panel(w,new THREE.BoxGeometry(.26,.31,.042),cabinBlue,xside,-.04,.135);
    for(let k=0;k<3;k++)panel(w,new THREE.BoxGeometry(.21,.025,.06),cabinOchre,xside,-.13+k*.09,.17);
    panel(w,new THREE.BoxGeometry(.035,.075,.045),cabinWarm,xside+.06,-.07,.181);
   }
   // Foreground sill remains distinct from back wall and furniture.
   panel(w,new THREE.BoxGeometry(.79,.035,.044),silver,0,-.269,.235);
   panel(w,new THREE.BoxGeometry(.82,.022,.016),silver,0,.288,.23);
   for(const sx of [-1,1])for(const sy of [-1,1])panel(w,new THREE.CylinderGeometry(.024,.024,.022,6),silver,sx*.467,sy*.30,.248).rotation.x=Math.PI/2;
   // High quality only has physical clear-coated optical cover; economy
   // leaves the actual bay fittings visible and retains reflective edges.
   if(!economy)panel(w,new THREE.ShapeGeometry(chamferShape(.825,.555,.093)),glaze,0,0,.244);
   flattenFittings(ship,w);
 }
 inventory.windowReinforcementSills=2;
 inventory.recessedExteriorWindows=12;inventory.realInteriorBayFurnishings=12;inventory.windowDepthLevels=3;
 yield;
 // Tapered solar fins and visible photovoltaic cells on BOTH sides. The
 // previous close view exposed a single dark plane; these are 3D cells.
 function sweptWingGeometry(){
   const s=new THREE.Shape();s.moveTo(-1.55,-3.25);s.lineTo(1.13,-3.25);s.lineTo(2.32,2.92);s.lineTo(-2.18,2.92);s.closePath();
   const g=new THREE.ExtrudeGeometry(s,{depth:.15,bevelEnabled:true,bevelThickness:.065,bevelSize:.065,bevelSegments:2,steps:1});g.rotateX(-Math.PI/2);g.translate(0,-.075,0);return g;
 }
 const solarMat=new THREE.MeshStandardMaterial({color:'#b9d9ec',map:detailMap('ship-v8-solar-color',1,true),emissive:'#163b57',emissiveIntensity:.13,metalness:.38,roughness:.51});
 let solarCount=0;
 for(const w of [wing,wing2]){
   w.geometry.dispose();w.geometry=sweptWingGeometry();w.material=darkAlloy;
   w.position.y=-.30;
   if(w.position.z<0)w.rotation.set(Math.PI,w.rotation.y,0,'YXZ');
   const cells=[];
   for(const sign of [-1,1])for(let j=0;j<6;j++)for(let i=0;i<3;i++){
     const z=-2.38+j*1.01, t=(z+2.92)/6.17;
     const left=-2.18+.63*t,right=2.32-1.19*t;
     const pitch=(right-left-.55)/3,x=(left+right)*.5+(i-1)*pitch;
     cells.push({p:[x,sign*.158,z],s:[pitch*.92,1,1],c:(i+j)%4?'#b4cce0':'#7ba3c1'});
   }
   batch(w,new THREE.BoxGeometry(1,.048,.92),solarMat,cells,economy);solarCount+=cells.length;
   for(const sign of [-1,1]){
     panel(w,new THREE.BoxGeometry(.10,.06,6.09),silver,-1.77,sign*.16,.165).rotation.y=Math.atan(.63/6.17);
     panel(w,new THREE.BoxGeometry(.10,.06,6.16),silver,1.63,sign*.16,.165).rotation.y=Math.atan(-1.19/6.17);
   }
   // Structural wing-root hinge truss anchoring each solar array cleanly into the hull.
   const rootZ = w.position.z < 0 ? 2.85 : -2.85;
   panel(w,roundedVolume(2.6,.28,.48,.06,2),silver,0,0,rootZ);
   panel(w,new THREE.CylinderGeometry(.14,.14,1.9,8),bright,0,0,rootZ).rotation.z=Math.PI/2;
   if(economy){w.userData.shipV6Static=true;flattenFittings(ship,w);const wc=new THREE.Mesh(w.geometry,w.material);wc.position.copy(w.position);wc.rotation.copy(w.rotation);wc.scale.copy(w.scale);wc.userData.shipV6Static=true;ship.add(wc);}
 }
 inventory.solarCells=solarCount;
 const reflective=new Set();
 ship.traverse(o=>{if(o.isMesh&&o.material?.isMeshStandardMaterial)reflective.add(o.material);});
 for(const m of reflective){m.envMap=orbitReflection;m.envMapIntensity=.85;m.needsUpdate=true;}
 inventory.reflectionMaterials=reflective.size;
 // Exterior materials are lit independently by a cool sun key and weak reflected
 // planet fill, instead of the cabin's orange point lamps tinting all metal.
 const shipKey=new THREE.DirectionalLight('#d8eeff',2.0);shipKey.position.set(-37,35,5);shipKey.target.position.set(-45,10,-69);group.add(shipKey,shipKey.target);
 const shipRim=new THREE.DirectionalLight('#81bde6',.62);shipRim.position.set(-84,15,-85);shipRim.target.position.set(-45,10,-69);group.add(shipRim,shipRim.target);
 // Machined propulsion throat, hot liner, outer collar and radial
 // mounting fins. Real concave bell geometry rather than flat glow disk.
 const bellPoints=[new THREE.Vector2(.71,-.42),new THREE.Vector2(.82,-.27),new THREE.Vector2(1.02,.02),new THREE.Vector2(1.28,.28),new THREE.Vector2(1.46,.43),new THREE.Vector2(1.57,.44),new THREE.Vector2(1.59,.30),new THREE.Vector2(1.46,.05),new THREE.Vector2(1.18,-.30)];
 const nozzle=panel(ship,new THREE.LatheGeometry(bellPoints,economy?24:36),matte,-6.92,0,0);nozzle.rotation.z=Math.PI/2;
 const collar=panel(ship,new THREE.TorusGeometry(1.58,.095,6,economy?24:36),silver,-7.37,0,0);collar.rotation.y=Math.PI/2;
 const inner=panel(ship,new THREE.CircleGeometry(.81,24),gasket,-6.50,0,0);inner.rotation.y=-Math.PI/2;
 const innerRing=panel(ship,new THREE.TorusGeometry(.79,.05,5,24),silver,-6.55,0,0);innerRing.rotation.y=Math.PI/2;
 inventory.propulsionBellLayers=4;
 const rin=panel(ship,new THREE.TorusGeometry(1.31,.085,10,36),new THREE.MeshBasicMaterial({color:'#b0e2ed'}),-7.26,0,0);rin.rotation.y=Math.PI/2;rin.userData.shipV6Static=false;
 const vane=[];
 for(let i=0;i<16;i++){
   const a=i*TAU/16;vane.push({p:[-6.97,Math.sin(a)*1.48,Math.cos(a)*1.48],r:[-a,0,0]});
 }
 batch(ship,new THREE.BoxGeometry(.62,.06,.19),bright,vane,economy);
 const plasma=panel(ship,new THREE.ConeGeometry(.73,3.6,16,1,true),new THREE.MeshBasicMaterial({color:'#63c5f8',opacity:.3,transparent:true,depthWrite:false,side:THREE.DoubleSide,blending:THREE.AdditiveBlending}),-9.02,0,0);plasma.rotation.z=Math.PI/2;
 plasma.userData.shipV6Static=false;
 // Closed pressure hatch behind the original open airlock. Its collar,
 // cylindrical tunnel and six independently bevelled radial sectors fill
 // the reverse open-floor hole, with two readable exterior faces.
 const doorMap=detailMap('ship-v15-airlock-color',1,true);
 const doorMat=new THREE.MeshStandardMaterial({color:'#d1dfe0',map:doorMap,metalness:.54,roughness:.41,side:THREE.DoubleSide});
 const lockTunnel=panel(aft,new THREE.CylinderGeometry(6.66,6.66,1.96,economy?32:48,1,true),matte,0,7.1,1.10);lockTunnel.rotation.x=Math.PI/2;
 const back=panel(aft,new THREE.CircleGeometry(6.48,economy?32:48),rubber,0,7.1,2.03);
 const backReverse=panel(aft,new THREE.CircleGeometry(6.48,economy?32:48),rubber,0,7.1,2.02);backReverse.rotation.y=Math.PI;
 // Six curved wedge sectors form a pressure-sealed, nonmoving iris.
 function hatchSegment(start,end){
   const verts=[],uv=[],ii=[],steps=economy?8:12;
   for(const z of [-.11,.11])for(let i=0;i<=steps;i++){
     const a=THREE.MathUtils.lerp(start,end,i/steps);
     for(const rr of [.57,6.38]){
       const x=Math.cos(a)*rr,y=Math.sin(a)*rr;
       verts.push(x,y,z);uv.push(.5+x/12.76,.5+y/12.76);
     }
   }
   const off=(steps+1)*2;
   for(let i=0;i<steps;i++){const k=i*2;
     ii.push(k,k+2,k+1,k+1,k+2,k+3,off+k,off+k+1,off+k+2,off+k+1,off+k+3,off+k+2);
     ii.push(k,k+off,k+2,k+2,k+off,k+2+off,k+1,k+3,k+1+off,k+3,k+3+off,k+1+off);
   }
   for(const i of [0,steps]){const k=i*2;ii.push(k,k+1,k+off,k+1,k+1+off,k+off);}
   const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(verts,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));g.setIndex(ii);g.computeVertexNormals();return g;
 }
 for(let i=0;i<6;i++){
   const a=i*TAU/6+.018,b=(i+1)*TAU/6-.018;
   // mirrored pair is same physical sector geometry; material two-sided.
   panel(aft,hatchSegment(a,b),doorMat,0,7.1,1.67).rotation.y=Math.PI;
   panel(aft,hatchSegment(a,b),doorMat,0,7.1,2.20);
 }
 for(const z of [1.52,2.37]){
   const rim=panel(aft,new THREE.TorusGeometry(6.50,.11,6,economy?36:52),bright,0,7.1,z);
   const hub=panel(aft,new THREE.CylinderGeometry(.62,.72,.27,16),patina,0,7.1,z);hub.rotation.x=Math.PI/2;
   const seal=panel(aft,new THREE.TorusGeometry(.74,.055,6,24),rubber,0,7.1,z);
 }
 inventory.airlockPressureSectors=6;inventory.airlockTunnelDepth=1.96;
 // Aft ring service conduits, distinct pane labels, gasket bolts and seams.
 const ringBolts=[];
 for(let i=0;i<32;i++){const a=i*TAU/32;ringBolts.push({p:[Math.sin(a)*7.93,7.1+Math.cos(a)*7.93,.42],r:[Math.PI/2,0,-a]});}
 batch(aft,new THREE.CylinderGeometry(.095,.095,.05,8),bright,ringBolts);
 for(const side of [-1,1]){
   pipe(aft,patina,.14,[[side*5.2,.36,-3.0],[side*8.8,.36,-3.0],[side*10.5,.71,-3.0],[side*10.5,4.22,-3.0],[side*11.8,5.62,-3.0]],economy?16:36);
   pipe(aft,bright,.086,[[side*5.7,.36,-3.45],[side*9.2,.36,-3.45],[side*10.8,.75,-3.45],[side*10.8,4.25,-3.45],[side*12.2,5.7,-3.45]],economy?16:36);
   for(let j=0;j<3;j++)panel(aft,new THREE.BoxGeometry(.23,.8,.24),matte,side*10.5,1.02+j*1.42,-2.93);
 }
 label(aft,labels,5,5.4,.8,[0,15.1,.24]);
 // Subtle baked gradient contact shadows underneath the bed, tree, lounge and racks.
 const shadow=new THREE.MeshBasicMaterial({map:groundContactMap(),transparent:true,depthWrite:false,opacity:.92});
 const shadows=[[-2.45,-2,2.93,1.89,-3.338],[.33,-3.35,2.12,1.35,-3.338],[10.31,-6.19,5.17,4.7,-3.338],[3.92,-2.43,2.6,2.6,-3.338],[-2.45,-2,3.42,2.29,-3.338],[-9.46,-7.41,4.75,3.24,-3.338],[.33,-3.35,2.68,1.6,-3.338],[-17.5,-9,10,6],[tree.position.x,tree.position.z,5.6,5.6,-3.29],[-6.45,-10.8,5.2,3.4,-3.29],[-15.5,-6.5,3,3],[-23,-4,4,24],[23,-4,4,24]];
 for(let j=0;j<3;j++){
   const a=.35+j*TAU/3;
   shadows.push([3.92+.98*Math.cos(a),-2.43+.98*Math.sin(a),.49,.41,-3.338]);
 }
 for(const gift of gifts){
   const side=gift.scale.x*1.85;
   shadows.push([gift.position.x,gift.position.z,side,side,gift.userData.baseY]);
 }
 batch(shell,new THREE.PlaneGeometry(1,1),shadow,shadows.map(([x,z,w,h,y=-3.4])=>({
   p:[x,y+.009,z],r:[-Math.PI/2,0,0],s:[w,h,1]
 })));
 // Full equirectangular procedural space cloud, 1650 baked stars. Separate
 // original distant planets and old star meshes still occupy real 3D depth.
 const skyMap=loadTexture('./src/assets/detail-ship-v6-nebula.webp','#0d1830');skyMap.colorSpace=THREE.SRGBColorSpace;applyTextureAnisotropy(skyMap);
 const sky=panel(group,new THREE.SphereGeometry(136,economy?24:40,economy?16:24),new THREE.MeshBasicMaterial({map:skyMap,side:THREE.BackSide,fog:false,toneMapped:false}),0,0,0);sky.name='ship-nebula-v6';sky.visible=false;
 inventory.proceduralAtmosphereStars=1650;
 const maps=new Set();
 group.traverse(o=>{
   for(const slot of ['map','normalMap','roughnessMap','aoMap','emissiveMap','envMap']){
     const map=o.material?.[slot];
     if(map)maps.add(map);
   }
 });
 inventory.textureMaps=maps.size;
 yield;
 yield* mergeStaticFitout(group, economy);
 const full=meshBudget(group);
 inventory.addedTriangles=full.triangles-baseline.triangles;
 inventory.addedDrawObjects=full.drawObjects-baseline.drawObjects;
 inventory.sceneTrianglesIncludingCulled=full.triangles;
 group.userData.shipV6Inventory=inventory;
 group.userData.shipV7Inventory=inventory;
 group.userData.shipV8Inventory=inventory;
 group.userData.shipV9Inventory=inventory;
 group.userData.shipV10Inventory=inventory;
 group.userData.shipV11Inventory=inventory;
 group.userData.shipV12Inventory=inventory;
 group.userData.shipV13Inventory=inventory;
 group.userData.shipV14Inventory=inventory;
 group.userData.shipV15Inventory=inventory;
 return {inventory,tick(t,dt,pulse={}){
   const p=pulse.kind==='ship'?pulse.env||0:0;
   // Idle is exactly static. Engine flourish only during a deliberate ship tap.
   plasma.scale.set(1+.42*p,1+.8*p,1+.42*p);plasma.material.opacity=.18+.48*p;
   rin.material.color.set('#b0e2ed').multiplyScalar(1+.45*p);
 }};
}
