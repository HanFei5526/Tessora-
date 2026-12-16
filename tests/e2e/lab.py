from pathlib import Path
import json
from playwright.sync_api import sync_playwright
out=Path('evidence/lab')
out.mkdir(exist_ok=True)
with sync_playwright() as driver:
    browser=driver.chromium.launch(executable_path=r'C:\Program Files\Google\Chrome\Application\chrome.exe',headless=True)
    page=browser.new_page(viewport=dict(width=1920,height=1080),record_video_dir=str(out))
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
    page.screenshot(path=out/'start.png')
    c=page.locator('.space3 canvas')
    data={}
    def shot(name,button=None):
        if button:
            page.locator('.lab button').filter(has_text=button).first.click()
        page.wait_for_selector('.lab button:first-of-type:enabled')
        page.wait_for_timeout(350)
        c.screenshot(path=out/(name+'.png'))
        data[name]=c.evaluate('c=>({...c.dataset,w:c.width,h:c.height})')
        print(name,data[name],page.locator('.lab p').last.inner_text(),flush=True)
        (out/'metrics.json').write_text(json.dumps(data,indent=2))
    for stage in 'ABCD':
        shot(stage,stage+' ')
        assert data[stage]['stage']==stage
    assert len({data[x]['lens'] for x in 'ABCD'})==1
    assert int(data['D']['tiles'])>0
    page.screenshot(path=out/'workbench.png')
    shot('noAO','透视接触阴影')
    shot('AO','透视接触阴影')
    shot('ACES','ACES')
    shot('neutral','Neutral')
    for name in ['暖光','中性','冷光','明亮日间']:
        shot(name,name)
    shot('day','柔和日光')
    assert len({json.loads(data[k]['memory'])['textures'] for k in ['暖光','中性','冷光','day']})==1
    for i,name in [(1,'dining'),(2,'bedroom')]:
        page.locator('.rooms button').nth(i).click()
        shot(name)
    page.get_by_role('button',name='整户观察',exact=True).click()
    shot('overview')
    for name,label in zip(['墙漆','灰泥','木材','瓷砖','织物','石材','皮革','金属','玻璃'],['哑光墙漆','细砂灰泥','木纹原板','大理石砖','青灰织物','墨色石纹','棕色皮革','银灰金属','透明玻璃']):
        shot(name,label)
    page.close()
    page.video.save_as(out/'workflow.webm')
    page.video.delete()
    browser.close()
