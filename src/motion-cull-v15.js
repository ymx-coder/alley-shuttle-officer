// CPU conservative sphere culling for static instanced meshes, preserving
// exact visible transforms/materials. No cameras/actors/effects are altered.
import THREE from './three-runtime.js';
const stores=new WeakMap(),frustum=new THREE.Frustum(),proj=new THREE.Matrix4(),m=new THREE.Matrix4(),world=new THREE.Matrix4(),sphere=new THREE.Sphere();
const culledSet=new WeakSet();
export function registerMotionInstances(root){
 const entries=[];
 root?.traverse(o=>{
  if(!o.isInstancedMesh||o.count<12||!(/spruce-/.test(o.name)))return;
  o.geometry.computeBoundingSphere();if(!o.geometry.boundingSphere)return;
  const n=o.count,matrices=o.instanceMatrix.array.slice(),colors=o.instanceColor?.array.slice()||null,bounds=[];
  o.updateWorldMatrix(true,false);
  for(let i=0;i<n;i++){m.fromArray(matrices,i*16);world.multiplyMatrices(o.matrixWorld,m);bounds.push(o.geometry.boundingSphere.clone().applyMatrix4(world));}
  entries.push({o,n,matrices,colors,bounds});o.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  if(o.instanceColor)o.instanceColor.setUsage(THREE.DynamicDrawUsage);
 });stores.set(root,entries);return entries.length;
}
export function restoreMotionInstances(root){
 if(!root||!culledSet.has(root))return;
 culledSet.delete(root);
 const list=stores.get(root)||[];
 for(const {o,n,matrices,colors} of list){
  o.count=n;o.instanceMatrix.array.set(matrices);o.instanceMatrix.needsUpdate=true;
  if(colors){o.instanceColor.array.set(colors);o.instanceColor.needsUpdate=true;}
 }
}
export function cullMotionInstances(root,camera,{deferRestore=false}={}){
 const list=stores.get(root)||[];
 if(!list.length)return null;
 camera.updateWorldMatrix(true,false);proj.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);frustum.setFromProjectionMatrix(proj);
 let total=0,visible=0;
 for(const {o,n,matrices,colors,bounds} of list){
  const dstM=o.instanceMatrix.array,dstC=colors?o.instanceColor.array:null;
  let j=0;total+=n;
  for(let i=0;i<n;i++){
   sphere.copy(bounds[i]);sphere.radius+=.65;
   if(!frustum.intersectsSphere(sphere))continue;
   const srcOff=i*16,dstOff=j*16;
   for(let k=0;k<16;k++)dstM[dstOff+k]=matrices[srcOff+k];
   if(dstC){const sc=i*3,dc=j*3;dstC[dc]=colors[sc];dstC[dc+1]=colors[sc+1];dstC[dc+2]=colors[sc+2];}
   j++;
  }
  o.count=j;visible+=j;o.instanceMatrix.needsUpdate=true;if(dstC)o.instanceColor.needsUpdate=true;
 }
 culledSet.add(root);
 return {total,visible,restore(){if(!deferRestore)restoreMotionInstances(root);}};
}

// Static terrain chunks share all original vertex attributes; only index
// ranges and conservative bounds differ. Avoid executing off-screen
// landscape vertices on software GPUs. No decimation or texture changes.
export function splitStaticTerrain(root,cell=24){
 if(!root)return 0;
 const list=[];root.traverse(o=>{
  if(!o.isMesh||o.isInstancedMesh||!o.geometry?.index||o.geometry.index.count<10500||([].concat(o.material)).some(m=>m?.transparent)||!o.name||!/ground-360|terrain|relief|mountain-ring|eroded-tableland/.test(o.name))return;
  list.push(o);
 });
 let made=0;
 for(const o of list){
  const g=o.geometry,a=g.attributes.position,idx=g.index.array,bins=new Map();
  for(let i=0;i<idx.length;i+=3){
   const mi=Array.isArray(o.material)?(g.groups.find(a=>i>=a.start&&i<a.start+a.count)?.materialIndex||0):0;
   const p=idx[i],q=idx[i+1],r=idx[i+2],x=(a.getX(p)+a.getX(q)+a.getX(r))/3,z=(a.getZ(p)+a.getZ(q)+a.getZ(r))/3,key=Math.floor(x/cell)+':'+Math.floor(z/cell)+':'+mi;
   let b=bins.get(key);if(!b){b={i:[],box:new THREE.Box3(),mi};bins.set(key,b);}
   b.i.push(p,q,r);
   for(const k of [p,q,r])b.box.expandByPoint(new THREE.Vector3(a.getX(k),a.getY(k),a.getZ(k)));
  }
  if(bins.size<3)continue;
  for(const [key,b]of bins){
   const tile=new THREE.BufferGeometry();for(const [name,attr] of Object.entries(g.attributes))tile.setAttribute(name,attr);
   tile.setIndex(new THREE.BufferAttribute(new idx.constructor(b.i),1));tile.boundingBox=b.box;tile.boundingSphere=b.box.getBoundingSphere(new THREE.Sphere());
   const part=new THREE.Mesh(tile,Array.isArray(o.material)?o.material[b.mi]:o.material);part.name=o.name+'-tile-'+key;part.layers.mask=o.layers.mask;part.position.copy(o.position);part.quaternion.copy(o.quaternion);part.scale.copy(o.scale);part.castShadow=o.castShadow;part.receiveShadow=o.receiveShadow;part.renderOrder=o.renderOrder;o.parent.add(part);made++;
  }
  o.visible=false;
 }
 return made;
}
