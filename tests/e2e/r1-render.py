from pathlib import Path
import json,sys,time
from playwright.sync_api import sync_playwright
out=Path('evidence/r1')
with sync_playwright() as driver:
    browser=driver.chromium.launch(executable_path=r'C:\Program Files\Google\Chrome\Application\chrome.exe')
    page=browser.new_page(viewport=dict(width=1536,height=960))
    page.set_default_timeout(75000)
    page.on('pageerror',lambda e:print(e,flush=True))
    page.on('console',lambda m:print(m.text[:250],flush=True) if m.type=='error' else None)
    old='--old' in sys.argv
    page.goto('http://localhost:5612/?lab' if old else 'http://localhost:5613/?lab')
    page.wait_for_selector('.home-start')
    page.locator('input[accept*="json"]').first.set_input_files(out/'baseline.tessora.json')
    page.wait_for_selector('.plan .cut')
    t=time.perf_counter()
    page.get_by_role('tab',name='空间色彩').click()
    page.wait_for_selector('.rooms img')
    c=page.locator('.space3 canvas')
    page.locator('.rooms button').first.click()
    c.evaluate("c=>{c.style.width='956px';c.style.height='538px'}")
    page.wait_for_selector('canvas[data-stage="P"],canvas[data-stage="D"]')
    results={}
    for stage in ('A' if old else 'BCDE'):
        if not old:
            t=time.perf_counter()
            if not page.locator('.lab').is_visible():page.get_by_text('渲染实验',exact=True).click()
            page.locator('.lab button').filter(has_text=('A ' if stage=='E' else stage+' ')).first.click()
            page.wait_for_selector('canvas[data-stage="'+('A' if stage=='E' else stage)+'"]')
        page.mouse.move(10,10)
        state=c.evaluate("""async c=>{
          const gl=c.getContext('webgl2'),bytes=new Uint8Array(4)
          gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,bytes)
          return {...c.dataset,width:c.width,height:c.height}
        }""")
        state['loadMs']=round(1000*(time.perf_counter()-t))
        assert json.loads(state['lens'])==json.loads(json.load(open(out/'gpu-A.json'))['lens'])
        c.screenshot(path=out/(stage+'.png'))
        state['times']=c.evaluate("""async c=>{
          const gl=c.getContext('webgl2'),bytes=new Uint8Array(4),b=c.getBoundingClientRect(),samples=[]
          for(let i=0;i<12;i++){
            const start=performance.now(),frame=c.dataset.frames
            c.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,isPrimary:true,clientX:b.left+b.width*.5,clientY:b.top+b.height*(i%2?.65:.27)}))
            do{await new Promise(requestAnimationFrame)}while(frame===c.dataset.frames&&performance.now()-start<1500)
            if(frame===c.dataset.frames)throw Error('no render')
            gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,bytes)
            samples.push(performance.now()-start)
          }
          c.dispatchEvent(new PointerEvent('pointerout',{bubbles:true}))
          return samples
        }""")
        state['fps']=round(12000/sum(state['times']),2)
        results[stage]=state
        print(stage,state['fps'],state['memory'],flush=True)
        (out/('baseline-perf.json' if old else 'perf.json')).write_text(json.dumps(results,indent=2))
    browser.close()
