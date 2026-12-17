from pathlib import Path
from playwright.sync_api import sync_playwright,expect
import sys
out=Path('evidence/tre')
tag='tre'
out.mkdir(exist_ok=True)
with sync_playwright() as driver:
    browser=driver.chromium.launch(executable_path=r'C:\Program Files\Google\Chrome\Application\chrome.exe')
    page=browser.new_page(viewport=dict(width=1536,height=960))
    page.set_default_timeout(15000)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto('http://127.0.0.1:5627/?lab')
    page.wait_for_selector('.home-start')
    page.locator('input[accept*="json"]').first.set_input_files('evidence/color002/review.tessora.json')
    def enter():
        page.wait_for_selector('.plan .cut')
        page.get_by_role('tab',name='空间色彩').click()
        page.wait_for_selector('.rooms img')
    page.on('console',lambda msg:errors.append(msg.text) if 'Shader Error' in msg.text else None)
    page.on("console",lambda m:print(m.text[:300],flush=True) if m.type in ("error","warning") else None)
    page.on("pageerror",lambda e:print(e,flush=True))
    page.on("response",lambda r:print(r.status,r.url,flush=True) if r.status>=400 else None)
    enter()

    page.locator('.rooms button').first.click()
    c=page.locator('.space3 canvas')
    for x,y,name in [(.51,.65,'米白亚麻'),(.5,.83,'白橡木')]:
        b=c.bounding_box()
        page.mouse.click(b['x']+x*b['width'],b['y']+y*b['height'])
        page.wait_for_timeout(350)
        print(name,page.locator('.materialGrid').all_text_contents(),flush=True)
        page.screenshot(path=str(out/'pick.png'))
        page.locator('.materialGrid').get_by_role('button',name=name,exact=True).click()
        page.wait_for_timeout(3000)
        print(page.locator('.finishPanel').inner_text()[:300],flush=True)
        page.screenshot(path=str(out/'pick.png'))
        expect(page.locator('.currentFinish strong')).to_have_text(name,timeout=20000)
    page.wait_for_timeout(800)
    c.screenshot(path=str(out/'camera.png'))
    page.get_by_text('开始渲染',exact=True).click()
    page.wait_for_function("document.querySelector('.tre img') || /Error|失败/.test(document.querySelector('.tre output').innerText)",timeout=120000)
    print(page.locator('.tre output').inner_text(),errors)
    page.locator('.tre img').first.wait_for(timeout=2000)
    page.screenshot(path=str(out/'studio.png'))
