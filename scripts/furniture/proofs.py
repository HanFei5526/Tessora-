"""Lay out unretouched Cycles renders at source resolution for review."""
import json
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

work = Path('dist/atelier')
assets = Path('apps/web/public/furniture')
out = Path('evidence/app-009')
samples = ['sofa_bau','sofa_line','sofa_creme','club_creme',
           'bed_creme','bed_ming','sofa_ming','club_ming']
rows = {row['id']:row for which in ['pieces','sets'] for row in
        json.loads(Path(f'apps/web/src/furniture-{which}.json').read_text('utf8'))}


def sheet(where, ids, directory, prefix='', width=560, cols=2):
    cards = ''
    for key in ids:
        row = rows[key]
        src = (directory/(prefix+key+'.jpg')).resolve().as_uri()
        cards += f'<figure><img src="{src}"><figcaption>{row["style"]}　·　{row["name"]}</figcaption></figure>'
    html = work/'proof.html'
    html.write_text(f"""<!doctype html><meta charset=utf-8><style>
    body{{margin:0;background:#f6f5f1;color:#332e28}}
    main{{display:grid;grid-template-columns:repeat({cols},{width}px);gap:12px;padding:12px;width:max-content}}
    img{{display:block;width:100%}}figure{{margin:0;background:white}}
    figcaption{{font:500 {max(12,int(width*.027))}px Microsoft YaHei;padding:.68em 1em}}
    </style><main>{cards}</main>""",encoding='utf8')
    page.goto(html.resolve().as_uri())
    page.evaluate('Promise.all([...document.images].map(i=>i.decode()))')
    page.locator('main').screenshot(path=where,quality=96)


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=r'C:\Program Files\Google\Chrome\Application\chrome.exe')
    page = browser.new_page(viewport={'width':2700,'height':1200})
    if 'detail' in sys.argv:
        sheet(out/'closeup-fabrics.jpg',samples,work,'detail-',1280)
        # Inspect the source pixels before scaling down the overview.
        for key,x,y in [('bed',310,190),('sofa',270,110)]:
            page.goto((work/f'detail-{key}_creme.jpg').resolve().as_uri())
            page.locator('img').evaluate('img=>img.decode()')
            box = page.locator('img').bounding_box()
            assert box['width']==1280 and box['height']==960
            page.screenshot(path=work/f'check-{key}-crop.jpg',quality=98,
                            clip=dict(x=box['x']+x,y=box['y']+y,width=896,height=688))
        sheet(work/'sample.jpg',samples,work,'detail-',486)
    else:
        sheet(out/'four-styles.jpg',['set_bau_01','set_creme_15','set_line_03','set_ming_24'],assets)
        for s in ['bau','creme','line','ming']:
            for group in [True,False]:
                keys = [k for k,v in rows.items() if ('items' in v)==group and
                        (k.startswith('set_'+s+'_') if group else k.endswith('_'+s))]
                sheet(work/(('sets-' if group else 'pieces-')+s+'.jpg'),keys,assets,width=195,cols=6)
    browser.close()
