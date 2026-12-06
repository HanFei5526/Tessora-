"""Browser regression for the UX-009 parameter and navigation fixes."""
import sys
from playwright.sync_api import sync_playwright

sys.stdout.reconfigure(encoding='utf-8')

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(
        executable_path=r'C:\Program Files\Google\Chrome\Application\chrome.exe', headless=True)
    page = browser.new_page(viewport={'width': 1280, 'height': 720})
    page.set_default_timeout(15000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:5529/')
    page.wait_for_timeout(700)
    button = page.locator('.home-start').bounding_box()
    assert button and button['y'] + button['height'] < 720, button
    page.locator('.home-start').click()
    page.get_by_label('项目名称', exact=True).fill('UX009 回归')
    page.get_by_role('button', name='创建项目', exact=True).click()
    page.wait_for_selector('.left-stack')
    for point in [(400, 340), (800, 340), (800, 560), (400, 560), (400, 340)]:
        page.mouse.click(*point)
    finish = page.get_by_role('button', name='结束当前墙链', exact=True)
    if finish.is_visible():
        finish.click()
    page.get_by_role('tab', name='铺贴设计', exact=True).click()
    stagger = page.locator('input[name=staggerPercent]')
    assert stagger.is_disabled() and not stagger.is_visible()
    page.get_by_role('button', name='开始铺设', exact=True).click()
    ready = "document.querySelector('.material-totals dd') && !document.querySelector('.material-totals dd').textContent.includes('—')"
    page.wait_for_function(ready, timeout=30000)
    page.locator('.inspector').evaluate('(element) => element.scrollTop = 0')
    page.wait_for_selector('.inspector-frame[data-scroll-more="true"]')
    page.locator('.inspector').evaluate('(element) => element.scrollTop = element.scrollHeight')
    page.wait_for_selector('.inspector-frame[data-scroll-more="false"]')
    before = page.locator('.plan .tiles').inner_html()
    width = page.locator('input[name=width]')
    original = width.input_value()
    width.fill('800')
    width.blur()
    page.get_by_role('button', name='重新计算', exact=True).wait_for()
    assert '尚未应用' in page.locator('.inspector').inner_text()
    assert '修改前结果' in page.locator('.inspector').inner_text()
    assert page.locator('.plan .tiles').inner_html() == before
    width.fill(original)
    page.get_by_role('button', name='开始铺设', exact=True).wait_for()
    pattern = page.locator('select[name=pattern]')
    pattern.select_option('staggered')
    assert stagger.is_visible()
    stagger.fill('')
    pattern.select_option('straight')
    page.get_by_role('button', name='开始铺设', exact=True).click()
    page.wait_for_function(ready)
    page.locator('.ai-launch').click()
    assert '沿用设计设置' in page.locator('.copilot-overlay').inner_text()
    page.get_by_role('button', name='首页', exact=True).click()
    page.get_by_role('button', name='我的项目', exact=True).first.click()
    assert page.url.endswith('#projects')
    page.go_back()
    page.wait_for_selector('.home-page')
    assert page.url.endswith('#home')
    page.go_back()
    page.wait_for_selector('.workbench-shell:not([hidden])', state='attached')
    assert page.locator('.canvas-area').is_visible()
    assert page.url.endswith('#studio')
    page.go_forward()
    page.wait_for_selector('.home-page')
    for width, height in [(1920, 1080), (1440, 900), (1280, 720), (390, 844)]:
        page.set_viewport_size({'width': width, 'height': height})
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    assert not errors, errors
    browser.close()
    print('UX-009 browser regression passed.')
