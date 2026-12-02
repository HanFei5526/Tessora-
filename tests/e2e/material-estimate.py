"""Existing system Playwright + Chrome; no new product dependency."""
import json
import sys
import re
from pathlib import Path
from playwright.sync_api import sync_playwright

sys.stdout.reconfigure(encoding='utf-8')
ROOT=Path(__file__).resolve().parents[2]


def main():
    url=sys.argv[1] if len(sys.argv)>1 else 'http://127.0.0.1:5173/'
    output=ROOT/'research/geo-008-material-estimate'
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
        shapes=page.locator('.plan .tiles path').evaluate_all('(els)=>els.map(x=>x.getAttribute("d"))')
        assert shapes
        page.get_by_text('材料核算设置',exact=True).click()
        page.get_by_label('材料切缝',exact=True).fill('3')
        page.wait_for_function("document.querySelector('.material-totals dd').textContent.includes('—')")
        ready()
        assert counts()==[34,20,14]
        assert shapes==page.locator('.plan .tiles path').evaluate_all('(els)=>els.map(x=>x.getAttribute("d"))')
        for width in ['1','4','0']:
            page.get_by_label('材料切缝',exact=True).fill(width)
        ready();assert counts()==[34,20,14]
        # Fail only the material worker; layout and editing remain operational.
        pattern=re.compile(r'.*material-worker.*')
        page.route(pattern,lambda route:route.abort())
        page.get_by_label('材料切缝',exact=True).fill('2')
        page.get_by_role('button',name='重新核算',exact=True).wait_for()
        assert page.locator('.material-totals dd').first.inner_text().startswith('—')
        page.unroute(pattern)
        page.get_by_role('button',name='重新核算',exact=True).click()
        ready()
        page.get_by_label('材料切缝',exact=True).fill('0');ready()
        page.get_by_text('比较其他方案（5）',exact=True).click()
        page.get_by_role('button',name='预览',exact=True).nth(1).click()
        page.get_by_role('heading',name='候选预览',exact=True).wait_for();ready()
        page.get_by_role('button',name='返回已应用方案',exact=True).click();ready()
        assert counts()==[34,20,14]
        page.locator('.material-estimate').scroll_into_view_if_needed()
        page.screenshot(path=str(output/'desktop.png'),full_page=True)
        page.set_viewport_size({'width':390,'height':844})
        page.get_by_role('checkbox',name='允许余料旋转（90°倍数）').uncheck();ready()
        page.get_by_role('checkbox',name='允许余料旋转（90°倍数）').check();ready()
        page.locator('.material-estimate').scroll_into_view_if_needed()
        assert page.locator('.material-estimate').evaluate('(el)=>el.scrollWidth<=el.clientWidth')
        page.screenshot(path=str(output/'mobile.png'),full_page=True)
        assert not errors,errors
        (output/'browser-checks.json').write_text(json.dumps({'url':url,'counts':counts(),'pageErrors':errors,
          'checks':['product import','real Worker calculation','kerf recalculation','layout unchanged',
                    'latest input wins','worker failure hides obsolete count','retry','candidate preview and restore','mobile layout']},indent=2),encoding='utf-8')
        print('material estimate browser checks passed',counts())
        browser.close()


if __name__=='__main__':main()
