import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
const base=path.dirname(fileURLToPath(import.meta.url));
const root=path.resolve(base,'..');
const htmlSource=await fs.readFile(path.join(root,'index.html'),'utf8');
const handlers=htmlSource.slice(htmlSource.indexOf('    const BG_EXCLUDE'),htmlSource.indexOf('  })();',htmlSource.indexOf('    const BG_EXCLUDE')));
const keyboard=htmlSource.split('\n').find(line=>line.includes('const sceneKey='));
const css=await fs.readFile(path.join(root,'src/app.css'),'utf8');
const conceal=css.split('\n').find(line=>line.includes('body.ui-hidden #stageControls'));
const stageSource=await fs.readFile(path.join(root,'src/stage3d.js'),'utf8');
const viewportStart=stageSource.indexOf('  function frameViewport()');
const viewportFunction=stageSource.slice(viewportStart,stageSource.indexOf('  let appliedW',viewportStart));
const resizeFunctions=stageSource.slice(viewportStart,stageSource.indexOf('  let resizeTimer',viewportStart));
const vendorNames=['three.module.min.js','three.core.min.js'];
const vendorFiles=new Map(await Promise.all(vendorNames.map(async name=>['/vendor/'+name,await fs.readFile(path.join(root,'src/vendor',name))])));
vendorFiles.set('/cinematic.js',await fs.readFile(path.join(root,'src/cinematic.js')));
const page=`<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;width:100%;height:100%}canvas{position:fixed;width:100%;height:100%;pointer-events:none}#worldPicker{position:absolute;z-index:1;inset:0;touch-action:none}#stageControls{position:fixed;z-index:2;bottom:0;left:0;touch-action:none}
${conceal}</style></head><body><canvas id="stageCanvas"></canvas><div id="worldPicker"></div><div id="stageControls"><div id="orbitPad" tabindex="0">Rotate</div></div><pre id="result">PENDING</pre><script type="module">
let stage,stageFailed=false,stageEngaged=false,cancelBgDrag;
const picker=document.getElementById('worldPicker'),pad=document.getElementById('orbitPad'),canvas=document.getElementById('stageCanvas'),result=document.getElementById('result');
const getStageCanvas=()=>canvas,startStageSoon=()=>{};
const calls=[];
const record=(name)=>(...args)=>{calls.push([name,...args]);return true;};
stage=Object.fromEntries(['poke','drag','endDrag','resetView','markEngaged','zoom','toggleAtmosphere'].map(n=>[n,record(n)]));
pad.setPointerCapture=()=>{};
${keyboard}
${handlers}
function emit(target,type,extra={}){target.dispatchEvent(new PointerEvent(type,{pointerId:1,pointerType:'touch',isPrimary:true,clientX:100,clientY:100,bubbles:true,cancelable:true,...extra}));}
const check=(cond,msg)=>{if(!cond)throw new Error(msg);};
try{
 emit(picker,'pointerdown');emit(picker,'pointermove',{clientX:160});emit(picker,'pointercancel');
 check(!calls.some(c=>c[0]==='poke'),'cancel fired subject');
 check(JSON.stringify(calls.at(-1))==='["endDrag",0,0]','cancel retained inertia');
 calls.length=0;
 emit(picker,'pointerdown');emit(picker,'pointerup');check(calls.filter(c=>c[0]==='poke').length===1,'touch tap missed');
 calls.length=0;
 emit(pad,'pointerdown');emit(pad,'pointerdown',{pointerId:2,isPrimary:false});emit(pad,'pointermove',{pointerId:2,clientX:200,isPrimary:false});emit(pad,'pointerup',{pointerId:2,isPrimary:false});emit(pad,'pointermove',{clientX:103});emit(pad,'pointermove',{clientX:130});emit(pad,'lostpointercapture');
 check(JSON.stringify(calls)==='[["drag",30,0],["endDrag",0,0]]','secondary touch or jitter broke primary drag');
 calls.length=0;
 pad.dispatchEvent(new KeyboardEvent('keydown',{key:'+',bubbles:true,cancelable:true}));
 pad.dispatchEvent(new KeyboardEvent('keydown',{key:'Home',bubbles:true,cancelable:true}));
 window.dispatchEvent(new KeyboardEvent('keydown',{key:'t',ctrlKey:true}));
 check(JSON.stringify(calls)==='[["zoom",-2.2],["resetView"]]','keyboard zoom/reset or modifier unexpectedly toggled');
 document.body.classList.add('ui-hidden');
 pad.focus();
 check(getComputedStyle(pad).visibility==='hidden'&&document.activeElement!==pad,'hidden controls remain available to keyboard focus');
 const THREE=await import('/vendor/three.module.min.js');
 const camera=new THREE.PerspectiveCamera(50,1,.1,10);
 const current={};
 function checkViewport(innerWidth,innerHeight){
   ${viewportFunction}
   frameViewport();
   check(camera.aspect>0&&camera.projectionMatrix.elements.every(Number.isFinite),'non-finite camera projection');
 }
 checkViewport(window.innerWidth,window.innerHeight);
 checkViewport(0,0);
 checkViewport(390,844);
 let gpu='GPU unavailable';
 const glCanvas=document.createElement('canvas');
 const gl=glCanvas.getContext('webgl2');
 if(gl){
   const renderer=new THREE.WebGLRenderer({canvas:glCanvas,context:gl});
   {
     const {createDprGovernor}=await import('/cinematic.js');
     const current=null,disposed=false,REDUCED=false,composer=null,orbit={tDist:34},SPLAT_MATS=[];
     let innerWidth=850,innerHeight=850,devicePixelRatio=2,dpr=1.5,dprCap=1.5;
     const economy=false,lowMobileHardware=false,isCoarse=()=>false,writeStatus=()=>{},renderFrame=()=>{},disposeFastPass=()=>{};
     let canMsaaBypass=false,activeMsaaBypass=false,forceRender=false;
     const dprGovernor=createDprGovernor({devicePixelRatio,compact:false});
     ${resizeFunctions}
     syncSurfaceSize(dpr,{force:true});
     check(glCanvas.width===1275&&glCanvas.height===1275,'desktop backing framebuffer mismatch');
     innerWidth=390;innerHeight=844;resize();
     check(glCanvas.width===780&&glCanvas.height===1688&&dpr===2,'mobile backing framebuffer mismatch');
     innerWidth=850;innerHeight=850;resize();
     check(glCanvas.width===1275&&glCanvas.height===1275&&dpr===1.5,'restored desktop backing framebuffer mismatch');
   }
   renderer.setPixelRatio(1);renderer.setSize(32,32,false);
   renderer.setClearColor(0x000000);
   const scene=new THREE.Scene();
   const geometry=new THREE.BoxGeometry(1,1,1), material=new THREE.MeshBasicMaterial({color:0xff0000});
   scene.add(new THREE.Mesh(geometry,material));
   camera.position.set(0,0,3);camera.aspect=1;camera.clearViewOffset();camera.updateProjectionMatrix();
   renderer.render(scene,camera);
   const pixel=new Uint8Array(4);gl.readPixels(16,16,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
   check(pixel[0]>150&&pixel[1]<50&&pixel[2]<50,'unexpected local WebGL render pixel '+pixel.join(','));
   geometry.dispose();material.dispose();renderer.dispose();
   gpu='GPU resize and pixel PASS';
 }
 result.textContent='PASS 5 local Chrome DOM input cases; PASS 3 camera viewports; '+gpu;
}catch(e){result.textContent='FAIL '+e.message;}
</script></body></html>`;
const server=createServer((req,res)=>{
 res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'unsafe-inline' 'self'; style-src 'unsafe-inline'; connect-src 'none'; media-src 'none'");
 if(req.url==='/'){res.setHeader('Content-Type','text/html; charset=utf-8');res.end(page);}
 else if(vendorFiles.has(req.url)){res.setHeader('Content-Type','text/javascript; charset=utf-8');res.end(vendorFiles.get(req.url));}
 else{res.statusCode=404;res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const dir=await fs.mkdtemp(path.join(root,'.graphics-acceptance-'));
const chrome=process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
try{
 for(const size of ['390,844','1280,800']){
 const p=spawn(chrome,['--headless','--disable-background-networking','--disable-sync','--disable-extensions','--mute-audio','--no-first-run','--no-default-browser-check','--disable-component-update','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1','--user-data-dir='+dir,'--window-size='+size,'--virtual-time-budget=2000','--dump-dom','http://127.0.0.1:'+server.address().port],{windowsHide:true});
 let out='',err='';
 p.stdout.on('data',v=>out+=v);p.stderr.on('data',v=>err+=v);
 const status=await new Promise((r,j)=>{const timeout=setTimeout(()=>{p.kill();j(new Error('Chrome timeout'));},30000);p.on('error',j);p.on('close',c=>{clearTimeout(timeout);r(c);});});
 const result=out.match(/<pre id="result">(PASS 5 local Chrome DOM input cases; PASS 3 camera viewports; (?:GPU unavailable|GPU resize and pixel PASS))<\/pre>/);
 if(status!==0||!result)throw new Error('Chrome '+size+' failed: '+out.slice(-1500)+' '+err.slice(-1200));
 console.log(size+': '+result[1]);
 }
}finally{
 server.close();
 if(path.dirname(dir)===root && path.basename(dir).startsWith('.graphics-acceptance-'))await fs.rm(dir,{recursive:true,force:true,maxRetries:4,retryDelay:200});
}
