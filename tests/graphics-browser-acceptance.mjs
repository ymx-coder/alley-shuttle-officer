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
 result.textContent='PASS 5 local Chrome DOM input cases';
}catch(e){result.textContent='FAIL '+e.message;}
</script></body></html>`;
const server=createServer((req,res)=>{
 res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'none'; media-src 'none'");
 if(req.url==='/')res.end(page);else{res.statusCode=404;res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const dir=await fs.mkdtemp(path.join(root,'.graphics-acceptance-'));
const chrome=process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
try{
 for(const size of ['390,844','1280,800']){
 const p=spawn(chrome,['--headless','--disable-background-networking','--disable-sync','--disable-extensions','--mute-audio','--no-first-run','--no-default-browser-check','--disable-component-update','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1','--user-data-dir='+dir,'--window-size='+size,'--dump-dom','http://127.0.0.1:'+server.address().port],{windowsHide:true});
 let out='',err='';
 p.stdout.on('data',v=>out+=v);p.stderr.on('data',v=>err+=v);
 const status=await new Promise((r,j)=>{const timeout=setTimeout(()=>{p.kill();j(new Error('Chrome timeout'));},30000);p.on('error',j);p.on('close',c=>{clearTimeout(timeout);r(c);});});
 if(status!==0||!out.includes('<pre id="result">PASS 5 local Chrome DOM input cases</pre>'))throw new Error('Chrome '+size+' failed: '+out.slice(-1500)+' '+err.slice(-1200));
 console.log(size+': PASS 5 local Chrome DOM input cases');
 }
}finally{
 server.close();
 if(path.dirname(dir)===root && path.basename(dir).startsWith('.graphics-acceptance-'))await fs.rm(dir,{recursive:true,force:true,maxRetries:4,retryDelay:200});
}
