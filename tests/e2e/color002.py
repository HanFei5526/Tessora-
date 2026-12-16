from pathlib import Path
import json
from playwright.sync_api import sync_playwright
out=Path('evidence/color002')
out.mkdir(exist_ok=True)
home=Path('evidence/home.tessora.json')
original=json.loads(home.read_text(encoding='utf8'))
with sync_playwright() as driver:
    browser=driver.chromium.launch(executable_path=r'C:\Program Files\Google\Chrome\Application\chrome.exe',headless=True)
    errors=[]
    def open_home(port):
        global page
        page=browser.new_page(viewport=dict(width=1536,height=960))
        page.set_default_timeout(10000)
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.goto('http://127.0.0.1:%s/'%port)
        page.wait_for_selector('.home-start')
        page.locator('input[accept*="json"]').first.set_input_files(home)
        page.wait_for_selector('.plan .cut')
        page.wait_for_timeout(1100)
    def btn(n):
        page.get_by_role('button',name=n,exact=True).last.click()
    def snap(n):
        page.wait_for_timeout(400)
        page.screenshot(path=out/(n+'.png'))
    def read():
        page.wait_for_timeout(750)
        return page.evaluate("""()=>new Promise(resolve=>{
          const db=indexedDB.open('tessora-projects')
          db.onsuccess=()=>{const r=db.result.transaction('library').objectStore('library').getAll()
          r.onsuccess=()=>resolve(JSON.parse(JSON.stringify(r.result[0].file.draft)))}
        })""")
    def compare(n):
        c=page.locator('.space3 canvas')
        c.evaluate("""c=>{c.style.width='880px';c.style.height='495px'}""")
        page.wait_for_timeout(600)
        c.screenshot(path=out/(n+'.png'))
        c.evaluate("c=>{c.style.width='';c.style.height=''}")
    open_home(5604)
    btn('三维白模')
    page.wait_for_timeout(1600)
    page.locator('.space3 button:has(img)').first.click()
    compare('before')
    page.close()
    open_home(5605)
    page.get_by_role('tab',name='空间色彩').click()
    page.wait_for_selector('.rooms img')
    for i,n in enumerate(['living','dining','bedroom','narrow']):
        page.locator('.rooms button').nth(i).click()
        snap(n)
        if i==0:
            page.locator('.space3 summary').click()
            slider=page.locator('.depth input').first
            slider.fill('75')
            snap('depth75')
            page.locator('.space3 summary').click()
            btn('推荐视角')
    page.locator('.shot').first.click()
    compare('after')
    btn('整户轴测')
    snap('axon')
    btn('← 返回二维建模')
    btn('家具布局')
    table=page.locator('.plan .furnish').nth(1)
    b=table.bounding_box();page.mouse.click(b['x']+b['width']/2,b['y']+b['height']/2)
    snap('layout')
    page.get_by_label('宽度',exact=True).fill('1250')
    page.get_by_label('宽度',exact=True).press('Enter')
    btn('旋转 90°')
    snap('size')
    btn('复制')
    btn('删除')
    btn('撤销')
    btn('重做')
    btn('另存布局')
    assert len(read()['scene']['items'])==14
    page.get_by_label('切换布局').select_option(label='原方案')
    page.get_by_role('tab',name='空间色彩').click()
    page.wait_for_selector('.rooms img')
    btn('顶视')
    snap('top')
    assert not page.locator('.space3 .library').count()
    canvas=page.locator('.space3 canvas')
    b=canvas.bounding_box()
    page.mouse.move(b['x']+b['width']/2,b['y']+b['height']/2)
    page.mouse.down()
    page.mouse.move(b['x']+b['width']/2+100,b['y']+b['height']/2,steps=5)
    page.mouse.up()
    btn('← 返回二维建模')
    saved=read()
    assert saved['appliedPlans']==original['draft']['appliedPlans']
    assert saved['scene']['views']==original['draft']['scene']['views']
    assert abs(saved['scene']['items'][1]['factors'][0]*1100-1250)<.01
    assert saved['scene']['items'][1]['angle']==90
    assert page.locator('.layout-editor').is_visible()
    def xy(n):
        b=page.locator('.plan .furnish').nth(n).bounding_box()
        return b['x']+b['width']/2,b['y']+b['height']/2
    x,y=xy(1)
    page.mouse.move(x,y)
    page.mouse.down()
    page.mouse.move(x,y+28,steps=6)
    page.mouse.up()
    assert abs(float(page.get_by_label('中心 Y').input_value())-2800)>50
    btn('撤销')
    assert float(page.get_by_label('中心 Y').input_value())==2800
    page.keyboard.down('Shift')
    page.mouse.click(*xy(0))
    page.keyboard.up('Shift')
    assert '已选 2 件' in page.locator('.layout-editor').inner_text()
    btn('复制')
    assert page.locator('.plan .furnish').count()==16
    btn('撤销')
    btn('书桌')
    q=page.locator('.plan').evaluate('(svg)=>{const q=new DOMPoint(2700,-1000).matrixTransform(svg.getScreenCTM());return [q.x,q.y]}')
    page.mouse.click(*q)
    assert page.locator('.plan .furnish').count()==15
    btn('撤销')
    assert read()['appliedPlans']==original['draft']['appliedPlans']
    btn('家具布局')
    page.get_by_role('tab',name='空间色彩').click()
    page.wait_for_selector('.rooms img')
    page.locator('.rooms').get_by_role('button',name='客厅',exact=True).click()
    page.get_by_placeholder('视角名称').fill('纵深验证')
    btn('保存视角')
    stored=read()
    assert stored['scene']['views'][:-1]==original['draft']['scene']['views']
    assert len(stored['scene']['views'])==5
    data={**original,'draft':stored}
    (out/'review.tessora.json').write_text(json.dumps(data,ensure_ascii=False),encoding='utf8')
    page.close()
    home=out/'review.tessora.json'
    open_home(5605)
    page.get_by_role('tab',name='空间色彩').click()
    page.wait_for_selector('.rooms img')
    assert page.locator('.shot').count()==5
    btn('纵深验证')
    btn('← 返回二维建模')
    assert read()['scene']['views']==stored['scene']['views']
    original_doors=page.locator('.plan .threshold').count()
    btn('放门洞')
    for x in [1500,3400]:
        q=page.locator('.plan').evaluate('(svg,x)=>{const p=new DOMPoint(x,0).matrixTransform(svg.getScreenCTM());return [p.x,p.y]}',x)
        page.mouse.click(*q)
    assert page.locator('.plan .threshold').count()==original_doors+2
    page.keyboard.press('Escape')
    page.get_by_role('tab',name='铺贴设计').click()
    page.locator('.room-chip').first.click()
    btn('全选房间')
    assert page.locator('.room-chip.is-checked').count()==4
    btn('45°')
    assert float(page.locator('input[name=direction]').input_value())==45
    btn('关闭面板')
    page.mouse.click(402,530)
    page.locator('.inspector').wait_for()
    page.close()
    for key in ['ell','angled','rotated','corridor','dense']:
        home=out/(key+'.tessora.json')
        open_home(5605)
        page.get_by_role('tab',name='空间色彩').click()
        page.wait_for_selector('.rooms img')
        assert page.locator('.space3 button',has_text='推荐视角').get_attribute('aria-pressed')=='true'
        snap(key)
        page.close()
    assert not errors,errors
    print('PASS')
