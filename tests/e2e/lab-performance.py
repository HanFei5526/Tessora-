from pathlib import Path
import json
from playwright.sync_api import sync_playwright
out=Path('evidence/lab')
out.mkdir(exist_ok=True)
with sync_playwright() as driver:
    browser=driver.chromium.launch(executable_path=r'C:\Program Files\Google\Chrome\Application\chrome.exe',headless=True)
    page=browser.new_page(viewport=dict(width=1536,height=960),device_scale_factor=1.25)
    page.set_default_timeout(60000)
    page.on('pageerror',lambda e:print(e,flush=True))
    page.on('console',lambda m: print(m.text[:350],flush=True) if m.type=='error' else None)
    page.on('response',lambda r: print(r.url,flush=True) if r.status>=400 else None)
    page.goto('http://localhost:5613/?lab')
    page.wait_for_selector('.home-start')
    page.locator('input[accept*="json"]').first.set_input_files('evidence/color002/review.tessora.json')
    page.wait_for_selector('.plan .cut')
    page.get_by_role('tab',name='空间色彩').click()
    page.wait_for_selector('.rooms img')
    page.locator('.rooms button').first.click()
    page.get_by_text('渲染实验',exact=True).click()
    page.wait_for_timeout(900)
    results={}
    for label in ['A 白模','B 基础材质','C 环境与窗光','D 输出与抗锯齿','0.75×','1×','2×']:
        b=page.locator('.lab').get_by_role('button',name=label,exact=True)
        b.click()
        page.wait_for_selector('.lab button:first-of-type:enabled')
        values=b.evaluate("""async b=>{
          const c=document.querySelector('.space3 canvas'),gl=c.getContext('webgl2')
          const sync=()=>gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(4))
          const samples=[]
          sync()
          for(let i=0;i<6;i++){
            const prev=c.dataset.frames,t=performance.now()
            b.click()
            do{await new Promise(requestAnimationFrame)}while(c.dataset.frames===prev)
            sync()
            samples.push({ms:performance.now()-t,resources:JSON.parse(c.dataset.memory)})
          }
          return {samples,w:c.width,h:c.height,stage:c.dataset.stage}
        }""")
        print(label,values['samples'][-1],flush=True)
        results[label]=values
        (out/'perf.json').write_text(json.dumps(results,indent=2))
    browser.close()
