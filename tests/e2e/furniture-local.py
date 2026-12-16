from pathlib import Path
from playwright.sync_api import sync_playwright
import json
out=Path('evidence/local-assets');out.mkdir(exist_ok=True)
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=r'C:\Program Files\Google\Chrome\Application\chrome.exe')
 page=b.new_page(viewport=dict(width=1536,height=960))
 page.goto('http://localhost:5617/')
 page.wait_for_selector('.home-start')
 page.locator('input[accept*="json"]').first.set_input_files('evidence/color002/review.tessora.json')
 page.wait_for_selector('.plan .cut')
 audit=page.evaluate("""async()=>{
 const T=await import('/node_modules/.vite/deps/three.js');
 const {GLTFLoader}=await import('/node_modules/.vite/deps/three_addons_loaders_GLTFLoader__js.js');
 const {default:models}=await import('/src/local-furniture.json');
 const result=[];
 for(const a of models){
 const g=await new GLTFLoader().loadAsync(a.url);
 const size=new T.Box3().setFromObject(g.scene).getSize(new T.Vector3());
 const actual=[size.x,size.z,size.y],expected=a.dimensions_m;
 const deviation=Math.max(...actual.map((v,i)=>Math.abs(v-expected[i])));
 if(deviation>.002)throw Error(a.id+': '+deviation);
 result.push({id:a.id,actual,deviation});
 }return result;
 }""")
 assert len(audit)==72
 (out/'model-bounds.json').write_text(json.dumps(audit,indent=2))
 page.get_by_role('button',name='家具布局',exact=True).click()
 print(page.locator('.layout-grid button').count(),flush=True)
 page.screenshot(path=out/'layout-library.png')
 # Place representative objects using the formal two-dimensional tools.
 for name,x,y in [('钢管三人沙发',2200,2000),('软包双人床',4200,2000),('白色纱帘',1500,1500),('开放钢管书架',6000,1800),('布罩落地灯',6200,2600),('半球吊灯',3200,2200),('陶瓷餐盘',2600,2800)]:
  page.locator('.layout-grid button').filter(has_text=name).click()
  q=page.locator('.plan').evaluate('(s,p)=>{const v=new DOMPoint(...p).matrixTransform(s.getScreenCTM());return [v.x,v.y]}',[x,-y])
  page.mouse.click(*q)
 page.screenshot(path=out/'layout.png')
 page.wait_for_timeout(1500)
 saved=page.evaluate('''()=>new Promise(resolve=>{const d=indexedDB.open("tessora-projects");d.onsuccess=()=>{const r=d.result.transaction("library").objectStore("library").getAll();r.onsuccess=()=>resolve(r.result[0].file)}})''')
 assert any(i['asset']=='plate_01' and i.get('host') for i in saved['draft']['scene']['items'])
 (out/'placed-project.json').write_text(json.dumps(saved,ensure_ascii=False,indent=2),encoding='utf8')
 page.get_by_role('tab',name='空间色彩').click()
 page.wait_for_selector('.rooms img')
 page.wait_for_timeout(1000)
 page.screenshot(path=out/'new-furniture.png')
 b.close()
