import sys
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=r'C:\Program Files\Google\Chrome\Application\chrome.exe')
 page=b.new_page(viewport={'width':1440,'height':1000})
 page.set_default_timeout(10000)
 page.goto(sys.argv[1])
 page.locator('input[accept*="json"]').first.set_input_files('tests/fixtures/material-estimate-project.json')
 page.get_by_role('tab',name='铺贴设计').click()
 page.get_by_role('button',name='开始铺设',exact=True).click()
 page.wait_for_function("document.querySelector('.material-totals dd')?.textContent.includes('34')")
 before=page.locator('.plan .tiles').inner_html()
 page.locator('[name=width]').fill('1')
 page.locator('[name=height]').fill('1')
 page.get_by_role('button',name='重新计算',exact=True).click()
 page.wait_for_function("document.body.innerText.includes('上次计算未成功')")

 assert before==page.locator('.plan .tiles').inner_html()
 assert page.locator('.material-totals dd').all_text_contents()==['34 块','20 块','14 块']
 print(page.locator('[aria-label=撤销]').count())
 page.locator('[aria-label=撤销]').first.click()
 page.wait_for_timeout(500)
 assert page.locator('[name=height]').input_value()=='600'
 page.locator('[aria-label=重做]').first.click()
 assert page.locator('[name=height]').input_value()=='1'
 print('PASS')
