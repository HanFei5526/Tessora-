from pathlib import Path
import json,time
from playwright.sync_api import sync_playwright

out=Path('evidence')
out.mkdir(exist_ok=True)
with sync_playwright() as driver:
    browser=driver.chromium.launch(executable_path=r'C:\Program Files\Google\Chrome\Application\chrome.exe',headless=True)
    page=browser.new_page(viewport=dict(width=1536,height=960))
    page.set_default_timeout(8000)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto('http://127.0.0.1:5604/')
    page.wait_for_selector('.home-start')
    def click(n):
        page.get_by_role('button',name=n,exact=True).last.click()
    def snap(n):
        page.wait_for_timeout(500)
        page.screenshot(path=out/(n+'.png'))
    def read():
        return page.evaluate("""()=>new Promise(resolve=>{
          const db=indexedDB.open('tessora-projects')
          db.onsuccess=()=>{const r=db.result.transaction('library').objectStore('library').getAll()
          r.onsuccess=()=>resolve(JSON.parse(JSON.stringify(r.result.at(-1).file)))}
        })""")
    start=time.perf_counter()
    page.locator('input[accept*="json"]').first.set_input_files('tests/fixtures/COLOR-001.tessora.json')
    page.wait_for_selector('.paper-lines .cut')
    print('import',time.perf_counter()-start)
    snap('plan')
    click('项目操作')
    with page.expect_download() as download:
        page.get_by_role('menuitem',name='平面图 SVG · 1∶50').click()
    download.value.save_as(out/'plan.svg')
    svg=(out/'plan.svg').read_text(encoding='utf8')
    assert 'selected' not in svg and 'snap-overlay' not in svg and '客厅' in svg
    page.mouse.move(625,552)
    page.mouse.wheel(0,-180)
    snap('zoom')
    page.mouse.wheel(0,180)
    t=time.perf_counter()
    click('测量')
    page.mouse.click(600,420)
    page.mouse.click(750,420)
    print('measure two clicks ms',1000*(time.perf_counter()-t))
    page.get_by_role('button',name='结束测量').click()
    page.get_by_role('tab',name='铺贴设计').click()
    click('开始铺设')
    page.wait_for_function("document.querySelector('.material-totals dd') && !document.querySelector('.material-totals dd').textContent.includes('—')",timeout=35000)
    page.wait_for_timeout(800)
    before=read()['draft']['appliedPlans']
    assert len(next(iter(before.values()))['zone']['roomIds'])==4
    snap('tiles')
    click('三维白模')
    c=page.locator('.space3 canvas')
    c.wait_for()
    page.wait_for_timeout(1200)
    print(c.evaluate("c=>[navigator.userAgent,{...c.dataset},performance.memory.usedJSHeapSize]"))
    snap('axon')
    click('顶视')
    snap('top')
    click('砖缝')
    snap('plain')
    click('砖缝')
    assert (out/'plain.png').read_bytes()!=(out/'top.png').read_bytes()
    print('gpu',c.evaluate("c=>{let g=c.getContext('webgl2');return g.getParameter(g.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)}"))
    click('轴测')
    page.wait_for_timeout(300)
    b=c.bounding_box()
    page.mouse.move(b['x']+25,b['y']+80)
    page.mouse.down()
    frame=int(c.get_attribute('data-frames'))
    t=time.perf_counter()
    page.mouse.move(b['x']+220,b['y']+80,steps=20)
    page.mouse.up()
    elapsed=time.perf_counter()-t
    print('WebGL renders per second',(int(c.get_attribute('data-frames'))-frame)/elapsed)
    print('duration',elapsed)
    click('顶视')
    page.get_by_label('定位房间').select_option(label='客厅')
    click('候选 2')
    page.get_by_label('构图').select_option(label='正方形')
    snap('joinery')
    click('顶视')
    click('放大平面')
    snap('linked')
    click('收起平面')
    for room,key in [('客厅','living'),('餐厅','dining'),('卧室','bedroom'),('走廊','diagonal')]:
        page.get_by_label('定位房间').select_option(label=room)
        click('候选 1')
        snap(key)
        if key=='living':
            c.hover()
            page.mouse.wheel(0,-150)
            snap('furniture')
            click('候选 1')
        page.get_by_placeholder('视角名称').fill(room)
        click('保存视角')
    page.wait_for_timeout(1000)
    file=read()
    assert before==file['draft']['appliedPlans']
    assert len(file['draft']['scene']['views'])==4
    (out/'home.tessora.json').write_text(json.dumps(file,ensure_ascii=False),encoding='utf8')
    click('顶视')
    click('茶几')
    frame=int(c.get_attribute('data-frames'))
    t=time.perf_counter()
    page.locator('.map svg').click(position={'x':78,'y':123})
    page.wait_for_function('n=>Number(document.querySelector(".space3 canvas").dataset.frames)>n',arg=frame)
    print('map placement to render ms',1000*(time.perf_counter()-t))
    page.wait_for_timeout(800)
    assert len(read()['draft']['scene']['items'])==15
    page.locator('.space3').get_by_role('button',name='撤销',exact=True).click()
    page.wait_for_timeout(700)
    assert len(read()['draft']['scene']['items'])==14
    handle=c.element_handle()
    page.locator('.space3 aside button').first.click()
    page.wait_for_timeout(250)
    print('released',handle.evaluate("c=>[c.dataset.released,c.getContext('webgl2').isContextLost()]"))
    t=time.perf_counter()
    page.reload()
    page.locator('.home-start,.left-stack').first.wait_for()
    if page.locator('.home-start').is_visible():
        page.locator('input[accept*="json"]').first.set_input_files(out/'home.tessora.json')
    click('三维白模')
    page.wait_for_selector('.space3 img')
    assert page.locator('.space3 img').count()==4
    print('reload through thumbnails ms',1000*(time.perf_counter()-t))
    click('顶视')
    page.wait_for_timeout(1000)
    click('另存布局')
    page.get_by_label('切换布局').select_option(label='原方案')
    assert page.locator('.space3 img').count()==4
    page.locator('.space3 aside button').first.click()
    page.get_by_role('tab',name='空间建模').click()
    click('放门洞')
    old=page.locator('.plan .threshold').count()
    for x in [1500,3400]:
        q=page.locator('.plan').evaluate('(svg,x)=>{const p=new DOMPoint(x,0).matrixTransform(svg.getScreenCTM());return [p.x,p.y]}',x)
        page.mouse.click(*q)
    assert page.locator('.plan .threshold').count()==old+2
    page.keyboard.press('Escape')
    page.get_by_role('tab',name='铺贴设计').click()
    page.locator('.room-chip').first.click()
    click('全选房间')
    assert page.locator('.room-chip.is-checked').count()==4
    click('45°')
    assert float(page.locator('input[name=direction]').input_value())==45
    click('关闭面板')
    page.mouse.click(402,530)
    page.locator('.inspector').wait_for()
    assert not errors,errors
    print('PASS')
