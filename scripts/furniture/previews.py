"""Run in Blender 4.5 with --background --factory-startup --python scripts/furniture/previews.py."""
import bpy, json, math, sys
import numpy as np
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
assert scene.cycles.device == 'GPU', 'OptiX device required'
print('OptiX', [d.name for d in prefs.devices if d.use], flush=True)
scene.cycles.samples = 8
scene.render.use_persistent_data = True
scene.view_settings.exposure = -0.91
scene.cycles.max_bounces = 4
scene.cycles.use_denoising = True
scene.cycles.denoiser = 'OPTIX'
scene.render.resolution_percentage = 100
scene.render.resolution_x = 560
scene.render.resolution_y = 420
scene.render.image_settings.file_format = 'JPEG'
scene.render.image_settings.quality = 91
scene.view_settings.view_transform = 'Khronos PBR Neutral'
scene.world = bpy.data.worlds.new('Studio')
scene.world.color = (.19,.19,.19)
bpy.ops.mesh.primitive_plane_add(size=200, location=(0,0,-.001))
floor = bpy.context.object
mat = bpy.data.materials.new('Porcelain')
mat.diffuse_color=(.68,.67,.65,1)
floor.data.materials.append(mat)
for x,y,z,size,power in [(-4,-3,5,3.5,715),(4,-1,4,3,180),(1,3,5,3,530)]:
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
        bpy.ops.import_scene.gltf(filepath=str(source / f'{key}.glb'), import_pack_images=True)
        meshes=[o.data for o in bpy.context.selected_objects if o.type=='MESH']
        for o in list(bpy.context.selected_objects):
            bpy.data.objects.remove(o,do_unlink=True)
        models[key]=meshes
    return models[key]

only = sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else []
work = Path('dist/atelier').resolve()
detail = 'detail' in only
source = work if detail or 'pilot' in only else root / 'public/furniture'
focus = {
    'sofa_bau':(-.57,-.06,.50,1.31), 'sofa_creme':(.53,-.05,.54,1.02),
    'bed_creme':(.64,-.68,.49,1.01), 'sofa_line':(-.57,-.07,.51,1.04),
    'sofa_ming':(.52,-.12,.44,1.14), 'bed_ming':(-.26,-.24,.62,1.68),
    'club_creme':(0,0,.44,1.21), 'club_ming':(0,0,.52,1.01)
}
if detail:
    scene.cycles.samples = 24
    scene.cycles.filter_width = .85
    scene.view_settings.exposure = -1.38
    scene.render.resolution_x,scene.render.resolution_y = 1280,960
    scene.render.image_settings.quality = 96
for row in read('pieces')+read('sets'):
    if only and row['id'] not in only:
        continue
    group = 'items' in row
    azimuth = 1.28 if detail and row['id']=='bed_creme' else .48
    direction=Vector((azimuth,-1,.79 if group else .63 if azimuth>1 else .48)).normalized()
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
    projected = []
    for ob in objects:
        vertices = np.empty(len(ob.data.vertices)*3,'f')
        ob.data.vertices.foreach_get('co',vertices)
        m = np.asarray(rot.inverted().to_matrix().to_4x4() @ ob.matrix_world)
        projected.append(vertices.reshape(-1,3) @ m[:2,:3].T + m[:2,3])
    points = np.vstack(projected)
    left,lo = points.min(axis=0)
    right,hi = points.max(axis=0)
    camera.data.ortho_scale=max(right-left,(hi-lo)*4/3)*1.17
    camera.location=rot@Vector(((left+right)/2,(lo+hi)/2,10))
    if detail:
        x,y,z,camera.data.ortho_scale = focus[row['id']]
        camera.location = Vector((x,y,z))+direction*10
        scene.render.filepath = str(work/('detail-'+row['id']+'.jpg'))
    else:
        scene.render.filepath=str(source/(row['id']+'.jpg'))
    bpy.ops.render.render(write_still=True)
    for o in objects:
        bpy.data.objects.remove(o,do_unlink=True)
