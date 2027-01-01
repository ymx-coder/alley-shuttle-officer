// Live six-face scene capture. v15 additionally separates the martial
// landscape's color and depth from moving performers to preserve occlusion.
import THREE from './three-runtime.js';
export const canReproject=(a,b)=>!!a&&!!b&&Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z)<.025;
export function createOrbitPanorama(renderer,{size=640}={}){
 const liteScene=new THREE.Scene(),screen=new THREE.Scene(),screenCamera=new THREE.OrthographicCamera(-1,1,1,-1,0,2);
 screenCamera.position.z=1;
 let rt=null,depth=null,cube=null,key=null,origin=null,done=0,lastMs=0,layered=false;
 const faceOrder=[5,0,1,4,2,3];
 const depthMaterial=new THREE.MeshDepthMaterial({depthPacking:THREE.RGBADepthPacking,side:THREE.DoubleSide});
 const mat=new THREE.ShaderMaterial({
   uniforms:{uColor:{value:null},uDepth:{value:null},uInverse:{value:new THREE.Matrix4()},uWorld:{value:new THREE.Matrix4()},uNear:{value:.1},uFar:{value:260}},
   depthTest:true,depthWrite:true,depthFunc:THREE.AlwaysDepth,
   vertexShader:'varying vec2 vN;void main(){vN=position.xy;gl_Position=vec4(position.xy,0.,1.);}',
   fragmentShader:`varying vec2 vN;uniform samplerCube uColor,uDepth;uniform mat4 uInverse,uWorld;uniform float uNear,uFar;
   #include <packing>
   void main(){
    vec4 un=uInverse*vec4(vN,1.,1.);vec3 ray=normalize(un.xyz/un.w),world=normalize(mat3(uWorld)*ray);
    vec4 d=textureCube(uDepth,world);
    float faceDepth=unpackRGBAToDepth(d);
    float faceZ=perspectiveDepthToViewZ(clamp(faceDepth,0.,1.),uNear,uFar);
    float major=max(abs(world.x),max(abs(world.y),abs(world.z)));
    float viewZ=(-faceZ/max(.0001,major))*ray.z;
    gl_FragDepth=faceDepth>.99998?1.:clamp(viewZToPerspectiveDepth(viewZ,uNear,uFar),0.,1.);
    gl_FragColor=textureCube(uColor,world);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
   }`
 });
 const quad=new THREE.Mesh(new THREE.PlaneGeometry(2,2),mat);quad.frustumCulled=false;screen.add(quad);
 const clearColor=new THREE.Color();
 function invalidate(){key=null;origin=null;done=0;liteScene.background=null;}
 function reset(k,camera,withDepth){
  if(!rt){
   const type=renderer.extensions.has('EXT_color_buffer_float')?THREE.HalfFloatType:THREE.UnsignedByteType;
   rt=new THREE.WebGLCubeRenderTarget(size,{type,depthBuffer:true,generateMipmaps:false,minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter});
   cube=new THREE.CubeCamera(camera.near,camera.far,rt);cube.coordinateSystem=renderer.coordinateSystem;cube.updateCoordinateSystem();
  }
  if(withDepth&&!depth)depth=new THREE.WebGLCubeRenderTarget(size,{type:THREE.UnsignedByteType,depthBuffer:true,generateMipmaps:false,minFilter:THREE.NearestFilter,magFilter:THREE.NearestFilter});
  key=k;origin=camera.position.clone();done=0;layered=withDepth;cube.position.copy(origin);cube.updateMatrixWorld(true);
 }
 function prime(scene,camera,k,{excludeLayer=7,withDepth=false}={}){
  if(k!==key||layered!==withDepth||!canReproject(origin,camera.position))reset(k,camera,withDepth);
  if(done===6)return true;
  const priorTarget=renderer.getRenderTarget(),priorFace=renderer.getActiveCubeFace(),priorMip=renderer.getActiveMipmapLevel();
  const oldMask=cube.layers.mask,c0=performance.now(),auto=renderer.autoClear,oldBg=scene.background,override=scene.overrideMaterial,alpha=renderer.getClearAlpha();
  renderer.getClearColor(clearColor);
  cube.layers.mask=withDepth?(1<<1):camera.layers.mask&~(1<<excludeLayer);renderer.autoClear=true;
  const face=faceOrder[done],faceCamera=cube.children[face],hidden=[];
  try{
   renderer.setRenderTarget(rt,face);renderer.render(scene,faceCamera);
   if(withDepth){
    // Translucent contact cards/light sheets must not become solid blockers.
    scene.traverseVisible(o=>{if(o.isPoints||o.isSprite||o.isLine||(o.isMesh&&([].concat(o.material)).some(m=>m.transparent||m.isShaderMaterial||m.alphaTest>0))){hidden.push(o);o.visible=false;}});
    scene.background=null;scene.overrideMaterial=depthMaterial;renderer.setClearColor(0xffffff,1);
    renderer.setRenderTarget(depth,face);renderer.render(scene,faceCamera);
   }
   done++;
  }finally{
   for(const o of hidden)o.visible=true;scene.background=oldBg;scene.overrideMaterial=override;renderer.setClearColor(clearColor,alpha);
   renderer.setRenderTarget(priorTarget,priorFace,priorMip);renderer.autoClear=auto;cube.layers.mask=oldMask;lastMs=performance.now()-c0;
  }
  if(done===6){liteScene.background=rt.texture;mat.uniforms.uColor.value=rt.texture;mat.uniforms.uDepth.value=depth?.texture||null;}
  return done===6;
 }
 function isReady(k,camera){return done===6&&k===key&&canReproject(origin,camera.position);}
 function present(camera){
  if(done!==6)return false;
  const auto=renderer.autoClear;renderer.autoClear=true;
  try{
   renderer.setRenderTarget(null);
   if(layered){camera.updateWorldMatrix(true,false);mat.uniforms.uInverse.value.copy(camera.projectionMatrixInverse);mat.uniforms.uWorld.value.copy(camera.matrixWorld);mat.uniforms.uNear.value=camera.near;mat.uniforms.uFar.value=camera.far;renderer.render(screen,screenCamera);}
   else renderer.render(liteScene,camera);
  }finally{renderer.autoClear=auto;}
  return true;
 }
 return {prime,present,isReady,invalidate,dispose(){invalidate();rt?.dispose();depth?.dispose();mat.dispose();depthMaterial.dispose();quad.geometry.dispose();rt=depth=cube=null;},get progress(){return done;},get lastMs(){return lastMs;},get layered(){return layered;},size};
}
