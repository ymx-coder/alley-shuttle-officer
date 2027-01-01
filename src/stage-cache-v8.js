// Stable depth-aware environment cache and optional low-frequency observer
// layer. Same 3D geometry and texture resolution in all passes; only secondary
// pose redraw cadence is decoupled from the two leading performers.
import THREE from './three-runtime.js';
export function createDirtyBounds(){
  // Conservative projected dirty bounds, including last frame. Geometry
  // and texture data are not changed; unchanged framebuffer pixels survive.
  // A near-plane intersection or unknown custom mesh triggers full restore.
  const corner=new THREE.Vector3(),local=new THREE.Vector3(),box=new THREE.Box3();
  return function actorRect(scene,camera,w,h,layer=4){
    let xmin=w,ymin=h,xmax=0,ymax=0,full=false,seen=false,pointPadding=false;
    scene.traverseVisible(o=>{
      if(full||!(o.layers.mask&layer)||!(o.isMesh||o.isPoints||o.isLine))return;
      if(o.isPoints)pointPadding=true;
      if(o.isInstancedMesh||o.isSkinnedMesh){full=true;return;}
      const g=o.geometry;if(!g?.attributes.position){full=true;return;}
      if(o.isPoints||o.isLine||g.attributes.position.usage===THREE.DynamicDrawUsage){g.computeBoundingBox();}
      else if(!g.boundingBox)g.computeBoundingBox();
      if(!g.boundingBox||g.boundingBox.isEmpty())return;
      box.copy(g.boundingBox);
      let right=-Infinity,left=Infinity,bottom=Infinity,top=-Infinity;
      for(let i=0;i<8;i++){
        corner.set(i&1?box.max.x:box.min.x,i&2?box.max.y:box.min.y,i&4?box.max.z:box.min.z).applyMatrix4(o.matrixWorld);
        local.copy(corner).applyMatrix4(camera.matrixWorldInverse);
        if(local.z>=-camera.near){full=true;return;}
        corner.project(camera);
        const x=(corner.x*.5+.5)*w,y=(corner.y*.5+.5)*h;
        left=Math.min(left,x);right=Math.max(right,x);bottom=Math.min(bottom,y);top=Math.max(top,y);
      }
      const p=o.isPoints?39:3;
      if(right+p<0||left-p>w||top+p<0||bottom-p>h)return;

      seen=true;
      xmin=Math.min(xmin,left);xmax=Math.max(xmax,right);ymin=Math.min(ymin,bottom);ymax=Math.max(ymax,top);
    });
    const pad=pointPadding?39:3; // point sprite max 72 device px plus raster edge
    return full||!seen?[0,0,w,h]:[Math.max(0,Math.floor(xmin-pad)),Math.max(0,Math.floor(ymin-pad)),Math.min(w,Math.ceil(xmax+pad)),Math.min(h,Math.ceil(ymax+pad))];
  };
}
export function createDepthSceneCache(renderer,{observerLayer=false,presentDirect=false,displayBlit=false,dirtyRestore=false}={}) {
  const gl=renderer.getContext();
  if(!gl.blitFramebuffer||!gl.DRAW_FRAMEBUFFER_BINDING)return null;
  let lastRect=null,lastObserverRect=null,lastExposure=NaN;
  let base=null,observers=null,work=null,display=null,key=null,disabled=false,baseStats=null,observerStats=null,created=0,observerStamp=-Infinity,lastActive=false,lastObserverPose=null;
  const screen=new THREE.Scene(),cam=new THREE.OrthographicCamera(-1,1,1,-1,0,2);cam.position.z=1;
  const mat=new THREE.MeshBasicMaterial({color:'white',toneMapped:true,depthTest:false,depthWrite:false});
  const directMat=new THREE.ShaderMaterial({
   // One full-screen pass restores the scene's exact cached color AND depth.
   // Dynamic objects then use the regular screen shader/tone mapping.
   uniforms:{uColor:{value:null},uDepth:{value:null}},depthTest:true,depthWrite:true,depthFunc:THREE.AlwaysDepth,
   vertexShader:'varying vec2 vCacheUv;void main(){vCacheUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
   fragmentShader:`uniform sampler2D uColor,uDepth;varying vec2 vCacheUv;
    void main(){gl_FragColor=texture2D(uColor,vCacheUv);gl_FragDepth=texture2D(uDepth,vCacheUv).x;
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    }`
  });
  // Convert only when the background/observer texture changes. The output
  // uses the exact Three ACES curve and linear-to-sRGB encoding; its texture
  // is deliberately marked Linear so RGBA8 contains the already encoded bytes.
  // Copy matching color+depth attachments straight to default framebuffer
  // when WebGL2 exposes compatible formats. If the first blit fails, fall
  // back to v9's full-screen depth texture pass without changing quality.
  let canBlit=displayBlit&&presentDirect,blitChecked=false,blitColorOnly=false,displayExposure=-1;
  const displayMat=new THREE.ShaderMaterial({toneMapped:false,depthTest:true,depthWrite:true,depthFunc:THREE.AlwaysDepth,
    uniforms:{uColor:{value:null},uDepth:{value:null},toneMappingExposure:{value:1}},
    vertexShader:directMat.vertexShader,
    fragmentShader:`uniform sampler2D uColor,uDepth;varying vec2 vCacheUv;
      #include <tonemapping_pars_fragment>
      void main(){vec4 c=texture2D(uColor,vCacheUv);
      vec3 x=ACESFilmicToneMapping(c.rgb);
      vec3 rgb=mix(12.92*x,1.055*pow(max(x,vec3(0.)),vec3(.4166666667))-.055,step(vec3(.0031308),x));
      gl_FragColor=vec4(rgb,c.a);gl_FragDepth=texture2D(uDepth,vCacheUv).x;}`
  });
  const depthOnlyMat=new THREE.ShaderMaterial({toneMapped:false,colorWrite:false,depthTest:true,depthWrite:true,depthFunc:THREE.AlwaysDepth,
    uniforms:{uDepth:{value:null}},vertexShader:directMat.vertexShader,
    fragmentShader:'uniform sampler2D uDepth;varying vec2 vCacheUv;void main(){gl_FragDepth=texture2D(uDepth,vCacheUv).x;gl_FragColor=vec4(0.);}'});
  const quad=new THREE.Mesh(new THREE.PlaneGeometry(2,2),mat);quad.frustumCulled=false;screen.add(quad);
  function reset(){lastRect=null;lastObserverRect=null;lastExposure=NaN;base?.dispose();observers?.dispose();work?.dispose();display?.dispose();base=observers=work=display=null;key=null;displayExposure=-1;blitChecked=false;blitColorOnly=false;baseStats=observerStats=null;observerStamp=-Infinity;}
  function ensure(w,h){
    if(base?.width===w&&base?.height===h)return;reset();
    const type=gl.getExtension('EXT_color_buffer_float')?THREE.HalfFloatType:THREE.UnsignedByteType;
    const options={type,depthBuffer:true,stencilBuffer:false,minFilter:THREE.NearestFilter,magFilter:THREE.NearestFilter,generateMipmaps:false};
    base=new THREE.WebGLRenderTarget(w,h,options);if(observerLayer)observers=new THREE.WebGLRenderTarget(w,h,options);
    if(presentDirect){
      for(const rt of [base,observers].filter(Boolean)){rt.depthTexture=new THREE.DepthTexture(w,h,THREE.UnsignedIntType);rt.depthTexture.minFilter=rt.depthTexture.magFilter=THREE.NearestFilter;}
      quad.material=directMat;
      if(canBlit){display=new THREE.WebGLRenderTarget(w,h,{...options,type:THREE.UnsignedByteType});display.depthTexture=new THREE.DepthTexture(w,h,THREE.UnsignedIntType);display.depthTexture.minFilter=display.depthTexture.magFilter=THREE.NearestFilter;}
    }else{work=new THREE.WebGLRenderTarget(w,h,options);mat.map=work.texture;mat.needsUpdate=true;quad.material=mat;}
  }
  function blit(source,dest,w,h,rect=null){
    renderer.setRenderTarget(source);const from=gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
    renderer.setRenderTarget(dest);const to=gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER,from);gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,to);
    const r=rect||[0,0,w,h];gl.blitFramebuffer(...r,...r,gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT,gl.NEAREST);gl.bindFramebuffer(gl.FRAMEBUFFER,to);
  }
  function blitToScreen(rt,w,h){
    renderer.setRenderTarget(rt);const from=gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);renderer.setRenderTarget(null);
    const transfer=mask=>{gl.bindFramebuffer(gl.READ_FRAMEBUFFER,from);gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,null);gl.blitFramebuffer(0,0,w,h,0,0,w,h,mask,gl.NEAREST);gl.bindFramebuffer(gl.FRAMEBUFFER,null);};
    transfer(blitColorOnly?gl.COLOR_BUFFER_BIT:gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    if(!blitChecked){blitChecked=true;let err=gl.getError();if(err!==gl.NO_ERROR){
      // Default canvas depth formats vary; a compatible color blit remains
      // useful and we can restore the exact per-pixel depth alone.
      blitColorOnly=true;transfer(gl.COLOR_BUFFER_BIT);err=gl.getError();
      if(err!==gl.NO_ERROR){canBlit=false;display?.dispose();display=null;return false;}
    }}
    return true;
  }
  const actorRect=createDirtyBounds(),size2=new THREE.Vector2();
  function render(scene,camera,cacheKey,now,active,observerPose=null,syncObservers=null){
    if(disabled)return null;
    const prevMask=camera.layers.mask,background=scene.background,auto=renderer.autoClear,worldAuto=scene.matrixWorldAutoUpdate;
    // Caller has updated current world and camera exactly once. Avoid
    // traversing the same scene graph in every independent cache pass.
    scene.matrixWorldAutoUpdate=false;
    const profile={baseMs:0,observerMs:0,displayMs:0,actorMs:0},clock=()=>performance.now();
    try{
      const size=renderer.getDrawingBufferSize(new THREE.Vector2());ensure(size.x,size.y);
      const refresh=key!==cacheKey||(!active&&now-created>1200);
      if(refresh){
        const stamp=clock();camera.layers.set(1);renderer.autoClear=true;renderer.setRenderTarget(base);renderer.render(scene,camera);
        baseStats={triangles:renderer.info.render.triangles,calls:renderer.info.render.calls};key=cacheKey;created=now;profile.baseMs=clock()-stamp;
      }
      // Perceptual temporal LOD: visible striking observer motions are
      // refreshed sooner, quiet breathing and glances less often. This is
      // secondary characters only; both performers advance every render.
      let poseDelta=Infinity;
      if(observerPose&&lastObserverPose&&observerPose.length===lastObserverPose.length){
        poseDelta=0;for(let i=0;i<observerPose.length;i++)poseDelta=Math.max(poseDelta,Math.abs(observerPose[i]-lastObserverPose[i]));
      }
      const since=now-observerStamp,movingObserver=poseDelta>.19;
      const observerRefresh=observerLayer&&(refresh||active!==lastActive||since>(active?(movingObserver?245:360):190));
      let observedRect=null;
      if(observerRefresh){
        const stamp=clock();syncObservers?.();
        // Only the union of previous and current secondary-actor bounds must
        // be restored from the static depth image. The camera key and a fresh
        // static render still force an entire copy.
        if(dirtyRestore)observedRect=actorRect(scene,camera,size.x,size.y,8);
        const restore=observedRect&&lastObserverRect&&!refresh?[Math.min(observedRect[0],lastObserverRect[0]),Math.min(observedRect[1],lastObserverRect[1]),Math.max(observedRect[2],lastObserverRect[2]),Math.max(observedRect[3],lastObserverRect[3])]:null;
        blit(base,observers,size.x,size.y,restore);
        camera.layers.set(3);scene.background=null;renderer.autoClear=false;renderer.render(scene,camera);
        observerStats={triangles:renderer.info.render.triangles,calls:renderer.info.render.calls};observerStamp=now;lastObserverPose=observerPose?.slice()||null;profile.observerMs=clock()-stamp;
      }
      lastActive=active;
      const cache=observerLayer?observers:base;
      let fastPresent=false,displayRefresh=false;
      const displayStarted=clock();
      let dirtyFraction=1,dirtyRect=null;
      if(dirtyRestore&&presentDirect&&!canBlit){
        const currentRect=actorRect(scene,camera,size.x,size.y,4),exposure=renderer.toneMappingExposure;
        const observerRect=observerRefresh?(observedRect||actorRect(scene,camera,size.x,size.y,8)):null;
        if(!refresh&&lastRect&&Math.abs(exposure-lastExposure)<.002&&(!observerRefresh||lastObserverRect)){
          const rects=[currentRect,lastRect];if(observerRect)rects.push(observerRect,lastObserverRect);
          const r=[Math.min(...rects.map(a=>a[0])),Math.min(...rects.map(a=>a[1])),Math.max(...rects.map(a=>a[2])),Math.max(...rects.map(a=>a[3]))];
          dirtyFraction=(r[2]-r[0])*(r[3]-r[1])/(size.x*size.y);
          if(dirtyFraction<.9)dirtyRect=r;else dirtyFraction=1;
        }
        lastRect=currentRect;if(observerRect)lastObserverRect=observerRect;if(!dirtyRect)lastExposure=exposure;
      }
      function applyDirty(){if(dirtyRect){const r=dirtyRect,pr=renderer.getPixelRatio();renderer.setScissor(r[0]/pr,r[1]/pr,(r[2]-r[0])/pr,(r[3]-r[1])/pr);renderer.setScissorTest(true);}}

      if(presentDirect){
        if(canBlit&&display){
          const exposure=renderer.toneMappingExposure;
          displayRefresh=refresh||observerRefresh||Math.abs(displayExposure-exposure)>.002;
          if(displayRefresh){
            displayMat.uniforms.uColor.value=cache.texture;displayMat.uniforms.uDepth.value=cache.depthTexture;displayMat.uniforms.toneMappingExposure.value=exposure;
            quad.material=displayMat;renderer.setRenderTarget(display);renderer.autoClear=true;renderer.render(screen,cam);displayExposure=exposure;
          }
          fastPresent=blitToScreen(display,size.x,size.y);
          if(fastPresent&&blitColorOnly){quad.material=depthOnlyMat;depthOnlyMat.uniforms.uDepth.value=cache.depthTexture;renderer.autoClear=false;renderer.render(screen,cam);}
        }
        if(!fastPresent){quad.material=directMat;directMat.uniforms.uColor.value=cache.texture;directMat.uniforms.uDepth.value=cache.depthTexture;renderer.setRenderTarget(null);applyDirty();renderer.autoClear=!dirtyRestore;renderer.render(screen,cam);}
      }else blit(cache,work,size.x,size.y);
      profile.displayMs=clock()-displayStarted;const actorStarted=clock();
      camera.layers.set(2);scene.background=null;renderer.autoClear=false;renderer.render(scene,camera);
      profile.actorMs=clock()-actorStarted;
      const dynamic={triangles:renderer.info.render.triangles,calls:renderer.info.render.calls};
      camera.layers.mask=prevMask;scene.background=background;
      if(!presentDirect){renderer.setRenderTarget(null);renderer.autoClear=true;renderer.render(screen,cam);}
      return {triangles:dynamic.triangles+(refresh?baseStats.triangles:0)+(observerRefresh?observerStats.triangles:0),
        calls:dynamic.calls+(refresh?baseStats.calls:0)+(observerRefresh?observerStats.calls:0)+(fastPresent?((displayRefresh?1:0)+(blitColorOnly?1:0)):1),staticTriangles:baseStats.triangles,dynamicTriangles:dynamic.triangles,observerTriangles:observerStats?.triangles||0,observerRefresh,refresh,presentDirect,fastPresent,blitColorOnly,displayRefresh,profile,dirtyFraction};
    }catch(error){disabled=true;reset();console.warn('scene depth cache fallback',error);return null;}
    finally{if(dirtyRestore){renderer.setScissorTest(false);renderer.getSize(size2);renderer.setScissor(0,0,size2.x,size2.y);}scene.background=background;scene.matrixWorldAutoUpdate=worldAuto;camera.layers.mask=prevMask;renderer.setRenderTarget(null);renderer.autoClear=auto;}
  }
  // Prepare the optional performance camera's static layer while the
  // user is on the wide shot. Does not present a frame, change action time,
  // or touch the visible default framebuffer.
  function primeStatic(scene,camera,cacheKey,now){
    if(disabled)return false;
    const size=renderer.getDrawingBufferSize(new THREE.Vector2());ensure(size.x,size.y);
    if(key===cacheKey)return true;
    const mask=camera.layers.mask,auto=renderer.autoClear,worldAuto=scene.matrixWorldAutoUpdate;
    try{scene.matrixWorldAutoUpdate=false;camera.layers.set(1);renderer.setRenderTarget(base);renderer.autoClear=true;renderer.render(scene,camera);baseStats={triangles:renderer.info.render.triangles,calls:renderer.info.render.calls};key=cacheKey;created=now;observerStamp=-Infinity;lastObserverRect=null;lastRect=null;lastExposure=NaN;return true;}
    catch(error){disabled=true;reset();console.warn('performance camera cache prime fallback',error);return false;}
    finally{camera.layers.mask=mask;scene.matrixWorldAutoUpdate=worldAuto;renderer.setRenderTarget(null);renderer.autoClear=auto;}
  }
  return {render,primeStatic,isReady(k){return !disabled&&key===k;},requireFullPresent(){lastRect=null;lastExposure=NaN;},invalidate(){key=null;lastRect=null;lastObserverRect=null;lastExposure=NaN;},dispose:reset};

}
export function assignCacheLayers(environment,actorRoots){
  environment.traverse(o=>{if(o.isLight){o.layers.enable(1);o.layers.enable(2);o.layers.enable(3);}else if(o.isMesh||o.isPoints||o.isLine||o.isSprite)o.layers.enable(1);});
  for(const root of actorRoots)root.traverse(o=>{if(o.isLight){o.layers.enable(1);o.layers.enable(2);o.layers.enable(3);}else if(o.isMesh||o.isPoints||o.isLine||o.isSprite)o.layers.enable(2);});
}
export function assignObserverCacheLayers(crowd,batching){
  const layer=o=>{if(o.isMesh||o.isPoints||o.isLine||o.isSprite){o.layers.disable(2);o.layers.enable(3);}};
  for(const o of crowd.children){if(o.name==='npc-jade-apprentice'||o.name==='npc-ground-contact-jade-apprentice')continue;o.traverse(layer);}
  for(const o of batching?.group?.children||[])if(o.userData.isObserver)layer(o);
}
