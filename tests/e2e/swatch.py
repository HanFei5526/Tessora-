from pathlib import Path
from playwright.sync_api import sync_playwright,expect
out=Path('evidence/swatch')
out.mkdir(exist_ok=True)
with sync_playwright() as driver:
    browser=driver.chromium.launch(executable_path=r'C:\Program Files\Google\Chrome\Application\chrome.exe')
    page=browser.new_page(viewport=dict(width=1536,height=960),record_video_dir=str(out),record_video_size=dict(width=1536,height=960))
    page.set_default_timeout(14000)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto('http://localhost:5614/')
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

    rooms.first.click()
    click(.51,.65)
    pick('密织布面')
    from PIL import Image,ImageStat
    import io
    def sample(name):
        page.wait_for_timeout(550)
        data=c.screenshot(path=out/(name+'.png'))
        im=Image.open(io.BytesIO(data)).convert('RGB')
        w,h=im.size
        stats=ImageStat.Stat(im.crop((int(w*.48),int(h*.62),int(w*.52),int(h*.68))))
        print(name,stats.mean,flush=True)
        return stats.mean
    original=sample('original')
    btn('#325390')
    blue=sample('blue')
    btn('#f7f5ef')
    white=sample('ivory')
    assert original[1]>original[2] and blue[2]>blue[1]>blue[0] and max(white)-min(white)<30,errors
    assert not errors,errors
    page.wait_for_timeout(1200)
    page.reload()
    enter()
    rooms.first.click()
    page.wait_for_selector('canvas[data-stage="D"]')
    click(.51,.65)
    expect(current).to_have_text('密织布面')
    restored=sample('restored')
    assert max(abs(a-b) for a,b in zip(white,restored))<5
    pick('密织布面')
    reset=sample('reset')
    assert max(abs(a-b) for a,b in zip(original,reset))<5
    page.close()
    page.video.save_as(out/'swatch.webm')
    page.video.delete()
    browser.close()
