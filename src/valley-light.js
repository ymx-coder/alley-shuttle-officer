import THREE from './three-runtime.js';
import { surface } from './craft-v26.js';
import { loadTexture } from './stage-textures.js';

export function valleyMaps() {
  const depth = loadTexture('./src/assets/v26/sun-depth.png','#000000');
  depth.generateMipmaps = false;
  depth.minFilter = depth.magFilter = THREE.NearestFilter;
  return { sunMap: {value:depth} };
}

// Orthographic camera from light.py, converted from Z-up to Y-up. The static
// penumbra costs five lookups instead of another draw of the valley each frame.
export const valleyLight = `
  uniform sampler2D sunMap;
  const vec3 sunward = vec3(-.539457,.774382,-.330635);
  float sunSample(vec2 uv, float z) {
    return smoothstep(.001,.006,texture2D(sunMap,uv).r-z);
  }
  float shadeAt(vec3 pos) {
    vec3 q = (pos-vec3(0.,3.,-8.))/48.;
    vec2 uv = vec2(dot(q,vec3(-.522562,0.,.852601)),dot(q,vec3(.660239,.632719,.404662)))+.5;
    float fade = 1.-smoothstep(.407,.49,max(abs(uv.x-.5),abs(uv.y-.5)));
    float z = dot(q,sunward)+.5;
    vec2 dx=vec2(1.49,.61)/1792., dy=vec2(-dx.y,dx.x);
    return fade*(.28*sunSample(uv,z)+.18*(sunSample(uv+dx,z)+sunSample(uv-dx,z)+sunSample(uv+dy,z)+sunSample(uv-dy,z)));
  }
  vec3 stock(vec3 c,float distanceToLens){
    vec3 x = max(vec3(0.), c-.010);
    x = (x*(1.58*x+.20))/(x*(1.4*x+.52)+.12);
    vec3 result = mix(vec3(dot(x,vec3(.24,.67,.09))),x,.9);
    return mix(result,vec3(.392,.537,.536),.185*smoothstep(11.,47.,distanceToLens));
  }
`;

// One instanced batch for translucent needles and shoreline scrub. Each branch
// keeps its 3D foliage core, with crossed sprays rotated about its own stem.
export function needleCrowns(anchors, hills, uniforms, economy) {
  const spots=[];
  let state=1962;
  function rnd(){ state=(Math.imul(1664525,state)+1013904223)>>>0;return state/4294967296; }
  for(const [x,y,z,r,h] of anchors) {
    if (z>-5.3 && z<-1.85 && x>-8.03 && x<-4.74 && y<3.8) continue;
    if (z>2.92 && z<6.25 && x>3.5 && x<8.12 && y<3.9) continue;
    const yaw = rnd()*Math.PI;
    for (let i=0;i<(economy?2:3);i++) {
      const dir=yaw+i*2.094, reach=i?r*(.27+rnd()*.41):0;
      spots.push([x+Math.cos(dir)*reach,y-h*(i?.71:.32),z+Math.sin(dir)*reach,
        r*(2.44+1.25*rnd()),Math.max(.115,h*(2.87+1.18*rnd())),dir,.74+.7*rnd()]);
    }
  }
  const g=hills.geometry, p=g.attributes.position, a=g.index.array;
  const limit=economy?2300:4130;
  for(let i=0,n=0;i<limit*20 && n<limit;i++) {
    const k=3*Math.floor(rnd()*a.length/3), u=a[k],v=a[k+1],w=a[k+2];
    const up=(p.getZ(v)-p.getZ(u))*(p.getX(w)-p.getX(u))-(p.getX(v)-p.getX(u))*(p.getZ(w)-p.getZ(u));
    if(up<.004) continue;
    const x=(p.getX(u)+p.getX(v)+p.getX(w))/3, z=(p.getZ(u)+p.getZ(v)+p.getZ(w))/3;
    const y=(p.getY(u)+p.getY(v)+p.getY(w))/3;
    if(y<.12 || y>13 || Math.abs(x)>24 || z>11 || z<-34 || Math.abs(x)<3.5) continue;
    if(Math.abs(x)<8.9 && z>-8 && z<9) continue;
    if(Math.cos(x*1.93+z*.46)+Math.sin(z*1.09+y*.78)<-.38) continue;
    const r=(.321+rnd()*.57)*(1.27-y*.043);
    const angle=rnd()*Math.PI, color=.72+rnd()*.72;
    spots.push([x,y-r*.32,z,r*2.06,r*.98,angle,color]);n++;
    if (rnd()>.44) {
      spots.push([x,y-r*.30,z,r*1.87,r*.72,angle+1.73,color*.79]);n++;
    }
  }
  const spray = surface('pine-spray');
  spray.colorSpace=THREE.SRGBColorSpace;
  const mat = new THREE.ShaderMaterial({
    side:THREE.DoubleSide, uniforms:{wind:uniforms.wind,sunMap:uniforms.sunMap,spray:{value:spray}},
    vertexShader:`
      uniform float wind;
      varying vec2 st;
      varying vec3 wp, tone;
      void main(){
        st=uv; tone=instanceColor;
        wp=(modelMatrix*instanceMatrix*vec4(position,1.)).xyz;
        wp.x += sin(wind*.95+wp.z*.55+wp.x*.4)*.028*uv.y;
        gl_Position = projectionMatrix*viewMatrix*vec4(wp,1.);
      }`,
    fragmentShader:`
      varying vec2 st;
      varying vec3 wp,tone;
      uniform sampler2D spray;
      ${valleyLight}
      void main(){
        vec4 leaf=texture2D(spray,st);
        if (leaf.a<.29) discard;
        float dist=length(wp-cameraPosition);
        vec3 c=leaf.rgb*tone*(.34+1.22*st.y)*(1.-.62*shadeAt(wp));
        c += vec3(.043,.063,.027)*st.y*st.y;
        c=mix(stock(c,dist),vec3(.32,.461,.432),.71*smoothstep(15.,47.,dist));
        gl_FragColor=vec4(c,1.);
        #include <colorspace_fragment>
      }`
  });
  const mesh=new THREE.InstancedMesh(new THREE.PlaneGeometry(1,1).translate(0,.5,0),mat,spots.length);
  mesh.name='松梢与岩坡灌丛';
  const matrix=new THREE.Matrix4(), scale=new THREE.Vector3(), col=new THREE.Color();
  spots.forEach(([x,y,z,width,height,angle,tone],i)=>{
    matrix.makeRotationY(angle).scale(scale.set(width,height,1)).setPosition(x,y,z);
    mesh.setMatrixAt(i,matrix);mesh.setColorAt(i,col.setRGB(tone*.87,tone,tone*.97));
  });
  return mesh;
}
