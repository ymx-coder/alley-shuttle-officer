// CPU geometry and procedural pixels only. No WebGL, rasterization, network or decode.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker, parentPort } from 'node:worker_threads';
const root = process.argv[2] || '.';
const world = process.argv[3];
if (!world) {
  for (const name of ['aurora','spaceship','landscape','tower']) {
    const samples = [];
    for(let i=0;i<3;i++) samples.push(await new Promise((ok,fail)=>{
      new Worker(new URL(import.meta.url),{argv:[root,name]}).once("message",ok).once("error",fail);
    }));
    samples.sort((a,b) => a.total - b.total);
    console.log(name, samples[1], 'totals', samples.map(s=>s.total));
  }
} else {
  const pixels = (width,height) => ({width,height,data:new Uint8ClampedArray(width * height * 4)});
  const gradient = () => ({addColorStop(){}});
  const ctx = new Proxy({createImageData:pixels,getImageData:(_x,_y,w,h)=>pixels(w,h),
    measureText:s=>({width:s.length*10}),createLinearGradient:gradient,createRadialGradient:gradient},
    {get:(o,k)=>o[k]??(()=>{})});
  globalThis.OffscreenCanvas = class {
    constructor(w,h){this.width=w;this.height=h;}
    getContext(){return ctx;}
  };
  globalThis.innerWidth = Number(process.env.WIDTH || 390);
  globalThis.innerHeight = innerWidth < 820 ? 844 : 900;
  globalThis.devicePixelRatio = 1;
  const load = name => import(pathToFileURL(resolve(root,'src',name+'.js')));
  const {buildAurora,buildSpaceship,deToy} = await load('stage3d');
  const {buildArchway} = await load('archway');
  const build = {aurora:buildAurora,spaceship:buildSpaceship,
    landscape:(await load('landscape')).buildLandscape,tower:(await load('tower')).buildTower}[world];
  const economy = innerWidth < 820;
  const start = performance.now();
  const model = build({economy,mobileLow:economy,particleScale:economy?.62:1});
  if (world==='aurora'||world==='spaceship') deToy(model.group);
  const mid = performance.now();
  if (world==='aurora'||world==='spaceship') buildArchway(8);
  const end = performance.now();
  parentPort.postMessage({model:Math.round(mid-start),arch:Math.round(end-mid),total:Math.round(end-start)});
}
