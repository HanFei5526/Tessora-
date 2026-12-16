"""Bidirectional drag test on the actual top projection and floor plan."""
from playwright.sync_api import sync_playwright
with sync_playwright() as driver:
    page=driver.chromium.launch(executable_path=r'C:\Program Files\Google\Chrome\Application\chrome.exe',headless=True).new_page(viewport=dict(width=1536,height=960))
    page.set_default_timeout(7000)
    page.goto('http://127.0.0.1:5604/')
    page.wait_for_selector('.home-start')
    page.locator('input[accept*="json"]').first.set_input_files('tests/fixtures/COLOR-001.tessora.json')
    page.get_by_role('button',name='三维白模').click()
    page.get_by_role('button',name='顶视',exact=True).click()
    page.wait_for_timeout(1400)
    canvas=page.locator('.space3 canvas')
    table=page.locator('.map .furnish').nth(1)
    def drag(x,y,dx,dy):
        page.mouse.move(x,y)
        page.mouse.down()
        page.mouse.move(x+dx,y+dy,steps=6)
        page.mouse.up()
        page.wait_for_timeout(300)
    before=table.get_attribute('transform')
    v=canvas.bounding_box()
    px=min(v['width']/9000,v['height']/7200)/1.13
    drag(v['x']+v['width']/2-1900*px,v['y']+v['height']/2+800*px,0,65)
    moved=table.get_attribute('transform')
    assert moved!=before,(before,moved)
    image=canvas.screenshot()
    b=table.bounding_box()
    drag(b['x']+b['width']/2,b['y']+b['height']/2,10,0)
    assert table.get_attribute('transform')!=moved
    assert image!=canvas.screenshot()
    page.locator('.space3').get_by_role('button',name='撤销',exact=True).click()
    page.wait_for_timeout(350)
    assert table.get_attribute('transform')==moved
    page.locator('.space3').get_by_role('button',name='重做',exact=True).click()
    page.wait_for_timeout(350)
    assert table.get_attribute('transform')!=moved
    print('PASS',before,moved,table.get_attribute('transform'))
