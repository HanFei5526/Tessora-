from pathlib import Path
from playwright.sync_api import sync_playwright,expect
out=Path('evidence/local-assets')
out.mkdir(exist_ok=True)
with sync_playwright() as driver:
    browser=driver.chromium.launch(executable_path=r'C:\Program Files\Google\Chrome\Application\chrome.exe')
    page=browser.new_page(viewport=dict(width=1536,height=960),record_video_dir=str(out),record_video_size=dict(width=1536,height=960))
    page.set_default_timeout(14000)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto('http://localhost:5617/?lab')
    page.wait_for_selector('.home-start')
    page.locator('input[accept*="json"]').first.set_input_files('evidence/color002/review.tessora.json')
    def enter():
        page.wait_for_selector('.plan .cut')
        page.get_by_role('tab',name='空间色彩').click()
        page.wait_for_selector('.rooms img')
    page.on('console',lambda msg:errors.append(msg.text) if 'Shader Error' in msg.text else None)
    enter()
    rooms=page.locator('.rooms button')
    print(rooms.all_text_contents(),flush=True)
    c=page.locator('.space3 canvas')
    def click(x,y):
        b=c.bounding_box()
        page.mouse.click(b['x']+x*b['width'],b['y']+y*b['height'])
        page.wait_for_timeout(180)
        print(page.locator('.finishPanel h3').all_text_contents(),flush=True)
    def btn(name):
        page.locator('.materials').get_by_role('button',name=name).first.click()
    def finish():
        page.wait_for_selector('canvas[data-stage="D"]')
        page.wait_for_timeout(250)
    current=page.locator('.currentFinish strong')
    def pick(name):
        page.locator('.materialGrid').get_by_role('button',name=name,exact=True).click()
        finish()
        expect(current).to_have_text(name,timeout=10000)
        print(name,flush=True)


    import json
    from PIL import Image,ImageChops
    rooms.first.click()
    def shot(name):
        page.mouse.move(12,100)
        page.wait_for_timeout(450)
        path=out/(name+'.png')
        c.screenshot(path=path)
        return Image.open(path).convert('RGB')
    def audit(n,progressive=True):
        page.wait_for_function('n => JSON.parse(document.querySelector(".space3 canvas").dataset.audit || "{}").assigned?.length === n',arg=n)
        a=json.loads(c.get_attribute('data-audit'))
        print(a['assigned'],a['materials'],flush=True)
        assert a['progressive']==progressive
        assert a['drawCalls']>0
    def mode(name):
        page.locator('.lensbar').get_by_role('button',name=name,exact=True).click()
        page.wait_for_timeout(400)
    mode('白模')
    white=shot('white')
    click(.5,.27)
    pick('白橡木')
    audit(1)
    page.keyboard.press('Escape')
    wall=shot('wall')
    page.keyboard.press('Control+z')
    page.wait_for_selector('canvas[data-stage="A"]')
    page.keyboard.press('Control+y')
    audit(1)
    w,h=white.size
    def region(im,x,y):
        return im.crop((round((x-.02)*w),round((y-.02)*h),round((x+.02)*w),round((y+.02)*h)))
    def same(a,b,x,y):
        return ImageChops.difference(region(a,x,y),region(b,x,y)).getbbox() is None
    print('sofa,chair,floor,wall',*[same(white,wall,x,y) for x,y in [(.51,.65),(.2,.8),(.74,.91),(.5,.27)]],flush=True)
    assert same(white,wall,.51,.65) and same(white,wall,.2,.8) and same(white,wall,.74,.91)
    assert not same(white,wall,.5,.27)
    click(.51,.65)
    pick('米白亚麻')
    audit(2)
    page.screenshot(path=out/'studio.png')
    page.keyboard.press('Escape')
    sofa=shot('sofa')
    assert not same(wall,sofa,.51,.65) and same(wall,sofa,.5,.27) and same(white,sofa,.2,.8)
    page.keyboard.press('Control+z')
    audit(1)
    assert same(shot('undo'),white,.51,.65)
    page.keyboard.press('Control+y')
    audit(2)
    mode('材质效果')
    audit(2,False)
    shot('lighting')
    mode('白模')
    assert same(shot('white-again'),white,.51,.65)
    mode('逐件搭配')
    audit(2)
    page.wait_for_timeout(1300)
    page.reload()
    enter()
    rooms.first.click()
    audit(2)
    assert same(shot('restored'),white,.2,.8)
    assert not errors,errors
    page.close()
    page.video.save_as(out/'workflow.webm')
    page.video.delete()
    browser.close()
