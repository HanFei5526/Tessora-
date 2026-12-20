"""Run against npm run dev -- --port 5639 from the repository root."""
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
import json
import sys

out = Path('dist/furniture-audit')
out.mkdir(exist_ok=True, parents=True)
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=r'C:\Program Files\Google\Chrome\Application\chrome.exe')
    page = browser.new_page(viewport=dict(width=1440, height=900))
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('response', lambda r: errors.append(r.url) if r.status >= 400 else None)
    page.set_default_timeout(9000)
    page.goto(sys.argv[1] if len(sys.argv)>1 else 'http://127.0.0.1:5639/')
    def button(name):
        return page.get_by_role('button', name=name, exact=True)

    def plan(x, y):
        return page.locator('.plan').evaluate(
            '(s,p)=>{const v=new DOMPoint(...p).matrixTransform(s.getScreenCTM());return [v.x,v.y]}',[x,-y])

    def save(name):
        page.wait_for_timeout(400)
        page.screenshot(path=out / (name+'.png'))

    button('资产资源').click()
    cards = page.locator('.furniture-grid button')
    for style in ['包豪斯','法式奶油风','中国古典','现代简约']:
        page.get_by_label('家具风格').select_option(style)
        expect(cards).to_have_count(30)
        cards.first.click()
        expect(page.locator('.furniture-library dialog')).to_contain_text(style)
        page.keyboard.press('Escape')
        button('单件').click()
        expect(cards).to_have_count(32)
        button('整组').click()
    save('library')
    assert cards.first.evaluate('(b)=>b.scrollWidth<=b.clientWidth && b.querySelector("span").offsetTop>=b.querySelector("img").offsetHeight')
    button('工作台').click()
    data = json.loads(Path('evidence/color002/angled.tessora.json').read_text('utf8'))
    data['draft']['scene']['items'] = []
    page.locator('input[accept*="json"]').first.set_input_files(
        dict(name='furn.tessora.json',mimeType='application/json',buffer=json.dumps(data).encode()))
    button('家具布局').click()
    page.get_by_label('家具风格').select_option('法式奶油风')
    save('panel')
    cards.filter(has_text='双人小厅').click()
    page.mouse.click(*plan(2000,2000))
    objects = page.locator('.plan [data-item]')
    expect(objects).to_have_count(3)
    expect(page.locator('.layout-outline')).to_have_count(3)
    button('旋转 90°').click()
    save('rotated')
    page.get_by_label('编辑单件').select_option(index=1)
    expect(page.locator('.layout-outline')).to_have_count(1)
    button('撤销').click()
    button('撤销').click()
    expect(objects).to_have_count(0)
    button('重做').click()
    expect(objects).to_have_count(3)
    page.mouse.click(*plan(700,700))
    page.get_by_label('家具风格').select_option('中国古典')
    button('单件').click()
    page.get_by_label('搜索家具').fill('官帽')
    expect(cards).to_have_count(1)
    cards.first.click()
    page.mouse.click(*plan(3610,1100))
    expect(objects).to_have_count(4)
    save('layout')
    page.wait_for_timeout(1300)
    page.reload()
    page.wait_for_timeout(950)
    if page.locator('.project-open').count():
        page.locator('.project-open').filter(has_text='furn').first.click()
    button('家具布局').click()
    expect(objects).to_have_count(4)
    page.get_by_role('tab',name='色彩搭配').click()
    page.wait_for_selector('.rooms img',timeout=30000)
    save('color')
    button('白模').click()
    save('white')
    button('逐件搭配').click()
    save('restored')
    assert (out/'white.png').read_bytes() != (out/'color.png').read_bytes()
    if '--skip-assets' not in sys.argv:
        audit=page.evaluate("""async()=>{
          const T=await import('/node_modules/.vite/deps/three.js');
          const {GLTFLoader}=await import('/node_modules/.vite/deps/three_addons_loaders_GLTFLoader__js.js');
          const {pieces,sets}=await import('/src/catalog.ts');
          const result=[];
          for(const a of [...pieces,...sets]){
            const img=new Image();img.src=a.preview;await img.decode();
            if(img.naturalWidth!==560||img.naturalHeight!==420) throw Error(a.id);
            if(!a.url)continue;
            const {scene,parser}=await new GLTFLoader().loadAsync(a.url);
            const slots=parser.json.materials.map(m=>m.name);
            if(JSON.stringify(slots)!==JSON.stringify(a.slots))throw Error(a.id+' slot order');
            const bounds=new T.Box3().setFromObject(scene,true);
            const size=bounds.getSize(new T.Vector3()).multiplyScalar(1000);
            const center=bounds.getCenter(new T.Vector3()).multiplyScalar(1000);
            const deviation=Math.max(...[size.x-a.w,size.z-a.d,size.y-a.h,center.x,center.z,bounds.min.y*1000].map(Math.abs));
            let count=0, sheen=0, textured=0;
            const textures=new Set();
            scene.traverse(m=>{
              if(!m.isMesh)return;
              const g=m.geometry;
              count+=g.index.count/3;
              if(!g.attributes.uv||!g.attributes.normal||!a.slots.includes(m.material.name))throw Error(a.id);
              for(const attr of Object.values(g.attributes))if(!attr.array.every(Number.isFinite))throw Error(a.id);
              const mat=m.material;
              if(mat.map) {
                if(!mat.normalMap||!mat.roughnessMap)throw Error(a.id+' missing PBR channel');
                textured++;
              }
              if(mat.sheen>0 && mat.sheenRoughness>0 && mat.sheenColor.getHex()>0)sheen++;
              for(const v of Object.values(mat))if(v?.isTexture)textures.add(v);
              g.dispose();mat.dispose();
            });
            if(!(deviation<0.02)||count!==a.triangles)throw Error(a.id+': '+deviation+' '+count);
            for(const t of textures)t.dispose();
            if(/^(sofa|bed|chair|club|chaise|stool|bench).*_(line|creme|ming)$/.test(a.id)&&!sheen)
              throw Error(a.id+' missing fabric sheen');
            result.push({id:a.id,deviation,count,sheen,textured});
          }
          return result;
        }""")
        assert len(audit)==128
        (out/'audit.json').write_text(json.dumps(audit,indent=2))
        print('models:',len(audit),'max deviation mm:',max(a['deviation'] for a in audit))
    assert not errors, errors
    browser.close()
