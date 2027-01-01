import { applyTextureAnisotropy, loadTexture, makeCanvas } from './stage-textures.js';
// Original offline-generated tiled PBR maps. Shared texture cache limits GPU
// uploads; only a few instanced materials need the same tile at different scale.
import THREE from './three-runtime.js';
const cache=new Map();
export function detailMap(name,repeat=1,srgb=false){
 const key=name+'|'+repeat+'|'+srgb;
 if(cache.has(key))return cache.get(key);
 const t=loadTexture('./src/assets/detail-'+name+'.webp');
 t.wrapS=t.wrapT=THREE.RepeatWrapping;t.repeat.set(repeat,repeat);
 t.colorSpace=srgb?THREE.SRGBColorSpace:THREE.NoColorSpace;
 applyTextureAnisotropy(t);t.minFilter=THREE.LinearMipmapLinearFilter;
 cache.set(key,t);return t;
}
export function metalSurface(color,repeat=1,roughness=.72){
 return new THREE.MeshStandardMaterial({color,roughness,metalness:.47,
  map:detailMap('metal-color',repeat,true),normalMap:detailMap('metal-normal',repeat),
  normalScale:new THREE.Vector2(.55,.55),roughnessMap:detailMap('metal-rough',repeat),
  aoMap:detailMap('cabin-ao',repeat),aoMapIntensity:.65});
}
// Low-cost contact shadow decals are fixed, not fake moving glow or full-screen AO.
let shadow=null;
export function groundContactMap(){
 if(shadow)return shadow;
 const c=makeCanvas();c.width=c.height=128;const x=c.getContext('2d');
 const g=x.createRadialGradient(64,64,8,64,64,62);g.addColorStop(0,'rgba(12,20,24,.6)');g.addColorStop(.45,'rgba(12,20,24,.3)');g.addColorStop(1,'rgba(12,20,24,0)');
 x.fillStyle=g;x.fillRect(0,0,128,128);
 shadow=new THREE.CanvasTexture(c);shadow.colorSpace=THREE.SRGBColorSpace;applyTextureAnisotropy(shadow);return shadow;
}
