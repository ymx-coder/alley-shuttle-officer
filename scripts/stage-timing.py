"""Run from project root with Python Playwright and CHROME_PATH if needed.
Serves only local public assets. No network, map credentials or form submissions.
"""
import asyncio, json, mimetypes, os, sys
from pathlib import Path
from urllib.parse import urlsplit
from playwright.async_api import async_playwright, TimeoutError as BrowserTimeout

ROOT = Path(sys.argv[1] if len(sys.argv) > 1 else '.').resolve()
ORIGIN = 'http://localhost:8765'
WIDTH = int(os.getenv('WIDTH', '390'))
DELAY = int(os.getenv('CDN_DELAY', '0'))
CHROME = os.getenv('CHROME_PATH') or next(map(str, Path.home().glob(
    '.cache/ms-playwright/chromium_headless_shell-*/chrome*/chrome-headless-shell')), None)

async def local(route):
    url = urlsplit(route.request.url)
    if url.netloc != 'localhost:8765':
        await asyncio.sleep(DELAY / 1000)
        return await route.abort()
    if url.path == '/api/config':
        return await route.fulfill(json={})
    name = url.path.lstrip('/') or 'index.html'
    file = (ROOT / name).resolve()
    if (file.is_relative_to(ROOT) and (name == 'index.html' or
        (name.startswith('src/') and file.suffix in ('.js', '.css', '.webp', '.png')
         and 'config' not in name and '..' not in name)) and file.is_file()):
        return await route.fulfill(path=file, content_type=mimetypes.guess_type(name)[0])
    await route.abort()

observe = """() => {
  const el = document.getElementById('stageCanvas'), d = el?.dataset;
  return d?.frame && !d.skeleton && d.visualWorld===document.body.dataset.world &&
    getComputedStyle(el).opacity > .05
}"""
async def run(browser, name):
    page = await browser.new_page(viewport=dict(width=WIDTH, height=844 if WIDTH<820 else 900),
                                  service_workers='block', has_touch=WIDTH<820)
    await page.route('**/*', local)
    page.on('pageerror', lambda e: print('page error', e))
    page.on('console', lambda msg: print(msg.type, msg.text[:500]) if msg.type in ('error','warning') and 'ERR_FAILED' not in msg.text else None)
    await page.add_init_script("""window.busy=[];
      new PerformanceObserver(l=>busy.push(...l.getEntries().map(e=>Math.round(e.duration))))
        .observe({type:'longtask', buffered:true});""")
    query = '' if name=='default' else 'world='+name
    await page.goto(ORIGIN+'/?'+query+os.getenv('EXTRA',''),wait_until='domcontentloaded')
    async def log(label, start=0):
        try:
            await page.wait_for_function(observe, timeout=12000)
        except BrowserTimeout:
            print('timeout',label)
        print(label, await page.evaluate("""start=>{
          const d = document.getElementById('stageCanvas')?.dataset;
          return {observedMs:Math.round(performance.now()-start), thread:d?.thread,
            tier:d?.performanceTier, world:d?.visualWorld, calls:d?.drawCalls, triangles:d?.triangles,
            overflow:document.documentElement.scrollWidth-innerWidth, longTasks:busy.splice(0),
            marks:performance.getEntries().filter(e=>e.startTime>=start &&
              (e.entryType==='paint'|| e.name.startsWith('alley:'))).map(e=>[e.name, Math.round(e.startTime-start)])}
        }""",start),flush=True)
        if os.getenv('SHOTS'):
            await page.wait_for_timeout(1800)
            await page.screenshot(path=f'/tmp/{label}-{WIDTH}.png')
            if label!='default':
                await page.evaluate("document.body.classList.add('scene-peek')")
                await page.wait_for_timeout(700)
                await page.screenshot(path=f'/tmp/{label}-peek-{WIDTH}.png')
                await page.evaluate("document.body.classList.remove('scene-peek')")
    await log(name)
    if name=='default':
        for key in ['aurora','landscape','tower','spaceship']:
            start=await page.evaluate("""key=>{
              if(worldPicker.hidden) worldSwitch.click();
              const now=performance.now();
              document.querySelector('[data-world-choice='+key+']').dispatchEvent(
                new PointerEvent('pointerdown',{bubbles:true,pointerType:'touch'}));
              return now;
            }""",key)
            await log('to-'+key,start)
    await page.close()

async def main():
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(executable_path=CHROME,args=[
            '--no-sandbox','--enable-unsafe-swiftshader','--use-angle=swiftshader'])
        for name in os.getenv('WORLDS','aurora default').split():
            await run(browser,name)
        await browser.close()

asyncio.run(main())
