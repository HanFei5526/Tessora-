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
        # User-defined interaction: any blank canvas click reopens tiling settings.
        page.get_by_role('button',name='关闭属性',exact=True).click()
        assert not page.locator('.inspector-stack').is_visible()
        page.mouse.click(800,180)
        page.locator('.inspector-stack').wait_for(state='visible')
        page.locator('.plan .tiles path').first.click()
        page.mouse.click(800,180)
        page.locator('.inspector-stack').wait_for(state='visible')
        assert page.locator('select[name=direction]').count()==1
        assert page.locator('.tile-overview').is_visible()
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
        page.get_by_text(re.compile(r'^比较其他方案（\d+）$')).click()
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
        initial_counts=counts()
        # Reproduce the reported class of failure: decimal L boundary and rectangular tile.
        generated=copy.deepcopy(json.loads((ROOT/'tests/fixtures/material-estimate-project.json').read_text(encoding='utf-8')))
        plan=generated['draft']['plan']
        x,y=.1234567,.7654321
        plan.update(id='fractional-L-browser',revision='precision-test',walls=[],openings=[],connections=[],elements=[],
          rooms=[{'id':'precision-room','boundary':{'outer':[[x,y],[x+5400.12345,y],[x+5400.12345,y+4200.76543],
            [x+2350.34567,y+4200.76543],[x+2350.34567,y+2100.45678],[x,y+2100.45678]],'holes':[]}}])
        tile={'id':'precision-tile','widthMm':600,'heightMm':300}
        zone={'id':'precision-zone','roomIds':['precision-room'],'tileId':tile['id'],'mode':'independent'}
        layout={'pattern':'straight','angleDegrees':0,'offsetMm':[.333333,.777777],'jointMm':3}
        generated['draft'].update(tile=tile,layout=layout,zones=[zone],activeZoneId=zone['id'],zoneDesigns={zone['id']:{'tile':tile,'layout':layout}})
        page.set_viewport_size({'width':1440,'height':1000})
        page.locator('input[type=file][accept=".json,.tessora.json"]').set_input_files({
          'name':'fractional-L.tessora.json','mimeType':'application/json','buffer':json.dumps(generated).encode('utf-8')})
        page.wait_for_function("document.body.innerText.includes('fractional-L.tessora.json')")
        page.get_by_role('button',name='开始铺设',exact=True).click();ready()
        fractional_counts=counts()
        assert fractional_counts[0]==fractional_counts[1]+fractional_counts[2]
        assert fractional_counts[0]>0 and fractional_counts[2]>0
        assert '不守恒' not in page.locator('.material-estimate').inner_text()
        assert not errors,errors
        page.locator('.material-estimate').scroll_into_view_if_needed()
        page.screenshot(path=str(output/'fractional-L.png'),full_page=True)
        (output/'browser-checks.json').write_text(json.dumps({'url':url,'counts':initial_counts,'pageErrors':errors,
          'fractionalLCounts':fractional_counts,
          'checks':['product import','real Worker calculation','blank canvas restores panel after close and tile click','existing direction selector and shape statistics retained','kerf recalculation','layout unchanged',
                    'latest input wins','worker failure hides obsolete count','retry','candidate preview and restore','mobile layout','fractional L-shaped material totals']},indent=2),encoding='utf-8')
        print('material estimate browser checks passed',initial_counts,'fractional L',fractional_counts)
        browser.close()


if __name__=='__main__':main()
