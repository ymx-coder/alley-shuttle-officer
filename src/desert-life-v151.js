// v15.1 original procedural scenery. Inspired only by the general ideas
// of flocking, branching forms, and timed camera curves. No imported assets.
import THREE from './three-runtime.js';
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const rng=seed=>()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);

// A normalized camera handover curve authored here, not AE data or plugin.
export function cameraHandoverWeight(seconds){
 const t=clamp(seconds/.36,0,1);
 return 1-t*t*(3-2*t);
}
export function createFlock({count=12,seed=7151}={}){
 const random=rng(seed),agents=[];
 for(let i=0;i<count;i++){
  const a=i*2.399963,r=1.8+.23*i;
  agents.push({x:Math.cos(a)*r,y:Math.sin(a*1.31)*.9,z:Math.sin(a)*r,vx:.6+random()*.2,vy:(random()-.5)*.13,vz:.25+random()*.25,phase:random()*Math.PI*2});
 }
 // Separation, local average direction, and local center blended with a
 // gentle recirculating drift. Bounded fixed substep; no random teleport.
 function step(dt,t=0){
  dt=clamp(dt,0,.08);const old=agents.map(p=>({...p}));
  for(let i=0;i<agents.length;i++){
   const p=agents[i],s=old[i];let sx=0,sy=0,sz=0,ax=0,ay=0,az=0,cx=0,cy=0,cz=0,n=0;
   for(let j=0;j<old.length;j++){if(j===i)continue;const q=old[j],dx=q.x-s.x,dy=q.y-s.y,dz=q.z-s.z,d2=dx*dx+dy*dy+dz*dz;
    if(d2>16)continue;n++;ax+=q.vx;ay+=q.vy;az+=q.vz;cx+=q.x;cy+=q.y;cz+=q.z;
    if(d2<1.05&&d2>.0001){sx-=dx/(d2+.08);sy-=dy/(d2+.08);sz-=dz/(d2+.08);}
   }
   const m=n?1/n:0;let fx=sx*.95+(ax*m-s.vx)*.23+(cx*m-s.x)*(n?.12:0),fy=sy*.7+(ay*m-s.vy)*.22+(cy*m-s.y)*(n?.09:0),fz=sz*.95+(az*m-s.vz)*.23+(cz*m-s.z)*(n?.12:0);
   fx+=-.13*s.x+.28*Math.cos(t*.23);fy+=-.40*s.y+.07*Math.sin(t*.64+s.phase);fz+=-.13*s.z+.28*Math.sin(t*.23);
   p.vx=clamp(s.vx+fx*dt,-1.6,1.6);p.vy=clamp(s.vy+fy*dt,-.72,.72);p.vz=clamp(s.vz+fz*dt,-1.6,1.6);
   p.x=clamp(s.x+p.vx*dt,-6,6);p.y=clamp(s.y+p.vy*dt,-1.7,1.7);p.z=clamp(s.z+p.vz*dt,-6,6);
  }
  return agents;
 }
 return {agents,step};
}

function branch(p,c,indices,points,r0,r1,sides,random){
 const off=p.length/3,curve=new THREE.CatmullRomCurve3(points),rings=points.length+1;
 const bark=new THREE.Color('#5b4630'),warm=new THREE.Color('#b49b77');
 for(let j=0;j<rings;j++){
  const t=j/(rings-1),v=curve.getPoint(t),d=curve.getTangent(t),u=new THREE.Vector3(0,0,1);
  if(Math.abs(u.dot(d))>.85)u.set(1,0,0);
  u.cross(d).normalize();const w=new THREE.Vector3().crossVectors(d,u).normalize();
  const radius=r0*Math.pow(1-t,.85)+r1*t;
  for(let k=0;k<sides;k++){
   const a=k/sides*2*Math.PI,r=radius*(1+.12*Math.sin(k*3.2+j*.74)+.06*random());
   p.push(v.x+(u.x*Math.cos(a)+w.x*Math.sin(a))*r,v.y+(u.y*Math.cos(a)+w.y*Math.sin(a))*r,v.z+(u.z*Math.cos(a)+w.z*Math.sin(a))*r);
   const tint=bark.clone().lerp(warm,.13+.17*((k%2)+random()*.6)+.24*t);c.push(tint.r,tint.g,tint.b);
  }
 }
 for(let j=0;j<rings-1;j++)for(let k=0;k<sides;k++){
  const a=off+j*sides+k,b=off+j*sides+(k+1)%sides;indices.push(a,a+sides,b,b,a+sides,b+sides);
 }
}

export function buildDryTrees({groundHeight=()=>0,economy=false}={}){
 const p=[],c=[],indices=[],random=rng(54151);let branchCount=0;
 for(const [x,z,h,lean] of [[-13.8,-14.3,4.4,.7],[14.5,-24.0,3.35,-.6],[-22,-33,5.1,1.0]]){
  const b=groundHeight(x,z)-.03,base=new THREE.Vector3(x,b,z);
  const pt=(xx,yy,zz)=>base.clone().add(new THREE.Vector3(xx,yy,zz));
  const top=pt(lean,h,.12),trunk=[pt(0,0,0),pt(-.12,h*.24,.1),pt(lean*.36,h*.55,-.11),pt(lean*.78,h*.84,.13),top];
  branch(p,c,indices,trunk,.22,.019,economy?7:10,random);branchCount++;
  for(let j=0;j<6;j++){
   const a=j*2.399963+random()*.35,t=.28+j*.093,yy=h*t,len=h*(.54-j*.047)*( .83+random()*.3);
   const root=pt(lean*t*t,yy,.02),mid=root.clone().add(new THREE.Vector3(Math.cos(a)*len*.5,len*.29,Math.sin(a)*len*.5));
   const end=mid.clone().add(new THREE.Vector3(Math.cos(a+.18)*len*.5,len*(.28+random()*.16),Math.sin(a+.18)*len*.5));
   branch(p,c,indices,[root,mid,end],.078-j*.006,.006,economy?5:7,random);branchCount++;
   for(let k=0;k<2;k++){
    const a2=a+(k===0?-.82:.66),start=mid.clone().lerp(end,.18+k*.32),l=len*(.29+random()*.12);
    const tip=start.clone().add(new THREE.Vector3(Math.cos(a2)*l,l*.6,Math.sin(a2)*l));
    branch(p,c,indices,[start,start.clone().lerp(tip,.56).add(new THREE.Vector3(.035,.015,0)),tip],.018,.0025,economy?4:6,random);branchCount++;
   }
  }
 }
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));g.setAttribute('color',new THREE.Float32BufferAttribute(c,3));g.setIndex(indices);g.computeVertexNormals();g.computeBoundingSphere();
 const mesh=new THREE.Mesh(g,new THREE.MeshStandardMaterial({vertexColors:true,roughness:.97,side:THREE.DoubleSide}));mesh.name='v151-original-dry-trees';mesh.receiveShadow=true;
 return {mesh,branches:branchCount,triangles:indices.length/3};
}

export function buildDesertFlock({economy=false}={}){
 const sim=createFlock({count:economy?12:18}),n=sim.agents.length;
 const a=new Float32Array(n*4*3*3),geometry=new THREE.BufferGeometry();
 geometry.setAttribute('position',new THREE.BufferAttribute(a,3).setUsage(THREE.DynamicDrawUsage));
 const mesh=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({color:'#514130',side:THREE.DoubleSide,fog:true}));mesh.name='v151-flock-merged';mesh.frustumCulled=false;
 let last=0,elapsed=0;
 function redraw(t){
  let off=0;for(const b of sim.agents){
   const x=-10+b.x+2.9*Math.sin(t*.12),y=8.5+b.y+.8*Math.sin(t*.13),z=-35+b.z+2.0*Math.cos(t*.12),theta=Math.atan2(b.vz,b.vx),cx=Math.cos(theta),cz=Math.sin(theta),flap=Math.sin(t*6+b.phase)*.085;
   const tr=(f,u,v)=>[x+cx*f-cz*u,y+v,z+cz*f+cx*u];
   const head=tr(.16,0,0),tail=tr(-.19,0,0),l=tr(-.04,.34,flap),r=tr(-.04,-.34,flap),le=tr(-.14,.12,.018),re=tr(-.14,-.12,.018);
   for(const v of [head,l,le,le,l,tail,head,re,r,re,tail,r]){a.set(v,off);off+=3;}
  }geometry.attributes.position.needsUpdate=true;geometry.computeBoundingBox();geometry.computeBoundingSphere();
 }
 redraw(0);
 return {mesh,count:n,tick(t,dt){elapsed+=Math.max(0,Math.min(dt,.12));if(t-last<.13)return;last=t;const h=Math.min(.32,elapsed);elapsed=0;for(let q=h;q>1e-6;q-=.05)sim.step(Math.min(q,.05),t);redraw(t);}};
}
