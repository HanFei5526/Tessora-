from pathlib import Path
import json,sys,time
from playwright.sync_api import sync_playwright
out=Path('evidence/r1')
old='--old' in sys.argv
tag='before' if old else 'after'
with sync_playwright() as driver:
    browser=driver.chromium.launch(executable_path=r'C:\Program Files\Google\Chrome\Application\chrome.exe')
    page=browser.new_page(viewport=dict(width=1536,height=960),record_video_dir=str(out),record_video_size=dict(width=1536,height=960))
    page.set_default_timeout(45000)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto('http://localhost:5612/?lab' if old else 'http://localhost:5613/?lab')
    page.wait_for_selector('.home-start')
    page.locator('input[accept*="json"]').first.set_input_files('evidence/color002/review.tessora.json')
    page.wait_for_selector('.plan .cut')
    page.evaluate("""()=>{window.events=[];document.addEventListener('click',e=>events.push(e.target.closest('button')?.innerText||e.target.tagName),true);document.addEventListener('keydown',e=>{if(e.ctrlKey&&e.key==='z')events.push('Undo')})}""")
    start=time.perf_counter()
    page.get_by_role('tab',name='空间色彩').click()
    page.wait_for_selector('.rooms img')
    if old: page.locator('.rooms button').first.click()
    page.wait_for_timeout(500)
    c=page.locator('.space3 canvas')
    def click(x,y):
        b=c.bounding_box()
        page.mouse.click(b['x']+x*b['width'],b['y']+y*b['height'])
        page.wait_for_timeout(220)
        print(page.locator('.finishPanel h3').all_text_contents(),flush=True)
    def btn(name):
        page.locator('.lensbar' if name=='保存方案' else '.materials').get_by_role('button',name=name).first.click()
        page.wait_for_timeout(240)
    def pick(name):
        page.locator('.materialGrid').get_by_role('button',name=name,exact=True).click()
    page.screenshot(path=out/(tag+'-entry.png'))
    click(.5,.27)
    if old:btn('材质库')
    pick('平纹木板')
    btn('确认应用')
    click(.51,.65)
    pick('密织布面')
    btn('色卡' if old else '颜色')
    btn('#727b67')
    btn('确认应用')
    btn('#94b6b3')
    btn('确认应用')
    page.keyboard.press('Control+z')
    page.wait_for_timeout(550)
    btn('另存方案' if old else '保存方案')
    page.get_by_role('button',name='方案 2',exact=True).first.wait_for()
    report=dict(seconds=round(time.perf_counter()-start,2),events=page.evaluate('events'),errors=errors)
    page.wait_for_timeout(1400)
    file=page.evaluate("""()=>new Promise(resolve=>{const db=indexedDB.open('tessora-projects')
    db.onsuccess=()=>{const r=db.result.transaction('library').objectStore('library').getAll()
    r.onsuccess=()=>resolve(r.result[0].file)}})""")
    finishes=file['draft']['scene']['finishes']
    assert finishes['plans'][0]==finishes['plans'][1]
    assert {v['asset']:v['baseColor'] for v in finishes['plans'][1].values()}=={'Wood051':'#ffffff','Fabric037':'#727b67'}
    assert not errors
    (out/(tag+'-task.json')).write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf8')
    page.screenshot(path=out/(tag+'-task.png'))
    page.close()
    page.video.save_as(out/(tag+'.webm'))
    page.video.delete()
    browser.close()
