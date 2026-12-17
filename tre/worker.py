# SPDX-License-Identifier: GPL-3.0-or-later
import json
import math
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

from base64 import b64decode
images = {}

def material(m, rec, mesh):
    mat = bpy.data.materials.new(m['id'])
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get('Principled BSDF').inputs
    bsdf['Base Color'].default_value = (*m['color'], 1)
    bsdf['Roughness'].default_value = m.get('rough', .5)
    bsdf['Metallic'].default_value = m.get('metal', 0)
    bsdf['Alpha'].default_value = m['alpha']
    for field, socket in [('transmission','Transmission Weight'),('ior','IOR'),('coat','Coat Weight'),('sheen','Sheen Weight'),('strength','Emission Strength')]:
        if field in m:
            bsdf[socket].default_value = m[field]
    if 'emission' in m:
        bsdf['Emission Color'].default_value = (*m['emission'],1)
    if 'sheenColor' in m:
        bsdf['Sheen Tint'].default_value = (*m['sheenColor'],1)
    nodes, link = mat.node_tree.nodes, mat.node_tree.links.new
    def op(kind, a, b):
        node = nodes.new('ShaderNodeMath')
        node.operation = kind
        for i,value in enumerate((a,b)):
            if isinstance(value,(float,int)):
                node.inputs[i].default_value = value
            else:
                link(value,node.inputs[i])
        return node.outputs[0]
    def tint(a,b):
        mix = nodes.new('ShaderNodeMixRGB')
        mix.blend_type = 'MULTIPLY'
        mix.inputs[0].default_value = 1
        if isinstance(a,list):
            mix.inputs[1].default_value = (*a,1)
        else:
            link(a,mix.inputs[1])
        link(b,mix.inputs[2])
        return mix.outputs[0]
    color, alpha, normal = m['color'], m['alpha'], None
    for role, desc in m.get('maps',{}).items():
        key = desc['key']
        space = 'sRGB' if role in ('map','emissiveMap') else 'Non-Color'
        if (key,space) not in images:
            path = root / ('tex%d.png' % len(images))
            raw = b64decode(job['images'][key],validate=True)
            if not raw.startswith(b'\x89PNG\r\n\x1a\n'):
                raise ValueError('invalid PNG')
            if any(not 0 < int.from_bytes(raw[i:i+4],'big') <= 8192 for i in (16,20)):
                raise ValueError('invalid texture size')
            path.write_bytes(raw)
            image = bpy.data.images.load(str(path))
            image.colorspace_settings.name = space
            images[key,space] = image
        tex = nodes.new('ShaderNodeTexImage')
        tex.image = images[key,space]
        uv = rec['uv' if desc['channel']==0 else 'uv1']
        mat_uv = desc['transform']
        layer = mesh.uv_layers.get(role)
        if not layer:
            # Explicit per-map UVs, independent of Blender's UV layer count.
            layer = mesh.attributes.new(role,'FLOAT_VECTOR','POINT')
            def point(u,v):
                a,b,_,c,d,_,x,y,_ = mat_uv
                t = b*u+d*v+y
                return (a*u+c*v+x,t if desc['flip'] else 1-t,0)
            layer.data.foreach_set('vector',[n for pair in uv for n in point(*pair)])
        coords = nodes.new('ShaderNodeAttribute')
        coords.attribute_name = role
        link(coords.outputs['Vector'],tex.inputs[0])
        rgb = tex.outputs[0]
        sep = nodes.new('ShaderNodeSeparateColor')
        link(rgb,sep.inputs[0])
        if role == 'map':
            if m.get('swatch'):
                import numpy as np
                pixels = np.empty(len(tex.image.pixels), dtype=np.float32)
                tex.image.pixels.foreach_get(pixels)
                avg = pixels.reshape((-1,4))[:,:3].mean(axis=0)
                weights = (.2126,.7152,.0722)
                ref = float(avg @ weights)
                lum = nodes.new('ShaderNodeVectorMath')
                lum.operation = 'DOT_PRODUCT'
                link(rgb,lum.inputs[0])
                lum.inputs[1].default_value = weights
                detail = op('DIVIDE',op('SUBTRACT',lum.outputs['Value'],ref),max(.004,ref))
                rgb = op('ADD',1,op('MAXIMUM',-.85,op('MINIMUM',1,detail)))
            color = tint(color,rgb)
            alpha = op('MULTIPLY',alpha,tex.outputs[1])
        elif role == 'aoMap':
            color = tint(color,sep.outputs[0])
        elif role == 'emissiveMap':
            link(tint(m['emission'],rgb),bsdf['Emission Color'])
        elif role == 'metalnessMap':
            link(op('MULTIPLY',m['metal'],sep.outputs[2]),bsdf['Metallic'])
        elif role == 'roughnessMap':
            link(op('MULTIPLY',m['rough'],sep.outputs[1]),bsdf['Roughness'])
        elif role == 'alphaMap':
            alpha = op('MULTIPLY',alpha,sep.outputs[1])
        elif role == 'normalMap':
            n = nodes.new('ShaderNodeNormalMap')
            x,y = m['normalScale']
            combine = nodes.new('ShaderNodeCombineColor')
            for i,scale in enumerate((x,y,1)):
                link(op('ADD',op('MULTIPLY',sep.outputs[i],scale),.5-.5*scale),combine.inputs[i])
            link(combine.outputs[0],n.inputs['Color'])
            normal = n.outputs[0]
        elif role in ('bumpMap','displacementMap'):
            bump = nodes.new('ShaderNodeBump')
            bump.inputs['Distance'].default_value = m.get('bump' if role=='bumpMap' else 'displacement',1)*.001
            link(sep.outputs[0],bump.inputs['Height'])
            if normal:
                link(normal,bump.inputs['Normal'])
            normal = bump.outputs[0]
    if normal:
        link(normal,bsdf['Normal'])
    if not isinstance(color,list):
        link(color,bsdf['Base Color'])
    if not isinstance(alpha,(float,int)):
        link(alpha,bsdf['Alpha'])
    return mat

for rec in job['meshes']:
    mesh = bpy.data.meshes.new(rec['id'])
    vertices = triples([v * .001 for v in rec['position']])
    if any(type(i) != int or not 0 <= i < len(vertices) for i in rec['indices']):
        raise ValueError(rec['id'])
    mesh.from_pydata(vertices, [], triples(rec['indices']))
    for key in ('uv','uv1'):
        if key in rec:
            layer = mesh.uv_layers.new(name=key)
            layer.data.foreach_set('uv', [n for i in rec['indices'] for n in rec[key][i]])
    if rec.get('normal'):
        mesh.normals_split_custom_set_from_vertices(rec['normal'])
    try:
        mesh.materials.append(material(rec['material'], rec, mesh))
    except Exception as exc:
        raise RuntimeError((rec['id'], rec['material']['id'], rec['material'].get('maps'), str(exc))) from exc
    obj = place(mesh, rec)
    # Independent affine check including GLB hierarchy scale and translation.
    a = rec['matrix']
    for index in (0, len(vertices)-1):
        v = vertices[index]
        expected = Vector([sum(a[4*k+i]*v[k] for k in range(3)) + a[12+i]*.001 for i in range(3)])
        if (obj.matrix_world @ Vector(v) - expected).length > .0001:
            raise ValueError('world transform mismatch ' + rec['id'])
    if rec.get('clip'):
        import bmesh
        bm = bmesh.new()
        bm.from_mesh(mesh)
        for x,y,z,d in rec['clip']:
            normal = Vector((x,y,z))
            world_matrix = obj.matrix_world
            local_origin = world_matrix.inverted() @ (-normal*d*.001)
            local_normal = world_matrix.to_3x3().transposed() @ normal
            bmesh.ops.bisect_plane(bm, geom=list(bm.verts)+list(bm.edges)+list(bm.faces),
                                   plane_co=local_origin, plane_no=local_normal, clear_inner=True)
        bm.to_mesh(mesh)
        bm.free()
print('TRE meshes', len(job['meshes']), 'instances', len({m['instance']['id'] for m in job['meshes'] if m.get('instance')}))

scene.world = bpy.data.worlds.new('Sky')
scene.world.use_nodes = True
daylight = 'sunAltitude' in cfg
neutral_fills = set()
for rec in job['lights']:
    if daylight and rec['type'] == 'DirectionalLight':
        continue
    if rec['type'] == 'HemisphereLight':
        bg = scene.world.node_tree.nodes.get('Background')
        bg.inputs[0].default_value = (*rec['color'], 1)
        bg.inputs[1].default_value = rec['power'] / 3.14159
        continue
    kind = {'DirectionalLight':'SUN','PointLight':'POINT','SpotLight':'SPOT','RectAreaLight':'AREA'}[rec['type']]
    light = bpy.data.lights.new(kind, kind)
    light.color = rec['color']
    light.energy = rec['power']
    if kind in ('POINT','SPOT'):
        light.energy *= 12.56637 / (1000 ** rec.get('decay',2))
    if kind == 'AREA':
        light.shape = 'RECTANGLE'
        light.size, light.size_y = rec['width']*.001, rec['height']*.001
        light.energy *= 3.14159 * light.size * light.size_y
    if kind == 'SPOT':
        light.spot_size = 2 * rec['angle']
    light.use_shadow = rec['shadow']
    obj = place(light, rec)
    if rec.get('softFill') and kind == 'POINT':
        neutral_fills.add(light)
        light.shadow_soft_size = 1.65
        light.specular_factor = 0
        obj.visible_glossy = False
    if rec.get('diffuseDisk') and kind == 'AREA':
        light.shape = 'DISK'
        light.specular_factor = 0
        obj.visible_glossy = False
    if 'stripAngle' in rec:
        # Local -Z faces the ceiling and local X runs along the room edge.
        obj.rotation_euler = (math.pi, 0, rec['stripAngle'])
    elif 'target' in rec:
        obj.rotation_euler = (Vector(rec['target']) * .001 - obj.location).to_track_quat('-Z','Y').to_euler()

if daylight:
    azimuth = math.radians(cfg['sunAzimuth'])
    altitude = math.radians(cfg['sunAltitude'])
    horizontal = math.cos(altitude)
    direction = Vector((horizontal * math.cos(azimuth), horizontal * math.sin(azimuth), math.sin(altitude)))
    sun = bpy.data.lights.new('Daylight', 'SUN')
    sun.energy = cfg['sunStrength']
    sun.color = (1, .93, .82)
    sun.angle = math.radians(1.2)
    obj = bpy.data.objects.new('Daylight', sun)
    scene.collection.objects.link(obj)
    obj.rotation_euler = (-direction).to_track_quat('-Z', 'Y').to_euler()

world = scene.world.node_tree
bg = world.nodes.get('Background')
if job.get('sky'):
    if len(job['sky']) != 512*256*4:
        raise ValueError('sky size')
    image = bpy.data.images.new('Daylight',512,256,float_buffer=True)
    image.pixels.foreach_set(job['sky'])
    env = world.nodes.new('ShaderNodeTexEnvironment')
    env.image = image
    coords = world.nodes.new('ShaderNodeTexCoord')
    mapping = world.nodes.new('ShaderNodeMapping')
    mapping.inputs['Rotation'].default_value[2] = cfg.get('rotation',0)*.01745329252
    world.links.new(coords.outputs['Generated'],mapping.inputs[0])
    world.links.new(mapping.outputs[0],env.inputs[0])
    world.links.new(env.outputs[0],bg.inputs[0])
bg.inputs[1].default_value *= cfg.get('environment',1)
for light in bpy.data.lights:
    if daylight and light == sun:
        continue
    light.energy *= cfg.get('lighting',1)
    if cfg.get('kelvin') and light not in neutral_fills:
        light.use_nodes = True
        node = light.node_tree.nodes.new('ShaderNodeBlackbody')
        node.inputs[0].default_value = cfg['kelvin']
        light.node_tree.links.new(node.outputs[0],light.node_tree.nodes.get('Emission').inputs[0])

view = job['camera']
cam = bpy.data.cameras.new('Camera')
scene.camera = place(cam, view)
proj = view['projection']
cam.sensor_fit = 'VERTICAL'
cam.clip_start = .001
cam.clip_end = 10000
if view['type'] == 'OrthographicCamera':
    cam.type = 'ORTHO'
    cam.ortho_scale = 2 / proj[5] * .001
else:
    cam.lens = cam.sensor_height * proj[5] / 2
    cam.shift_y = proj[9] / 2
r = scene.render
r.resolution_x, r.resolution_y = cfg['width'], cfg['height']
r.resolution_percentage = 100
import runpy
backend = sys.argv[-2] if sys.argv[-2] != '--' else 'CPU'
devices = runpy.run_path(str(Path(__file__).with_name('device.py')))['select_device'](backend)
print('TRE device', backend, devices, flush=True)
if backend == 'EEVEE':
    scene.eevee.taa_render_samples = cfg.get('taa',16)
else:
    scene.cycles.samples = cfg['samples']
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = cfg.get('threshold',.02)
    scene.cycles.max_bounces = cfg.get('bounces',8)
    scene.cycles.use_denoising = cfg.get('denoise',True)
scene.view_settings.exposure = cfg.get('exposure',0)
scene.view_settings.view_transform = cfg.get('tone','AgX')
if cfg.get('whiteBalance'):
    scene.view_settings.use_white_balance = True
    scene.view_settings.white_balance_temperature = cfg['whiteBalance']
if cfg.get('fineDetail') and backend != 'EEVEE':
    scene.cycles.pixel_filter_type = 'BLACKMAN_HARRIS'
    scene.cycles.filter_width = 1.15
    scene.cycles.denoising_input_passes = 'RGB_ALBEDO_NORMAL'
    scene.cycles.denoising_prefilter = 'ACCURATE'
cam.dof.use_dof = cfg.get('focus',0)>0
cam.dof.focus_distance = cfg.get('focus',0)
cam.dof.aperture_fstop = cfg.get('fstop',4)
cam.sensor_height = cfg.get('sensor',24)
if cam.type == 'PERSP':
    cam.lens = cam.sensor_height * proj[5] / 2
# Match vertical field of view even when output aspect is intentionally changed.
projection = scene.camera.calc_matrix_camera(bpy.context.evaluated_depsgraph_get(),x=r.resolution_x,y=r.resolution_y)
scale = .001 if cam.type == 'ORTHO' else 1
expected_x = proj[5]*r.resolution_y/r.resolution_x
if (abs(projection[1][1]*scale - proj[5]) > 1e-4 or
        abs(projection[0][0]*scale - expected_x)>1e-4 or abs(projection[1][2]-proj[9])>1e-4):
    raise ValueError('Camera projection mismatch')
fmt = cfg.get('format','PNG')
r.image_settings.file_format = fmt
r.film_transparent = cfg.get('transparent',False)
r.image_settings.color_mode = 'RGB' if fmt == 'JPEG' else 'RGBA'
suffix = {'PNG':'png','JPEG':'jpg','OPEN_EXR':'exr'}[fmt]
r.filepath = str(root / ('result.'+suffix))
if cfg.get('debug'):
    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(filepath=str(root / 'scene.blend'))
if 'FINISHED' not in bpy.ops.render.render(write_still=True):
    raise RuntimeError('render failed')
print('TRE POST_PROCESSING',flush=True)
r.image_settings.file_format = 'PNG'
result = bpy.data.images.get('Render Result')
if fmt != 'PNG':
    result.save_render(str(root/'result.png'),scene=scene)
thumb = bpy.data.images.load(str(root/'result.png'))
factor = min(1,320/max(thumb.size))
thumb.scale(*[max(1,round(dim*factor)) for dim in thumb.size])
thumb.filepath_raw = str(root/'thumb.png')
thumb.file_format = 'PNG'
thumb.save()

