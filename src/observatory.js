import THREE from './three-runtime.js';
import equipment from './assets/v26/field-kit.js';

// Static Blender assemblies share a single draw call. Local coordinates use mm.
export function cabinEquipment() {
  const points=[], pigments=[], kinds=[], triangles=[];
  const p=new THREE.Vector3(), color=new THREE.Color();
  for(const [,origin,yaw,count,encoded] of equipment) {
    const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
    const view=new DataView(bytes.buffer);
    const offset=kinds.length;
    const transform=new THREE.Matrix4().makeRotationY(yaw).setPosition(...origin);
    for(let i=0;i<count*10;i+=10) {
      p.set(view.getInt16(i,true),view.getInt16(i+2,true),view.getInt16(i+4,true));
      p.multiplyScalar(.001).applyMatrix4(transform).toArray(points,points.length);
      color.setRGB(bytes[i+6]/255,bytes[i+7]/255,bytes[i+8]/255,THREE.SRGBColorSpace);
      color.toArray(pigments,pigments.length);
      kinds.push(bytes[i+9]);
    }
    for(let i=count*10;i<bytes.length;i+=2) triangles.push(offset+view.getUint16(i,true));
  }
  const indexed=new THREE.BufferGeometry();
  indexed.setAttribute('position',new THREE.Float32BufferAttribute(points,3));
  indexed.setAttribute('pigment',new THREE.Float32BufferAttribute(pigments,3));
  indexed.setAttribute('kind',new THREE.Float32BufferAttribute(kinds,1));
  indexed.setIndex(triangles);
  const geo=indexed.toNonIndexed();
  geo.computeVertexNormals();
  const mat=new THREE.ShaderMaterial({
    vertexShader:`
      attribute vec3 pigment;
      attribute float kind;
      varying vec3 vP, vN;
      varying vec4 vTint;
      void main(){
        vP=position;
        vN=normal;
        vTint=vec4(pigment,kind);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:`
      varying vec3 vP, vN;
      varying vec4 vTint;
      void main(){
        vec3 N=normalize(vN),V=normalize(cameraPosition-vP);
        vec3 L=normalize(vec3(.65,1.,.54)), S=normalize(vec3(-.48,.45,-.91));
        vec3 light=vec3(-10.49,-1.26,-6.90)-vP;
        if(vP.x>0.)light=vec3(11.73,-1.286,-5.285)-vP;
        vec3 amber=vec3(1.,.59,.27),ice=vec3(.39,.68,1.);
        float lamp=2.35*max(0.,dot(normalize(light),N))/(.32+dot(light,light));
        vec3 lit=vec3(.36,.29,.245)+.36*max(N.y,0.)
            +amber*(lamp+1.21*max(0.,dot(L,N)))+ice*max(0.,dot(S,N));
        float metal=float(vTint.a>.5);
        float grain=sin(dot(vP,vec3(6.3,169.,132.))+3.*sin(vP.x*6.+vP.z*2.));
        vec3 R=reflect(-V,N);
        vec3 glint=amber*pow(max(0.,dot(R,L)),37.)+ice*pow(max(0.,dot(R,S)),18.);
        float rim=pow(1.-clamp(dot(V,N),0.,1.),3.);
        vec3 c=vTint.rgb*lit*(1.+.037*grain);
        c+=mix(vec3(.075),vTint.rgb*1.8,metal)*glint;
        c+=ice*(.12+.42*metal)*rim+metal*vTint.rgb*(.58*smoothstep(.28,.42,R.y));
        if(vTint.a>1.5)c=vTint.rgb*(vTint.b>vTint.r?vec3(.86,1.68,2.44):vec3(3.7,2.08,1.05))*(1.-.24*rim);
        gl_FragColor=vec4(c,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  });
  const mesh=new THREE.Mesh(geo,mat);
  mesh.name='观测舱 · 折射镜、星图、导航台和茶车';
  return mesh;
}
