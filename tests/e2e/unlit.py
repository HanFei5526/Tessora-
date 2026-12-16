from playwright.sync_api import sync_playwright
from pathlib import Path
import json
with sync_playwright() as driver:
    browser=driver.chromium.launch(executable_path=r'C:\Program Files\Google\Chrome\Application\chrome.exe', headless=True)
    page=browser.new_page()
    page.goto('http://localhost:5612/')
    result=page.evaluate(r"""async()=>{
      const url=(await (await fetch('/src/viewport.ts')).text()).match(/import \* as T from "([^"]+)"/)[1]
      const T=await import(url),r=new T.WebGLRenderer(),scene=new T.Scene(),cam=new T.OrthographicCamera(-1,1,1,-1,.1,5)
      cam.position.z=1
      const gl=r.getContext(),ext=gl.getExtension('WEBGL_debug_renderer_info')
      const gpu=ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):'unknown'
      r.outputColorSpace=T.SRGBColorSpace;r.toneMapping=T.NeutralToneMapping;r.toneMappingExposure=1.08
      r.setSize(16,16)
      const m=new T.MeshBasicMaterial({toneMapped:false})
      scene.add(new T.Mesh(new T.PlaneGeometry(2,2),m))
      const rows=[]
      for(const input of [0,0xffffff,0x808080,0xff0000,0x00ff00,0x0000ff,0x337ac9,0xefb934]){
        m.color.setHex(input)
        r.render(scene,cam)
        const v=new Uint8Array(4)
        gl.readPixels(8,8,1,1,gl.RGBA,gl.UNSIGNED_BYTE,v)
        rows.push({input,output:(v[0]<<16)+(v[1]<<8)+v[2]})
      }
      r.dispose()
      return {gpu,rows,version:T.REVISION}
    }""")
    assert all(row['input']==row['output'] for row in result['rows'])
    Path('evidence/lab/unlit.json').write_text(json.dumps(result,indent=2))
    print(result['gpu'])
    browser.close()
