from pathlib import Path
from playwright.sync_api import sync_playwright,expect
import sys
out=Path('evidence/tre')
eevee = "--eevee" in sys.argv
out.mkdir(exist_ok=True)
with sync_playwright() as driver:
    browser=driver.chromium.launch(executable_path=r'C:\Program Files\Google\Chrome\Application\chrome.exe')
    page=browser.new_page(viewport=dict(width=1536,height=960))
    page.set_default_timeout(15000)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto(sys.argv[1] if len(sys.argv)>1 else 'http://127.0.0.1:5627/?lab')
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
        page.locator('.materialGrid').get_by_role('button',name=name,exact=True).click()
        page.wait_for_timeout(3000)
        expect(page.locator('.currentFinish strong')).to_have_text(name,timeout=20000)
    page.wait_for_timeout(800)
    c.screenshot(path=str(out/'camera.png'))
    page.get_by_role('tab',name='渲染出图').click()
    page.locator('.tre input[name=width]').fill('960')
    page.locator('.tre input[name=height]').fill('540')
    if eevee:
        page.locator('.treRight select').first.select_option('EEVEE')
        page.locator('.tre input[name=taa]').fill('8')
    else:
        page.locator('.tre input[name=samples]').fill('16')
    page.get_by_text('开始渲染',exact=True).click()
    page.locator('.tre button',has_text='取消渲染').wait_for(timeout=60000)
    page.locator('.tre input[name=width]').fill('1024')
    assert page.locator('.tre input[name=width]').input_value()=='1024'
    page.locator('.tre input[name=width]').fill('960')
    page.wait_for_function("document.querySelector('.tre img[alt=渲染结果]') || /Error|失败/.test(document.querySelector('.tre output').innerText)",timeout=480000)
    print(page.locator('.tre output').inner_text(),errors)
    page.locator('.tre img[alt=渲染结果]').wait_for(timeout=5000)
    with page.expect_download() as result:
        page.get_by_text('保存图像',exact=False).first.click()
    result.value.save_as(out/('eevee.png' if eevee else 'render.png'))
    assert (out/('eevee.png' if eevee else 'render.png')).read_bytes()[:4]==b'\x89PNG'
    assert not errors,errors
    page.screenshot(path=str(out/('studio-eevee.png' if eevee else 'studio.png')))
