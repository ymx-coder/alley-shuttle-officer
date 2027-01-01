"""Offline acceptance, python -X utf8 tools/v26/check.py <output> [390 1280].
Use CHROME_PATH for the installed Chromium binary. No third-party calls."""
import sys, os, time, json, mimetypes, subprocess, traceback
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[2]
base='http://localhost:18376'
out=Path(sys.argv[1]).resolve()
data=json.loads(subprocess.check_output(['node','tools/v26/fixture.mjs'],cwd=root))
def run(b,w):
    h=844 if w<800 else 900
    dest=out/str(w);dest.mkdir(parents=True,exist_ok=True)
    events=[];errors=[];apis=[]
    page=b.new_page(viewport={'width':w,'height':h},device_scale_factor=2 if w==390 else 1,
                     has_touch=w<800,is_mobile=w<800,service_workers='block',locale='zh-CN')
    page.set_default_timeout(12500)
    def log(event,**args):
        events.append({'event':event,**args})
        print(w,event,args,flush=True)
        (dest/'events.json').write_text(json.dumps({'events':events,'errors':errors,'apiFixture':apis},ensure_ascii=False,indent=2),'utf8')
    def console(msg):
        if msg.type=='error' or '贴图未就绪' in msg.text or 'WebGL: INVALID' in msg.text:
            errors.append(msg.text[:1000])
            print(msg.type,msg.text[:360],flush=True)
    def route(r):
        url=urlsplit(r.request.url)
        if url.netloc!='localhost:18376':return r.abort()
        path=url.path.lstrip('/') or 'index.html'
        if path.startswith('api/'):
            if path=='api/config':return r.fulfill(json={'hasAmapWeb':False})
            if path=='api/suggest':
                apis.append('suggest')
                return r.fulfill(json={'tips':[{'name':'常州面馆（离线验收样例）','city':'常州市','district':'测试区'}]})
            if path in ('api/probe','api/decide'):
                req=r.request.post_data_json
                apis.append(path+' '+req['world']+' '+req['scene'])
                return r.fulfill(json=data[req['world']+req['scene']])
            return r.fulfill(status=204)
        if path=='favicon.ico':return r.fulfill(status=204)
        f=root/path
        if not (f.resolve().is_relative_to(root) and (path=='index.html' or path.startswith('src/')) and f.is_file()):return r.abort()
        return r.fulfill(path=f,content_type='text/javascript' if path.endswith('.js') else mimetypes.guess_type(path)[0])
    page.route('**/*',route)
    page.on('console',console);page.on('pageerror',lambda e:errors.append(str(e)))
    page.add_init_script("""const AudioElement = window.Audio;
      window.Audio = class extends AudioElement { constructor(...args){super(...args);window.__audio=this;} };
      window.__started=performance.now();""")
    def wait(expr,ms=12000):page.wait_for_function('()=>'+expr,timeout=ms)
    def shot(name):
        page.wait_for_timeout(380)
        page.screenshot(path=dest/(name+'.png'),scale='css')
    def click(selector):
        p=page.locator(selector)
        if w==390:p.tap()
        else:p.click()
        page.wait_for_timeout(140)
    def dataset():return page.evaluate("({...stageCanvas.dataset})")
    def audio():return page.evaluate("({state:bgmBtn.dataset.state,enabled:bgmBtn.getAttribute('aria-pressed'),paused:__audio.paused,tm:__audio.currentTime,volume:__audio.volume,loop:__audio.loop})")
    def ready(world):
        start=time.monotonic()
        wait("stageCanvas.dataset.visualWorld==='"+world+"' && !stageCanvas.dataset.switching && !stageCanvas.dataset.skeleton && +stageCanvas.dataset.frame>=5",60000)
        page.wait_for_timeout(850)
        assert not dataset().get('worldError')
        log('world visible',world=world,waitMs=round(1000*(time.monotonic()-start)),state=dataset().get('textures'))
    def drag(x1,y1,x2,y2,hold=False):
        if w==390:
            sess=page.context.new_cdp_session(page)
            for j in range(11):
                pt={'x':round(x1+(x2-x1)*j/10),'y':round(y1+(y2-y1)*j/10)}
                sess.send('Input.dispatchTouchEvent',{'type':'touchMove' if j else 'touchStart','touchPoints':[pt]})
                page.wait_for_timeout(28)
            if hold:page.wait_for_timeout(185)
            sess.send('Input.dispatchTouchEvent',{'type':'touchEnd','touchPoints':[]});sess.detach()
        else:
            page.mouse.move(x1,y1);page.mouse.down()
            for j in range(1,11):
                page.mouse.move(x1+(x2-x1)*j/10,y1+(y2-y1)*j/10);page.wait_for_timeout(24)
            if hold:page.wait_for_timeout(185)
            page.mouse.up()
        page.wait_for_timeout(400)
    # Status flush is throttled (~500 ms). Time between real counter changes,
    # including long waits, rather than inferring frame time from a stale HUD.
    def timing(world):
        series=page.evaluate('''() => new Promise((resolve,reject)=>{
          const a=[], begin=performance.now();
          const timer=setTimeout(()=>{ob.disconnect();reject(Error("No stage frame updates"))},40000);
          const ob=new MutationObserver(()=>{
            const t=performance.now(),f=+stageCanvas.dataset.frame;
            if(!a.length || f>a.at(-1).f) a.push({t,f});
            if(a.length>=3 && t-a[0].t>=2500) {
              ob.disconnect();clearTimeout(timer);resolve({a,wait:Math.round(a[0].t-begin)});
            }
          });
          ob.observe(stageCanvas,{attributes:true,attributeFilter:['data-frame']});
        })''')
        start,end=series['a'][0],series['a'][-1]
        d=dataset()
        log(world,frames=end['f']-start['f'],ms=round(end['t']-start['t']),fps=round((end['f']-start['f'])*1000/(end['t']-start['t']),1),
            firstUpdateMs=series['wait'],sky=d.get('skyTrails'),tier=d.get('performanceTier'),dpr=d.get('renderDpr'),p95=d.get('p95'),calls=d.get('drawCalls'),triangles=d.get('triangles'),textures=d.get('textures'),starBudget=d.get('starBudget'),aircraft=d.get('aircraftCount'))
    try:
        page.goto(base+'/',wait_until='domcontentloaded')
        wait("window.__audio && document.querySelector('#bgmBtn').dataset.state")
        page.wait_for_timeout(1000)
        log('open',gpu=page.evaluate("""()=>{const gl=document.createElement('canvas').getContext('webgl2');return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)}"""),browser=b.version,audio=audio())
        shot('01-picker')
        assert audio()['paused']==(w==390)
        if audio()['paused']:
            click('#bgmBtn');log('first play gesture',audio=audio())
        wait('!__audio.paused&&__audio.currentTime>0')
        click('#bgmBtn')
        assert audio()['paused'];log('manual pause',audio=audio())
        click('[data-world-choice=spaceship]')
        ready('spaceship')
        assert audio()['paused']
        shot('02-home')
        box=page.locator('#bgmVol');box.scroll_into_view_if_needed();rect=box.bounding_box()
        drag(rect['x']+rect['width']*.55,rect['y']+rect['height']/2,rect['x']+rect['width']*.26,rect['y']+rect['height']/2)
        assert 0<audio()['volume']<.48 and audio()['paused'],audio()
        log('volume',audio=audio())
        click('#bgmBtn');wait('!__audio.paused');log('resumed',audio=audio())
        for i in range(2):
            click('#mapCollapseBtn')
            attr=page.locator('#mapCollapseBtn').get_attribute('aria-expanded')
            assert attr==['false','true'][i],attr
            log('map expanded',value=attr);shot(['03-map-closed','04-map-open'][i])
        for id in ['toggleWalk','toggleDrive','toggleLandmarks','toggleIsochrone']:
            p=page.locator('#'+id)
            p.evaluate("b=>b.scrollIntoView({block:'center',inline:'center',behavior:'instant'})")
            initial=p.get_attribute('aria-pressed')
            assert initial=='true', (id,initial)
            for state in ['false','true']:
                click('#'+id)
                wait("document.getElementById('"+id+"').getAttribute('aria-pressed')==='"+state+"'",3000)
                if state=='true':page.wait_for_timeout(550)
            log(id,off=True,on=True,initial=initial)
        click('#fitAllBtn')
        for scene in ['cloudy','rain','snow','day','night']:
            click('.scene-btn[data-scene='+scene+']')
            wait("document.body.dataset.scene==='"+scene+"'")
            log('weather',scene=scene)
            shot('05-'+scene)
        click('#scenePeekBtn')
        wait("document.body.classList.contains('scene-peek')")
        for name in ['spaceship','landscape','aurora','tower','spaceship']:
            if name!=page.evaluate('document.body.dataset.world'):
                click('#worldSwitch');click('[data-world-choice='+name+']');ready(name)
            if not page.evaluate("document.body.classList.contains('scene-peek')"):click('#scenePeekBtn')
            if name=='landscape' and page.evaluate('document.body.dataset.scene')!='day':
                click('#scenePeekBtn');click('.scene-btn[data-scene=day]');click('#scenePeekBtn')
            page.wait_for_timeout(700)
            if name=='spaceship' and any(e['event']=='spaceship' for e in events):
                log('return',world=name,audio=audio());break
            if name=='spaceship':wait("stageCanvas.dataset.skyTrails==='depth'",55000)
            timing(name)
            shot('06-'+name)
            if name=='landscape':
                for view in ['ferry','portrait','quay','tour']:
                    click('#riverViews [data-view='+view+']')
                    wait("stageCanvas.dataset.riverView==='"+view+"'",12000)
                    shot('view-'+view)
                    log('river camera',view=view)
            if name in ('landscape','spaceship'):
                before=dataset()
                step=54 if w==390 else 70
                drag(w*.49,h*.49,w*.49-step,h*.49-19,True)
                wait('Math.abs(+stageCanvas.dataset.heading-'+before['heading']+')>.5',18000)
                shot('07-'+name+'-oblique')
                after=dataset()
                log('drag release',details=[(d['frame'],d['heading'],d['pitch']) for d in [before,after]])
                assert abs(float(before['heading'])-float(after['heading']))>.5
                drag(w*.42,h*.48,w*.42+step*1.86,h*.48+32,True)
                wait('Math.abs(+stageCanvas.dataset.heading-'+after['heading']+')>.5',18000)
                shot('08-'+name+'-reverse')
                log('drag '+name,angles=[[s['heading'],s['pitch']] for s in [before,after,dataset()]])
        assert audio()['tm']>1 and not audio()['paused']
        click('#scenePeekBtn')
        kw=page.locator('#kw')
        kw.fill('常州面馆')
        page.locator('.suggest-item').first.wait_for(state='visible')
        shot('09-suggest');log('query suggestions')
        click('.suggest-item')
        wait("decisionCard.textContent.trim().length>12 && statusBar.textContent.includes('离线验收样例')")
        assert page.locator('#city').input_value()=='常州'
        log('suggestion and probe',response=page.locator('#statusBar').inner_text())
        kw.fill('常州面馆二店')
        click('#probeBtn')
        wait("!probeBtn.disabled && decisionCard.textContent.trim().length>12")
        page.locator('#decisionCard').scroll_into_view_if_needed()
        page.evaluate("""()=>{let note=document.createElement('div');note.style.cssText='position:fixed;z-index:9999;left:0;top:0;background:#402214;color:#fff;padding:8px';note.textContent='离线验收样例 · 非实时高德结果';document.body.append(note)}""")
        shot('10-fixture')
        for m in (200,450,350):
            click('[data-metres="'+str(m)+'"]')
            wait("document.querySelector('[data-metres=\""+str(m)+"\"]').getAttribute('aria-pressed')==='true'")
            val=page.locator('#walkBudget').inner_text()
            log('budget',limit=m,content=val[:155])
            assert ('超过上限' if m==200 else '圈外') in val
            if m==450:assert '样例东门' in val and '相比样例北门' in val
            if m==350:assert '样例北门' in val
            link=page.locator('#walkBudget a')
            if m==200:assert not link.is_visible() and not link.get_attribute('href')
            else:
                href=link.get_attribute('href')
                assert 'mode=walk' in href and ('from=119.951,' if m==450 else 'from=119.95,') in href
        page.locator('#walkBudget').evaluate("b=>b.scrollIntoView({block:'center',behavior:'instant'})")
        shot('11-budget')
        # Exercise overlay generation without a map key or an external network call.
        overlay=page.evaluate("""async payload=>{
            const {createWalkCard}=await import('/src/walk-card.js');
            const lines=[];
            window.AMap={Polyline:class { constructor(opts){this.opts=opts} }};
            try {
              const el=document.createElement('div');
              const card=createWalkCard(el,()=>{},()=>{});
              card.update(payload);
              const groups={walk:[],gaps:[]};
              card.draw({add:l=>lines.push(l.opts)},groups);
              return [groups.walk.length,groups.gaps.length,lines.at(-1).strokeStyle];
            } finally {delete window.AMap}
        }""",data['spaceshipday'])
        assert overlay==[2,1,'dashed'],overlay
        log('map adapter',layers=overlay)
        assert sum(a.startswith('api/probe') for a in apis)>=2
        log('complete',overflow=page.evaluate('document.documentElement.scrollWidth-innerWidth'),audio=audio())
        assert page.evaluate('document.documentElement.scrollWidth-innerWidth')<=1
        assert not errors,errors
    except Exception as exc:
        log('failed',detail=str(exc)[:540])
        shot('failure')
        traceback.print_exc()
        return False
    finally:page.close()
    return True
with sync_playwright() as pw:
    ok=True
    for w in (list(map(int,sys.argv[2:])) or [390,1280]):
        policy='document-user-activation-required' if w==390 else 'no-user-gesture-required'
        b=pw.chromium.launch(executable_path=os.getenv('CHROME_PATH'),args=['--use-angle=d3d11','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows','--enable-unsafe-swiftshader','--ignore-gpu-blocklist','--autoplay-policy='+policy])
        ok=run(b,w) and ok;b.close()
    if not ok:sys.exit(1)
