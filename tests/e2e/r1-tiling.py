"""Existing system Playwright + Chrome; no new product dependency."""
import json
import sys
import re
import copy
from pathlib import Path
from playwright.sync_api import sync_playwright

sys.stdout.reconfigure(encoding='utf-8')
ROOT=Path(__file__).resolve().parents[2]


def main():
    url=sys.argv[1] if len(sys.argv)>1 else 'http://127.0.0.1:5613/'
    output=ROOT/'evidence/r1/estimate'
    output.mkdir(parents=True,exist_ok=True)
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=r'C:\Program Files\Google\Chrome\Application\chrome.exe',headless=True)
        page=browser.new_page(viewport={'width':1440,'height':1000})
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.goto(url)
        page.locator('input[type=file][accept=".json,.tessora.json"]').set_input_files(ROOT/'tests/fixtures/material-estimate-project.json')
        page.wait_for_function("document.body.innerText.includes('已导入项目文件')")
        page.get_by_role('tab',name='铺贴设计',exact=True).click()
        if page.get_by_role('button',name='瓷砖与方案',exact=True).count():
            page.get_by_role('button',name='瓷砖与方案',exact=True).click()
        page.get_by_role('button',name='开始铺设',exact=True).click()
        try:
            page.wait_for_selector('.material-totals dd',timeout=10000)
            page.wait_for_function("!document.querySelector('.material-totals dd').textContent.includes('—')",timeout=20000)
        except Exception:
            print(page.locator('body').inner_text()[-3000:]);print(errors);raise
        def ready():
            page.wait_for_function("document.querySelector('.material-totals dd') && !document.querySelector('.material-totals dd').textContent.includes('—')",timeout=20000)
        def counts():
            return page.locator('.material-totals dd').evaluate_all('(els)=>els.map(x=>parseInt(x.textContent))')
        assert counts()==[34,20,14],counts()
        # User-defined interaction: any blank canvas click reopens tiling settings.
        page.get_by_role('button',name='关闭面板',exact=True).click()
        assert not page.locator('.inspector-stack').is_visible()
        page.mouse.click(800,180)
        page.locator('.inspector-stack').wait_for(state='visible')
        page.locator('.plan .tiles path').first.click()
        page.mouse.click(800,180)
        page.locator('.inspector-stack').wait_for(state='visible')

        assert page.locator('input[name=direction]').count()==1
        assert counts()==[34,20,14]
        assert not errors,errors
        print('Material estimate',counts())
        page.locator('input[type=file][accept=".json,.tessora.json"]').set_input_files(ROOT/'evidence/color002/review.tessora.json')
        # Import retains the current module. Wall cuts belong to spatial mode.
        page.get_by_text('已导入项目文件「review.tessora.json」',exact=False).wait_for()
        page.get_by_role('tab',name='空间建模',exact=True).click()
        page.wait_for_selector('.plan .cut')
        original_doors=page.locator('.plan .threshold').count()
        page.get_by_role('button',name='放门洞',exact=True).click()
        for x in [1500,3400]:
            point=page.locator('.plan').evaluate('(svg,x)=>{const p=new DOMPoint(x,0).matrixTransform(svg.getScreenCTM());return [p.x,p.y]}',x)
            page.mouse.click(*point)
        assert page.locator('.plan .threshold').count()==original_doors+2
        page.keyboard.press('Escape')
        page.get_by_role('tab',name='铺贴设计',exact=True).click()
        page.locator('.room-chip').first.click()
        page.get_by_role('button',name='全选房间',exact=True).click()
        assert page.locator('.room-chip.is-checked').count()==4
        page.get_by_role('button',name='45°',exact=True).click()
        assert float(page.locator('input[name=direction]').input_value())==45
        assert not errors,errors
        page.screenshot(path=output/'tiling.png')
        print('PASS door placement, all rooms, direction, canvas restores tiling panel')
        browser.close()

if __name__=='__main__':main()
