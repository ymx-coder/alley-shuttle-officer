import THREE from './three-runtime.js';
// Exact rigid-skin batches: no decimation, no pose baking or texture changes.
// Each vertex retains its original mesh local data and follows that mesh's full
// affine bone transform. The original invisible meshes stay for ray picking;
// visible geometry is batched by its original shader/material/attributes.
const MAX_MESHES=24;
function candidates(root,bag){
  root.traverse(o=>{
    if(!o.isMesh||!o.visible||o.isSkinnedMesh||o.isInstancedMesh||Array.isArray(o.material)||!o.geometry||!o.material)return;
    const m=o.material,g=o.geometry,a=g.attributes;
    if(m.transparent||m.alphaMap||m.alphaTest||m.onBeforeCompile!==THREE.Material.prototype.onBeforeCompile||m.isShaderMaterial||g.morphAttributes.position?.length||g.groups.length>1||!a.position||!a.normal||Object.values(a).some(x=>x.isInterleavedBufferAttribute))return;
    const signature=Object.entries(a).sort(([x],[y])=>x.localeCompare(y)).map(([k,x])=>k+':'+x.itemSize+':'+x.normalized+':'+x.array.constructor.name).join('|');
    const key=m.uuid+'|'+signature;
    if(!bag.has(key))bag.set(key,[]);
    bag.get(key).push(o);
  });
}
// Exact welding of repeated complete vertex records. All normals, UVs,
// pigmentation, joint IDs and optional tangents participate in the key. No
// triangle is removed, no positions are quantized; only redundant invocations
// of the vertex shader can be eliminated via the post-transform index cache.
export function weldRigidVertices(geometry){
  const attrs=Object.entries(geometry.attributes),oldN=geometry.attributes.position.count;
  if(oldN<32)return 0;
  const table=new Map(),unique=[],remap=new Uint32Array(oldN);
  for(let i=0;i<oldN;i++){
    let key='';for(const [,a] of attrs){const k=i*a.itemSize;for(let j=0;j<a.itemSize;j++)key+=a.array[k+j]+';';}
    let found=table.get(key);if(found===undefined){found=unique.length;table.set(key,found);unique.push(i);}remap[i]=found;
  }
  if(unique.length===oldN)return 0;
  const index=geometry.index?.array,n=index?.length??oldN,ind=unique.length>65535?new Uint32Array(n):new Uint16Array(n);
  for(let i=0;i<n;i++)ind[i]=remap[index?index[i]:i];
  for(const [name,a] of attrs){const newArray=new a.array.constructor(unique.length*a.itemSize);for(let i=0;i<unique.length;i++){const base=unique[i]*a.itemSize;for(let j=0;j<a.itemSize;j++)newArray[i*a.itemSize+j]=a.array[base+j];}geometry.setAttribute(name,new THREE.BufferAttribute(newArray,a.itemSize,a.normalized));}
  geometry.setIndex(new THREE.BufferAttribute(ind,1));return oldN-unique.length;
}
// Exact triangle-cache order: no UV, normal, joint or topology changes.
// Accept only a reduction in measured LRU-16 and LRU-32 vertex misses.
export function reorderVertexCache(geometry){
 const old=geometry.index?.array,n=geometry.attributes.position.count;if(!old||old.length<96||geometry.groups.length>1||geometry.drawRange.start!==0||geometry.drawRange.count<old.length)return {saved:0,before:0,after:0};
 const tris=old.length/3,adj=Array.from({length:n},()=>[]),live=new Uint32Array(n),done=new Uint8Array(tris),out=new old.constructor(old.length),cache=[];
 for(let t=0;t<tris;t++)for(let k=0;k<3;k++){const v=old[t*3+k];adj[v].push(t);live[v]++;}
 let first=0,offset=0;
 while(offset<old.length){
   let best=-1,bestScore=-Infinity;
   for(const v of cache)for(const t of adj[v]){
     if(done[t])continue;let score=0;for(let k=0;k<3;k++){const x=old[t*3+k],pos=cache.indexOf(x);score+=(pos>=0?3.5-Math.min(24,pos)*.09:0)+2/Math.sqrt(live[x]||1);}
     if(score>bestScore){bestScore=score;best=t;}
   }
   if(best<0){while(done[first])first++;best=first;}
   done[best]=1;
   for(let k=0;k<3;k++){const v=old[best*3+k];out[offset++]=v;live[v]--;const i=cache.indexOf(v);if(i>=0)cache.splice(i,1);cache.unshift(v);if(cache.length>24)cache.pop();}
 }
 function misses(a,max){let m=0,c=[];for(const v of a){const i=c.indexOf(v);if(i<0)m++;else c.splice(i,1);c.unshift(v);if(c.length>max)c.pop();}return m;}
 const before=misses(old,16)+misses(old,32),after=misses(out,16)+misses(out,32);
 if(after>=before*.98)return {saved:0,before,after:before};
 // Pack vertex records by first reference. Index remapping is exact, and
 // enables sequential vertex-fetch cache locality for the new triangle order.
 const remap=new Int32Array(n).fill(-1),order=[];
 for(let i=0;i<out.length;i++){const v=out[i];if(remap[v]<0){remap[v]=order.length;order.push(v);}out[i]=remap[v];}
 for(let i=0;i<n;i++)if(remap[i]<0)order.push(i);
 for(const [name,a] of Object.entries(geometry.attributes)){const arr=new a.array.constructor(a.array.length);for(let i=0;i<n;i++)for(let k=0;k<a.itemSize;k++)arr[i*a.itemSize+k]=a.array[order[i]*a.itemSize+k];geometry.setAttribute(name,new THREE.BufferAttribute(arr,a.itemSize,a.normalized));}
 geometry.setIndex(new THREE.BufferAttribute(out,1));return {saved:before-after,before,after};
}
function makeBatch(meshes,host,cpu=false,tangentBasis=false,cacheOrder=false){
  const source=meshes[0],first=source.geometry,attributes=Object.keys(first.attributes);
  let vertexCount=0,indexCount=0;for(const m of meshes){vertexCount+=m.geometry.attributes.position.count;indexCount+=m.geometry.index?.count??m.geometry.attributes.position.count;}
  const geometry=new THREE.BufferGeometry(),data={};
  for(const name of attributes){const a=first.attributes[name];data[name]=new a.array.constructor(vertexCount*a.itemSize);geometry.setAttribute(name,new THREE.BufferAttribute(data[name],a.itemSize,a.normalized));}
  const skin=new Float32Array(vertexCount),indices=vertexCount>65535?new Uint32Array(indexCount):new Uint16Array(indexCount);
  let vo=0,io=0;const offsets=[];
  for(let n=0;n<meshes.length;n++){
    const g=meshes[n].geometry,count=g.attributes.position.count;offsets.push(vo);
    for(const name of attributes)data[name].set(g.attributes[name].array,vo*g.attributes[name].itemSize);
    skin.fill(n,vo,vo+count);
    if(g.index){for(let i=0;i<g.index.count;i++)indices[io++]=vo+g.index.array[i];}
    else{for(let i=0;i<count;i++)indices[io++]=vo+i;}
    vo+=count;
    if(!g.boundingBox)g.computeBoundingBox();
  }
  geometry.setAttribute('aRigidJoint',new THREE.BufferAttribute(skin,1));geometry.setIndex(new THREE.BufferAttribute(indices,1));
  const welded=cpu?0:weldRigidVertices(geometry);const cacheStats=cacheOrder&&!cpu?reorderVertexCache(geometry):{saved:0,before:0,after:0};
  // Use an authored mesh's UV basis once rather than finding a screen-space
  // tangent basis with derivatives at every normal-mapped fragment.
  // Never remove or reduce the normal map; fall back for degenerate UVs.
  if(tangentBasis&&!cpu&&source.material.normalMap&&geometry.index&&geometry.attributes.uv&&!geometry.attributes.tangent){
    geometry.computeTangents();
    if(geometry.attributes.tangent?.array.some(v=>!Number.isFinite(v)))geometry.deleteAttribute('tangent');
  }
  const transform=meshes.map(()=>new THREE.Matrix4()),normal=meshes.map(()=>new THREE.Matrix3());
  const material=source.material.clone(),originalCompile=material.onBeforeCompile, count=meshes.length;
  if(!cpu)material.onBeforeCompile=shader=>{
    originalCompile.call(material,shader);
    shader.uniforms.uRigidMatrix={value:transform};shader.uniforms.uRigidNormal={value:normal};
    shader.vertexShader='attribute float aRigidJoint;uniform mat4 uRigidMatrix['+count+'];uniform mat3 uRigidNormal['+count+'];\n'+shader.vertexShader;
    shader.vertexShader=shader.vertexShader.replace('#include <beginnormal_vertex>','#include <beginnormal_vertex>\nmat4 rigidMatrix=uRigidMatrix[int(aRigidJoint)];\nobjectNormal=uRigidNormal[int(aRigidJoint)]*objectNormal;\n#ifdef USE_TANGENT\nobjectTangent=mat3(rigidMatrix)*objectTangent;\n#endif');
    shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\ntransformed=(rigidMatrix*vec4(transformed,1.0)).xyz;');
  };
  if(!cpu)material.customProgramCacheKey=()=> 'rigid-pose-v9-'+count;
  if(cpu){geometry.attributes.position.setUsage(THREE.DynamicDrawUsage);geometry.attributes.normal.setUsage(THREE.DynamicDrawUsage);geometry.attributes.tangent?.setUsage(THREE.DynamicDrawUsage);}
  const batch=new THREE.Mesh(geometry,material);batch.name='rigid-joint-batch';batch.castShadow=false;batch.receiveShadow=source.receiveShadow;batch.raycast=()=>{};host.add(batch);
  const box=new THREE.Box3(),tempBox=new THREE.Box3(),inverse=new THREE.Matrix4(),bounds=new THREE.Sphere();
  for(const o of meshes)o.visible=false;
  const prev=meshes.map(()=>new Float32Array(16).fill(NaN));
  function sync(){
    inverse.copy(host.matrixWorld).invert();box.makeEmpty();
    for(let k=0;k<meshes.length;k++){const o=meshes[k];transform[k].multiplyMatrices(inverse,o.matrixWorld);normal[k].getNormalMatrix(transform[k]);tempBox.copy(o.geometry.boundingBox).applyMatrix4(transform[k]);box.union(tempBox);
      if(!cpu)continue;
      const m=transform[k].elements,p=prev[k];let changed=false;for(let j=0;j<16;j++)if(!Number.isFinite(p[j])||Math.abs(p[j]-m[j])>0.000001){changed=true;break;}if(!changed)continue;
      p.set(m);const n=normal[k].elements,a=o.geometry.attributes.position.array,b=o.geometry.attributes.normal.array,out=data.position,nout=data.normal,off=offsets[k]*3;
      for(let i=0;i<a.length;i+=3){const x=a[i],y=a[i+1],z=a[i+2],j=off+i;
       out[j]=m[0]*x+m[4]*y+m[8]*z+m[12];out[j+1]=m[1]*x+m[5]*y+m[9]*z+m[13];out[j+2]=m[2]*x+m[6]*y+m[10]*z+m[14];
       const nx=b[i],ny=b[i+1],nz=b[i+2],tx=n[0]*nx+n[3]*ny+n[6]*nz,ty=n[1]*nx+n[4]*ny+n[7]*nz,tz=n[2]*nx+n[5]*ny+n[8]*nz,inv=1/(Math.hypot(tx,ty,tz)||1);
       nout[j]=tx*inv;nout[j+1]=ty*inv;nout[j+2]=tz*inv;
      }
      if(data.tangent){const ts=o.geometry.attributes.tangent.array,to=offsets[k]*4;for(let i=0;i<ts.length;i+=4){const x=ts[i],y=ts[i+1],z=ts[i+2],tx=m[0]*x+m[4]*y+m[8]*z,ty=m[1]*x+m[5]*y+m[9]*z,tz=m[2]*x+m[6]*y+m[10]*z,inv=1/(Math.hypot(tx,ty,tz)||1);data.tangent[to+i]=tx*inv;data.tangent[to+i+1]=ty*inv;data.tangent[to+i+2]=tz*inv;data.tangent[to+i+3]=ts[i+3];}geometry.attributes.tangent.needsUpdate=true;}
      geometry.attributes.position.needsUpdate=true;geometry.attributes.normal.needsUpdate=true;
    }
    box.getBoundingSphere(bounds);geometry.boundingSphere=bounds;geometry.boundingBox=box;
  }
  return {batch,meshes,sync,transform,normal,welded,cacheStats};
}
export function buildArticulatedBatches(heroGroup,crowdGroup,{cpu=false,tangentBasis=false,cacheOrder=false}={}){
  const all=[],roots=[heroGroup,...crowdGroup.children.filter(o=>o.isGroup)],host=new THREE.Group();host.name='v9-pose-preserving-mesh-batches';
  const parent=heroGroup.parent;parent.add(host);
  let sourceMeshes=0;
  for(const root of roots){
    const bag=new Map();candidates(root,bag);
    for(const list of bag.values())for(let i=0;i<list.length;i+=MAX_MESHES){const chunk=list.slice(i,i+MAX_MESHES);if(chunk.length<2)continue;const item=makeBatch(chunk,host,cpu,tangentBasis,cacheOrder);item.batch.userData.isObserver=root!==heroGroup&&root.name!=='npc-jade-apprentice';all.push(item);sourceMeshes+=chunk.length;}
  }
  let extraWelded=0,extraCache={saved:0,before:0,after:0};if(!cpu){const visited=new Set();for(const root of roots)root.traverse(o=>{if(o.isMesh&&o.visible&&o.geometry&&!o.userData?.skipRigidWeld&&!o.geometry.userData?.preIndexed&&!o.isSkinnedMesh&&!o.isInstancedMesh&&o.geometry.attributes.position&&!Object.values(o.geometry.attributes).some(a=>a.isInterleavedBufferAttribute)&&!o.geometry.morphAttributes.position?.length&&!visited.has(o.geometry)){visited.add(o.geometry);extraWelded+=weldRigidVertices(o.geometry);if(cacheOrder&&!o.material?.transparent){const cs=reorderVertexCache(o.geometry);for(const k of Object.keys(extraCache))extraCache[k]+=cs[k];}
      // Remaining single meshes (including face atlas and props) retain the
      // same maps; use an explicit UV tangent where the topology supports it.
      if(tangentBasis&&o.material?.normalMap&&o.geometry.index&&o.geometry.attributes.uv&&o.geometry.attributes.normal&&!o.geometry.attributes.tangent){
        o.geometry.computeTangents();
        if(o.geometry.attributes.tangent?.array.some(v=>!Number.isFinite(v)))o.geometry.deleteAttribute('tangent');
      }}});}
  // Landscape matrices are fixed. Only the articulated actors need world
  // propagation every tick; secondary cached figures need their palette
  // upload only when their existing observer layer is actually redrawn.
  parent.updateWorldMatrix(true,true);
  function sync({dynamic=true,observers=true}={}){
    parent.updateWorldMatrix(true,false);host.updateWorldMatrix(false,false);
    if(dynamic)heroGroup.updateWorldMatrix(false,true);
    crowdGroup.updateWorldMatrix(false,false);
    for(const o of crowdGroup.children){
      const leading=o.name==='npc-jade-apprentice'||o.name==='npc-ground-contact-jade-apprentice';
      if((leading&&dynamic)||(!leading&&observers))o.updateWorldMatrix(false,true);
    }
    for(const item of all)if(item.batch.userData.isObserver?observers:dynamic)item.sync();
  }
  sync();return {group:host,sourceMeshes,batches:all.length,savedDraws:sourceMeshes-all.length,weldedVertices:extraWelded+all.reduce((s,b)=>s+b.welded,0),cacheStats:all.reduce((acc,b)=>{for(const k of Object.keys(acc))acc[k]+=b.cacheStats[k];return acc;},extraCache),cpu,sync,items:all};
}
