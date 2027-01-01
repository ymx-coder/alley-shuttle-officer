"""Pictures from a diagnostic camera via a local Playwright route. No inspection API in production."""
from pathlib import Path
import sys,os,mimetypes,json
from playwright.sync_api import sync_playwright
from urllib.parse import urlsplit
root=Path(__file__).resolve().parents[2]
target=Path(sys.argv[1]);target.mkdir(parents=True,exist_ok=True)
origin='http://localhost:18376'
camera="""
const inspection = new BroadcastChannel('craft-inspect');
let pose;
inspection.onmessage = e => pose=e.data;
"""
view="""
if(pose) {
  const [label, from, to, fov, time=0]=pose;
  if (currentName==='landscape') {
    const mat=current.group.getObjectByName('乌篷渔舟').material;
    if (globalThis.inspectLabel!==label) {
      globalThis.inspectLabel=label;
      console.warn('inspect',label,...Object.values(mat.uniforms).filter(s=>s.value?.image).map(s=>s.value.image.width));
    }
    const boat=current.group.getObjectByName('乌篷渔舟');
    current.tick(time,0,{}, {env:0,kind:null});
    boat.updateMatrixWorld();
    if(label.startsWith('boat-')) {
      camera.position.fromArray(from).applyMatrix4(boat.matrixWorld);
      camera.lookAt(new THREE.Vector3(...to).applyMatrix4(boat.matrixWorld));
    } else {
      camera.position.fromArray(from);camera.lookAt(...to);
    }
  } else {
    camera.position.fromArray(from);camera.lookAt(...to);
    const sky=current.group.getObjectByName('spaceship-deep-space-dome');
    if(sky && globalThis.lastDiagnostic!==label){
      globalThis.lastDiagnostic=label;
      console.warn('inspect',label,sky.visible,sky.material.uniforms.field.value.image.width,
        sky.material.uniforms.field.value.image.height,sky.material.uniforms.uNight.value,sky.position.toArray().join(','));
    }
  }
  camera.fov=fov;camera.near=.025;camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  t=time;
}
"""
def route(r):
    path=urlsplit(r.request.url).path.lstrip('/') or 'index.html'
    if path=='api/config':return r.fulfill(json={})
    if path.startswith('api/'):return r.fulfill(status=204)
    file=root/path
    if not file.resolve().is_relative_to(root) or not (path=='index.html' or path.startswith('src/')) or not file.is_file():return r.abort()
    if path=='src/stage3d.js':
        code=file.read_text('utf8').replace('  function renderFrame(t, dt) {',camera+'\n  function renderFrame(t, dt) {')
        code=code.replace('    SPLAT_MATS.forEach((m) => { m.uniforms.uTime',view+'    SPLAT_MATS.forEach((m) => { m.uniforms.uTime')
        return r.fulfill(body=code,content_type='text/javascript')
    return r.fulfill(path=file,content_type='text/javascript' if path.endswith('.js') else mimetypes.guess_type(path)[0])
shots={
 'landscape':[
   ('boat-portrait',[.095,1.48,.99],[.52,1.38,.105],32,.35),
   ('boat-stance',[1.13,1.29,2.76],[.82,1,.16],35,2.5),
   ('boat-shaft',[2.44,1.06,2.18],[1.62,.13,.62],36,4.8),
   ('boat-hold',[-2.09,1.27,2.9],[-.57,.72,0],35,0),
   ('village',[2.36,2.82,9.53],[5.74,1.92,4.6],36,3.3),
   ('bridge',[-.95,1.64,.4],[.88,1.82,-5.42],43,2.2),
   ('mineral',[.1,4.6,-.8],[-12,7.9,-15],33,3.4),
   ('pine',[-3.25,3.26,3.84],[-7.8,2.67,-.5],48,1.2)],
 'spaceship':[
   ('galaxy',[0,15.15,19.44],[3,10,-35],23),
   ('radio',[6.39,.09,-2.75],[10.31,-1.967,-6.19],37),
   ('charts',[-.24,-.81,1.18],[-2.45,-2.55,-2.0],39),
   ('scope',[6.36,-.1,1.27],[3.92,-1.93,-2.43],45),
   ('desk',[-6.07,.3,-3.8],[-9.46,-2,-7.41],38),
   ('cart',[1.37,-1.35,-1.15],[.33,-2.55,-3.35],43),
   ('tree',[2.05,.86,.56],[4.35,.85,-8.16],53),
   ('baubles',[5.12,.37,-4.26],[4.4,.58,-8.16],29),
   ('presents',[3.51,-1.58,-3.35],[4.09,-2.72,-7.04],33),
   ('hull',[-14,11,-32],[-45,10,-69],14),
   ('windows',[-38.7,10,-55],[-45,10,-69],10),
   ('frame',[8.75,5.25,-11.34],[12.2,5,-17],29),
   ('earth',[0,11,-8],[-19,12.6,-82],26),
   ('dock',[8.2,.32,-13.1],[.2,-2.5,-22.34],39),
   ('stern',[-9.45,-.44,-31.25],[.17,-2.76,-27.91],48),
   ('landing',[-6,-.74,-14.61],[.2,-2.59,-22.88],48),
   ('ridges',[9,6,-19],[24,-7,-49],25)]}
errors=[]
def console(m):
    if m.type=='error' or '未就绪' in m.text: errors.append(m.text[:300])
    if m.type=='error' or 'inspect' in m.text or '未就绪' in m.text:print(m.text[:1050],flush=True)
with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=os.getenv('CHROME_PATH'),args=['--use-angle=d3d11','--ignore-gpu-blocklist','--enable-unsafe-swiftshader'])
    for name in sys.argv[2:] or shots:
        page=b.new_page(viewport={'width':1280,'height':880},service_workers='block')
        page.route('**/*',route);page.on('console',console);page.on('response',lambda res:print('v26',res.url.split('/')[-1],res.status) if '/v26/' in res.url else None);page.on('pageerror',lambda e:errors.append(str(e)[:300]))
        page.goto(origin+'/?world='+name+'&scene=day',wait_until='domcontentloaded')
        page.wait_for_function('()=>+stageCanvas.dataset.frame>6 && !stageCanvas.dataset.skeleton',timeout=55000)
        page.locator('#scenePeekBtn').click()
        page.evaluate("window.qacam=new BroadcastChannel('craft-inspect');void 0")
        page.add_style_tag(content='body>*:not(#stageCanvas):not(:has(#stageCanvas)){visibility:hidden!important}#riverViews,#weatherCanvas,#weatherBackCanvas,#scenePeekBtn,#bgmCtl,#worldSwitch{display:none!important}')
        page.wait_for_timeout(2900);print("before",page.evaluate("JSON.stringify(stageCanvas.dataset)"))
        for item in shots[name]:
            if os.environ.get('ONLY') and item[0] not in os.environ['ONLY'].split(','):continue
            if item[0]=='dock':page.wait_for_timeout(2200)
            page.evaluate('arg=>qacam.postMessage(arg)',item)
            try: page.wait_for_function("f=>Math.abs(Number(stageCanvas.dataset.stageFov)-f)<.2",arg=item[3],timeout=16000)
            except Exception as err: print("pose mismatch",page.evaluate("JSON.stringify(stageCanvas.dataset)"));raise
            page.wait_for_timeout(310)
            page.screenshot(path=target/(item[0]+'.png'))
            print('saved',item[0],flush=True)
        print('after',page.evaluate('JSON.stringify(stageCanvas.dataset)'));page.close()
    b.close()
    assert not errors,errors[:4]
