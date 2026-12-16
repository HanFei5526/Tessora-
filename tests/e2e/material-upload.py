from pathlib import Path
from playwright.sync_api import sync_playwright,expect
import sys
out=Path('evidence/upload')
tag=sys.argv[1]
out.mkdir(exist_ok=True)
with sync_playwright() as driver:
    browser=driver.chromium.launch(executable_path=r'C:\Program Files\Google\Chrome\Application\chrome.exe')
    page=browser.new_page(viewport=dict(width=1536,height=960))
    page.set_default_timeout(60000)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto('http://localhost:5618/?lab')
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
        expect(current).to_have_text(name,timeout=60000)
        print(name,flush=True)



    from PIL import Image,ImageStat
    def shot(label,x,y):
        page.mouse.move(0,0)
        page.wait_for_timeout(400)
        path=out/(tag+'-'+label+'.png')
        c.screenshot(path=path)
        im=Image.open(path);w,h=im.size
        rgb=ImageStat.Stat(im.crop((int(w*(x-.02)),int(h*(y-.02)),int(w*(x+.02)),int(h*(y+.02))))).mean[:3]
        print(label,rgb,flush=True)
        return rgb
    rooms.first.click()
    click(.51,.65)
    # Simulate failure of the DOM image upload after successful HTTP and decode.
    page.evaluate('''()=>{const gl=document.querySelector('.space3 canvas').getContext('webgl2');
    const upload=gl.texSubImage2D.bind(gl);
    gl.texSubImage2D=(...args)=>{const source=args.at(-1);
      if(source instanceof HTMLImageElement && source.src.endsWith('/basecolor.png'))throw Error('test: DOM upload unavailable');
      return upload(...args)}}''')
    pick('米白亚麻')
    a=shot('sofa',.51,.65)
    click(.5,.83)
    pick('白橡木')
    t=shot('table',.5,.83)
    if tag=='after':
        assert min(a)>100 and min(t)>95
        pick('自然橡木')
        page.keyboard.press('Control+z')
        expect(current).to_have_text('白橡木')
        page.keyboard.press('Control+y')
        expect(current).to_have_text('自然橡木')
        page.wait_for_timeout(1400)
        page.reload()
        enter()
        page.wait_for_selector('canvas[data-stage="D"]')
        click(.5,.83)
        expect(current).to_have_text('自然橡木')
        # Keep the last valid design when an auxiliary map fails, then allow retry.
        page.route('**/wood_03/normal.png', lambda r:r.abort())
        page.locator('.materialGrid').get_by_role('button',name='烟熏橡木',exact=True).click()
        page.wait_for_selector('.materials [role=alert]',timeout=6000)
        expect(current).to_have_text('自然橡木')
        page.unroute_all()
        pick('烟熏橡木')
        held=[]
        page.route('**/wood_04/basecolor.png',lambda r:held.append(r))
        page.locator('.materialGrid button[title]').evaluate_all('els=>els.find(e=>e.querySelector("img").src.includes("wood_04")).click()')
        page.wait_for_timeout(400)
        assert held
        pick('白橡木')
        held[0].continue_()
        page.wait_for_timeout(700)
        expect(current).to_have_text('白橡木')
        click(.5,.27)
        pick('雪白墙漆')
        click(.74,.91)
        print(page.locator('.materials').inner_text()[:120],flush=True)
        page.locator('.colorChips button').nth(2).click()
        page.wait_for_timeout(600)
        expect(current).to_have_text('素面陶瓷')
        click(.5,.83)
        page.locator('.materials').get_by_role('button',name='更多',exact=True).click()
        pick('拉丝不锈钢')
        shot('metal',.5,.83)
        import json
        glass=next(a for a in json.loads(Path('apps/web/src/local-materials.json').read_text(encoding='utf8')) if a['category']=='glass')
        pick(glass['name'])
        shot('glass',.5,.83)
        for name in ['白模','材质效果','逐件搭配']:
            page.locator('.lensbar').get_by_role('button',name=name,exact=True).click()
            page.wait_for_timeout(600)
        c.evaluate('''canvas=>{const ext=canvas.getContext('webgl2').getExtension('WEBGL_lose_context');
        canvas.addEventListener('webglcontextlost',()=>setTimeout(()=>ext.restoreContext(),300),{once:true});
        ext.loseContext()}''')
        page.get_by_text('显示中断，正在恢复…').wait_for(timeout=5000)
        page.get_by_text('显示中断，正在恢复…').wait_for(state='hidden',timeout=8000)
        page.wait_for_timeout(1500)
        click(.5,.83)
        pick('白橡木')
        assert min(shot('recovered',.5,.83))>95
        assert not errors,errors
    browser.close()
