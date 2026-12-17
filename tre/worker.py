# SPDX-License-Identifier: GPL-3.0-or-later
import json
import sys
from pathlib import Path
import bpy
from mathutils import Matrix, Vector

root = Path(sys.argv[-1])
job = json.loads((root / 'job.json').read_text('utf8'))
assert (job['version'], job['unit'], job['axis']) == (1, 'mm', 'Z_UP')
cfg = job['settings']
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

def place(data, record):
    obj = bpy.data.objects.new(record.get('id', data.name), data)
    scene.collection.objects.link(obj)
    a = record['matrix']
    matrix = Matrix([a[i::4] for i in range(4)])
    matrix.translation *= .001
    obj.matrix_world = matrix
    return obj

def triples(values):
    if len(values) % 3:
        raise ValueError('invalid triples')
    return list(zip(*[iter(values)] * 3))

def material(m):
    mat = bpy.data.materials.new(m['id'])
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get('Principled BSDF').inputs
    bsdf['Base Color'].default_value = (*m['color'], 1)
    bsdf['Roughness'].default_value = m.get('rough', .5)
    bsdf['Metallic'].default_value = m.get('metal', 0)
    bsdf['Alpha'].default_value = m['alpha']
    return mat

for rec in job['meshes']:
    mesh = bpy.data.meshes.new(rec['id'])
    vertices = triples([v * .001 for v in rec['position']])
    if any(type(i) != int or not 0 <= i < len(vertices) for i in rec['indices']):
        raise ValueError(rec['id'])
    mesh.from_pydata(vertices, [], triples(rec['indices']))
    mesh.materials.append(material(rec['material']))
    place(mesh, rec)

scene.world = bpy.data.worlds.new('Sky')
scene.world.use_nodes = True
for rec in job['lights']:
    if rec['type'] == 'HemisphereLight':
        bg = scene.world.node_tree.nodes.get('Background')
        bg.inputs[0].default_value = (*rec['color'], 1)
        bg.inputs[1].default_value = rec['power'] / 3.14159
        continue
    kind = {'DirectionalLight':'SUN','PointLight':'POINT','SpotLight':'SPOT','RectAreaLight':'AREA'}[rec['type']]
    light = bpy.data.lights.new(kind, kind)
    light.color = rec['color']
    light.energy = rec['power'] * (1 if kind == 'SUN' else .000012566)
    light.use_shadow = rec['shadow']
    obj = place(light, rec)
    if 'target' in rec:
        obj.rotation_euler = (Vector(rec['target']) * .001 - obj.location).to_track_quat('-Z','Y').to_euler()

view = job['camera']
cam = bpy.data.cameras.new('Camera')
scene.camera = place(cam, view)
proj = view['projection']
cam.sensor_fit = 'VERTICAL'
cam.clip_start = .001
if view['type'] == 'OrthographicCamera':
    cam.type = 'ORTHO'
    cam.ortho_scale = 2 / proj[5] * .001
else:
    cam.lens = cam.sensor_height * proj[5] / 2
    cam.shift_y = proj[9] / 2
r = scene.render
r.resolution_x, r.resolution_y = cfg['width'], cfg['height']
r.resolution_percentage = 100
r.engine = 'CYCLES'
scene.cycles.samples = cfg['samples']
r.filepath = str(root / 'result.png')
bpy.ops.render.render(write_still=True)
