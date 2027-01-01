import THREE from './three-runtime.js';
import { loadTexture, applyTextureAnisotropy } from './stage-textures.js';

// Cycles export. ARD channels are occlusion / roughness / diffuse luminance, all linear.
const maps = new Map();
export function surface(name, repeat = 1) {
  const key = name + ':' + repeat;
  if (!maps.has(key)) {
    const isFaceColor = name === 'face' || name === 'traveller-face' || name === 'eye-brown' || name === 'hair-cards';
    const isClamped = isFaceColor || name === 'face-normal' || name === 'face-arm' || name === 'galaxy';
    const fallback = name.endsWith('-normal') ? '#8080ff' : name.endsWith('-ard') ? '#ffc09c'
      : name === 'face-arm' ? '#ff7840'
      : name === 'eye-brown' ? '#4a3222'
      : name === 'hair-cards' ? '#3c352f'
      : isFaceColor ? '#c89977' : '#03050b';
    const t = loadTexture('./src/assets/v26/' + name + '.webp', fallback);
    t.wrapS = isClamped ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    t.wrapT = isClamped ? THREE.ClampToEdgeWrapping : t.wrapS;
    t.repeat.set(repeat,repeat);
    if (isFaceColor || name === 'galaxy') t.colorSpace = THREE.SRGBColorSpace;
    maps.set(key, applyTextureAnisotropy(t,4));
  }
  return maps.get(key);
}

// Vertex record from models.py: xyz in 0.1 mm, UV 1/4096, sRGB, material and push weight.
export function decodePart([count, encoded], vertex, triangle) {
  const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  const word = i => view.getInt16(i,true);
  const index = i => view.getUint16(i,true);
  const offset = count * 15;
  if (offset > bytes.length || (bytes.length-offset)%6) throw Error('Invalid Blender mesh');
  for (let i = 0; i < offset; i += 15) {
    vertex(word(i)/10000,word(i+2)/10000,word(i+4)/10000,
      (bytes[i+10]<<16) | (bytes[i+11]<<8) | bytes[i+12],
      word(i+6)/4096, word(i+8)/4096, bytes[i+13], bytes[i+14]/100);
  }
  for (let i = offset; i < bytes.length; i += 6) triangle(index(i), index(i+2), index(i+4));
}

export function pressureClamps(frame, part) {
  const pos=[],rgb=[],uv=[],indices=[],c=new THREE.Color();
  decodePart(part, (x,y,z,tint,u,v) => {
    pos.push(x,y,z);
    c.set(tint); rgb.push(c.r,c.g,c.b); uv.push(u,v);
  }, (a,b,c) => indices.push(a,b,c));
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(indices);
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(rgb,3));
  const flat = geometry.toNonIndexed();
  flat.computeVertexNormals();
  geometry.dispose();
  const material = new THREE.MeshStandardMaterial({
    vertexColors:true, metalness:.58, roughness:.93, roughnessMap:surface('alloy-ard'),
    aoMap:surface('alloy-ard'), normalMap:surface('alloy-normal'), normalScale:new THREE.Vector2(.55,.55),
  });
  const fittings = new THREE.InstancedMesh(flat,material,24);
  fittings.name = 'Bolted pressure plates';
  const m = new THREE.Matrix4();
  let idx=0;
  for (const x of [-12.55,12.55]) {
    for (let i=0; i<12; i++) fittings.setMatrixAt(idx++,m.makeTranslation(x,-3.13+i*1.56,.37));
  }
  frame.add(fittings);
  return fittings;
}

// The streak heads live behind the moon. Opaque hulls, frames, trees and
// planets clip them using the scene's existing depth buffer in one draw.
export function meteorField(compact) {
  const geometry = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(1,1));
  geometry.instanceCount = compact ? 278 : 418;
  const values = new Float32Array(geometry.instanceCount*4);
  let seed = 17;
  for(let i=0;i<values.length;i++) {
    seed = (Math.imul(seed,1664525)+1013904223)>>>0;
    values[i] = seed/4294967296;
  }
  geometry.setAttribute('variation', new THREE.InstancedBufferAttribute(values,4));
  const material = new THREE.ShaderMaterial({
    uniforms: {clock:{value:0}, width:{value:compact?150:268}},
    transparent: true, depthTest:true, depthWrite:false,
    blending: THREE.AdditiveBlending, toneMapped:false,
    vertexShader: `
      uniform float clock, width;
      attribute vec4 variation;
      varying vec2 trail;
      varying vec3 radiance;
      varying float vBolide;
      void main(){
        float t=clock*(.64+.68*variation.w)+variation.z;
        float epoch=floor(t), life=fract(t);
        vec2 seed=fract(variation.xy+vec2(.618034,.41421)*epoch);
        vec2 heading=normalize(vec2(1.,.385+.07*variation.x));
        float strength=pow(max(1e-4,variation.y),1.65);
        float bolide=smoothstep(.80,.98,variation.y);
        vBolide=bolide;
        float travel=80.+42.*variation.w;
        vec2 p=(seed-.5)*vec2(width,70.)+vec2(0.,4.)+heading*(.5-life)*travel;
        float len=11.+34.*strength+22.*bolide;
        float radius=.28+.44*strength+.32*bolide;
        float taper=mix(1.,.14,uv.x);
        p+=heading*(uv.x*len-radius)+vec2(-heading.y,heading.x)*position.y*radius*2.*taper;
        trail=vec2(uv.x-radius/len,position.y*2.);
        float intensity=(.56+.82*strength+.52*bolide)*smoothstep(.0,.095,life)*(1.-smoothstep(.60,1.,life));
        vec3 tint=mix(vec3(.56,.86,1.),vec3(1.,.84,.58),smoothstep(.58,.90,variation.z));
        tint=mix(tint,vec3(.70,1.,.88),smoothstep(.90,.98,variation.z)*.50);
        radiance=tint*intensity;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,-114.-variation.w*12.,1.);
      }`,
    fragmentShader:`
      varying vec2 trail;
      varying vec3 radiance;
      varying float vBolide;
      void main(){
        float head=trail.x*28.;
        float a=length(vec2(min(0.,head),trail.y));
        float edgeFade=smoothstep(1.,.18,abs(trail.y));
        float core=(exp(-42.*a*a)+.34*exp(-7.5*a*a))*edgeFade;
        float flare=(1.05+.62*vBolide)*exp(-3.4*(head*head+trail.y*trail.y))*edgeFade;
        float tail=pow(max(1e-4,1.-trail.x),2.05);
        float alpha=clamp(core*tail+flare,0.,1.);
        float hot=clamp(exp(-32.*a*a)*tail+flare*.72,0.,1.);
        vec3 col=mix(radiance,vec3(1.,.99,.95)*(1.18+.42*vBolide),hot*.65);
        gl_FragColor=vec4(col,alpha);
      }`
  });
  const field=new THREE.Mesh(geometry,material);
  field.frustumCulled=false;
  field.name='天幕 · 流星雨';
  return field;
}

// Tie each sprig to the same branch mesh used by the ornament hooks.
// The Blender material is reused as an alpha-tested silhouette, lit in
// the cabin by the actual point lights. One extra draw, no sorting.
export function cabinSprigs(tree, anchors, compact) {
  if (!anchors.length) return;
  const map=surface('pine-spray');
  map.colorSpace=THREE.SRGBColorSpace;
  const material=new THREE.MeshStandardMaterial({
    map, alphaTest:.35, side:THREE.DoubleSide, roughness:.86, metalness:0,
    emissive:'#041309',emissiveIntensity:.42
  });
  const tips=new THREE.InstancedMesh(new THREE.PlaneGeometry(1,1).translate(0,.4,0),
    material, compact?1780:2890);
  tips.name='云杉针梢';
  const m=new THREE.Matrix4(), tint=new THREE.Color(), scale=new THREE.Vector3();
  const q=new THREE.Quaternion(), e=new THREE.Euler(), pt=new THREE.Vector3();
  let state=312;
  const next=()=>((state=Math.imul(state,16807)>>>0)/4294967296);
  for (let i=0;i<tips.count;i++) {
    const [x,y,z]=anchors[Math.floor(next()*anchors.length)];
    const yaw=Math.atan2(x,z);
    const len=(.59+next()*.66)*(1.-.066*y);
    q.setFromEuler(e.set(.45+next()*1.37,yaw+next()*.96-.48,next()*1.6-.8,'YXZ'));
    pt.set(.948*x,y-.037,.948*z);
    m.compose(pt,q,scale.set(len,len*(.48+next()*.30),1));
    tips.setMatrixAt(i,m);
    const t=.71+next()*.63;
    tips.setColorAt(i,tint.setRGB(t*.84,t*1.14,t*1.08));
  }
  tree.add(tips);
}
