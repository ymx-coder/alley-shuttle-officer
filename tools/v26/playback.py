"""Live local server test with Service Worker enabled, no third party requests."""
from pathlib import Path
import os, subprocess, json, sys
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

root=Path(__file__).resolve().parents[2]
server=subprocess.Popen(['node','--input-type=module','-e',
    "import {createAppServer} from './server/index.mjs';const s=createAppServer();s.listen(0,'127.0.0.1',()=>console.log(s.address().port))"],
    cwd=root,stdout=subprocess.PIPE,text=True)
try:
    origin='http://127.0.0.1:'+server.stdout.readline().strip()
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.getenv('CHROME_PATH'),args=['--use-angle=d3d11','--autoplay-policy=document-user-activation-required'])
        context=browser.new_context(viewport={'width':390,'height':844},has_touch=True,is_mobile=True,device_scale_factor=2)
        context.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') and not '/api/' in r.request.url else r.fulfill(status=204))
        events=[]
        context.on('response',lambda r:events.append([urlsplit(r.url).path,r.status]) if '.mp3' in r.url else None)
        page=context.new_page()
        page.add_init_script("""const NativeAudio=window.Audio;
            window.Audio=class extends NativeAudio{constructor(...args){super(...args);window.music=this;}}""")
        page.goto(origin+'/',wait_until='domcontentloaded')
        page.wait_for_function('()=>window.music&&music.readyState>=2&&music.paused')
        page.locator('[data-world-choice=spaceship]').tap()
        page.wait_for_function("()=>!music.paused&&music.currentTime>.7&&stageCanvas.dataset.visualWorld==='spaceship'",timeout=60000)
        page.evaluate('()=>navigator.serviceWorker.ready.then(()=>true)')
        page.wait_for_function('()=>!!navigator.serviceWorker.controller',timeout=25000)
        info=page.evaluate("""async()=>({active:!!navigator.serviceWorker.controller,
          version:(await (await fetch('/sw.js')).text()).split("'")[1],
          loop:music.loop,seconds:music.currentTime,duration:music.duration,volume:music.volume,
          assets:await Promise.all(['field-kit.js','local-ao.js','sun-depth.png','galaxy.webp','face.webp'].map(async n=>[n,(await fetch('/src/assets/v26/'+n)).status]))})""")
        info['audioRequests']=events
        info['river']=page.evaluate("""async()=>Promise.all(['riverbank-normal.webp','riverbank-ard.webp','capillary-normal.webp','capillary-ard.webp'].map(async n=>[n,(await fetch('/src/assets/landscape/'+n)).status]))""")
        assert all(status==200 for name,status in info['river'])
        print(json.dumps(info))
        assert info['version']=='alley-v39' and info['loop'] and abs(info['duration']-182.727)<.1
        assert all(status==200 for name,status in info['assets'])
        assert any(status==206 for name,status in events)
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=15)

