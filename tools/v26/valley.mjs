// Reuse the exact runtime rest meshes. Moving subjects do not cast into the static map.
import {buildLandscape} from '../../src/landscape.js';
import THREE from '../../src/three-runtime.js';
import fs from 'node:fs';
const {group}=buildLandscape({economy:false});
const out=fs.openSync(process.argv[2],'w');
for (const name of ['石青石绿 · 群峦','临水村屋 · 水榭 · 石拱桥','苍松 · 岸线','山林树群','乌篷渔舟','艄公 · 近景雕刻']) {
  const o=group.getObjectByName(name);
  const index = Uint32Array.from(o.geometry.index.array);
  const pt=o.geometry.attributes.position;
  const p=new THREE.Vector3(), m=new THREE.Matrix4();
  const n=o.isInstancedMesh?o.count:1;
  const pos=new Float32Array(pt.count*3*n);
  const tris=new Uint32Array(index.length*n);
  for(let i=0;i<n;i++){
    if(o.isInstancedMesh)o.getMatrixAt(i,m);
    for(let j=0;j<pt.count;j++) p.fromBufferAttribute(pt,j).applyMatrix4(m).toArray(pos,(i*pt.count+j)*3);
    for(let k=0;k<index.length;k++) tris[i*index.length+k]=index[k]+i*pt.count;
  }
  fs.writeSync(out,new Uint32Array([pos.length/3,tris.length/3]));
  fs.writeSync(out,pos);
  fs.writeSync(out,tris);
  console.log(name, pos.length/3, tris.length/3);
}
fs.closeSync(out);
