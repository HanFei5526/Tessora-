"""Render local catalog thumbnails with the same Three.js material factory as the room."""
from pathlib import Path
from playwright.sync_api import sync_playwright
from base64 import b64decode
out=Path('apps/web/public/lab/previews')
out.mkdir(exist_ok=True)
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=r'C:\Program Files\Google\Chrome\Application\chrome.exe')
    page=browser.new_page()
    page.goto('http://localhost:5612/')
    images=page.evaluate(r"""async()=>{
      const url=(await (await fetch('/src/viewport.ts')).text()).match(/import \* as T from "([^"]+)"/)[1]
      const T=await import(url),{library}=await import('/src/material-catalog.ts'),{resources}=await import('/src/lab-assets.ts')
      const renderer=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true})
      renderer.setSize(256,192)
      renderer.outputColorSpace=T.SRGBColorSpace
      renderer.toneMapping=T.NeutralToneMapping
      renderer.toneMappingExposure=1.08
      const cache=resources(renderer)
      await cache.init()
      const scene=new T.Scene(),camera=new T.OrthographicCamera(-320,320,240,-240,1,5000)
      camera.position.z=2000
      scene.background=new T.Color(0xeeeeee)
      scene.environment=cache.environment()
      scene.environmentIntensity=.38
      const key=new T.DirectionalLight(0xffffff,1.6)
      key.position.set(-1,2,3)
      scene.add(key,new T.HemisphereLight(0xffffff,0xffffff,.9))
      const result={}
      for(const a of library){
        await cache.ensure(a.id)
        const mesh=new T.Mesh(a.mm?new T.PlaneGeometry(640,640):new T.SphereGeometry(215,96,64),cache.create(a.id))
        scene.add(mesh)
        renderer.render(scene,camera)
        result[a.id]=renderer.domElement.toDataURL('image/webp',.92).split(',')[1]
        scene.remove(mesh)
        mesh.material.dispose()
        mesh.geometry.dispose()
      }
      cache.dispose()
      renderer.dispose()
      return result
    }""")
    for k,data in images.items():
        (out/(k+'.webp')).write_bytes(b64decode(data))
    print(len(images))
    browser.close()
