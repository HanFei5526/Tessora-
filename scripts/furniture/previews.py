"""Run in Blender 4.5 with --background --factory-startup --python scripts/furniture/previews.py."""
import bpy, json, math, sys
from mathutils import Vector
from pathlib import Path

root = Path.cwd() / 'apps/web'
def read(key):
    return json.loads((root / f'src/furniture-{key}.json').read_text('utf8'))

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
prefs = bpy.context.preferences.addons['cycles'].preferences
try:
    prefs.compute_device_type = 'OPTIX'
    prefs.refresh_devices()
    for device in prefs.devices:
        device.use = device.type == 'OPTIX'
        if device.use:
            scene.cycles.device = 'GPU'
except TypeError:
    pass
scene.cycles.samples = 8
scene.render.use_persistent_data = True
scene.view_settings.exposure = -0.83
scene.cycles.max_bounces = 4
scene.cycles.use_denoising = True
scene.render.resolution_percentage = 100
scene.render.resolution_x = 560
scene.render.resolution_y = 420
scene.render.image_settings.file_format = 'JPEG'
scene.render.image_settings.quality = 91
scene.view_settings.view_transform = 'Khronos PBR Neutral'
scene.world = bpy.data.worlds.new('Studio')
scene.world.color = (.30,.30,.30)
bpy.ops.mesh.primitive_plane_add(size=200, location=(0,0,-.001))
floor = bpy.context.object
mat = bpy.data.materials.new('Porcelain')
mat.diffuse_color=(.68,.67,.65,1)
floor.data.materials.append(mat)
for x,y,z,size,power in [(-3,-4,6,4,670),(4,-1,4,3,280),(1,3,5,3,490)]:
    bpy.ops.object.light_add(type='AREA',location=(x,y,z))
    light=bpy.context.object
    light.data.energy=power
    light.data.shape='DISK'
    light.data.size=size
    light.rotation_euler=(-light.location).to_track_quat('-Z','Y').to_euler()
bpy.ops.object.camera_add()
camera = scene.camera = bpy.context.object
camera.data.type='ORTHO'
models = {}
def load(key):
    if key not in models:
        bpy.ops.import_scene.gltf(filepath=str(root / f'public/furniture/{key}.glb'), import_pack_images=True)
        meshes=[o.data for o in bpy.context.selected_objects if o.type=='MESH']
        for o in list(bpy.context.selected_objects):
            bpy.data.objects.remove(o,do_unlink=True)
        models[key]=meshes
    return models[key]

only = sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else []
for row in read('sets')+read('pieces'):
    if only and row['id'] not in only:
        continue
    group = 'items' in row
    direction=Vector((.48,-1,.79 if group else .48)).normalized()
    rot = (-direction).to_track_quat('-Z','Y')
    camera.rotation_euler=rot.to_euler()
    objects=[]
    for item in row.get('items',[dict(asset=row['id'],x=0,y=0,angle=0)]):
        for mesh in load(item['asset']):
            ob=bpy.data.objects.new(item['asset'],mesh)
            scene.collection.objects.link(ob)
            ob.location=(item['x']/1000,item['y']/1000,0)
            ob.rotation_euler.z=math.radians(item['angle'])
            objects.append(ob)
    bpy.context.view_layer.update()
    pts=[rot.inverted()@(ob.matrix_world@v.co) for ob in objects for v in ob.data.vertices]
    left,right=min(p.x for p in pts),max(p.x for p in pts)
    lo,hi=min(p.y for p in pts),max(p.y for p in pts)
    camera.data.ortho_scale=max(right-left,(hi-lo)*4/3)*1.17
    camera.location=rot@Vector(((left+right)/2,(lo+hi)/2,10))
    scene.render.filepath=str(root/'public'/row['preview'][1:])
    bpy.ops.render.render(write_still=True)
    for o in objects:
        bpy.data.objects.remove(o,do_unlink=True)
