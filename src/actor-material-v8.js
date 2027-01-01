import THREE from './three-runtime.js';
// Compact scenic distance only. Keep the same albedo, normal and detail
// maps, but use a cheaper Blinn-Phong BRDF on rough nonmetal costume meshes.
// Physically authored skin shader, metallic props, hair and closeups remain PBR.
export function compactCostumeShading(root){
 const cache=new Map();
 root.traverse(o=>{
  if(!o.isMesh||!o.material||Array.isArray(o.material))return;
  const m=o.material;
  if(!m.isMeshStandardMaterial||m.isMeshPhysicalMaterial||m.metalness>.2||m.roughness<.54||m.transparent||m.alphaMap||m.alphaTest||m.onBeforeCompile!==THREE.Material.prototype.onBeforeCompile)return;
  if(!cache.has(m)){
   const p=new THREE.MeshPhongMaterial({color:m.color,map:m.map,normalMap:m.normalMap,normalScale:m.normalScale,aoMap:m.aoMap,aoMapIntensity:m.aoMapIntensity,emissive:m.emissive,emissiveMap:m.emissiveMap,emissiveIntensity:m.emissiveIntensity,
      shininess:Math.max(5,Math.min(24,(1-m.roughness)*34)),specular:new THREE.Color(.035,.032,.025),side:m.side,vertexColors:m.vertexColors,flatShading:m.flatShading,opacity:m.opacity,fog:m.fog});
   p.name='compact-costume:'+m.name;cache.set(m,p);
  }
  o.material=cache.get(m);
 });
 return cache.size;
}
