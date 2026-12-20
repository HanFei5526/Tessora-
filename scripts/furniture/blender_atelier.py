"""APP-009. Run swatches.py first, then Blender 4.5 -b -P this_file -- [piece IDs].
Patterns are in mm, +Y to the back. Simulation and GLB use metres.
"""
import bpy
from mathutils.bvhtree import BVHTree
import json
import sys
import zlib
import struct
from pathlib import Path
from mathutils import Vector, Matrix
import numpy as np
from numpy import pi, sin, cos, exp, sqrt, abs, stack

root = Path('apps/web')
target = root / 'public/furniture'
work = Path('dist/atelier')
pieces = json.loads((root/'src/furniture-pieces.json').read_text('utf8'))
signs = [-1, 1]
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = 'METRIC'


def material(slot):
    if slot in mats:
        return mats[slot]
    wood, seat, accent, ink, metal = {
        'bau': ('c7cdd5','332c2a','bf512e','15356f','c7cdd5'),
        'creme': ('c49b70','fff5e3','d4a47e','a37a57','c8a266'),
        'line': ('986f50','aba798','935537','393736','545452'),
        'ming': ('925e3d','dfcda9','869989','603627','b89456')
    }[style]
    if kind == 'sofa_duo' and not song:
        seat = dict(bau='993925', line='486561', creme='f6dfc5')[style]
    cloth = 'hide' if bau else 'boucle' if cream else 'flax'
    wool = 'chenille' if cream else 'silk' if song else 'flax'
    body = ('oak',wood) if not bau else ('steel',metal)
    typ, tint = {
        'wood':('oak','b28156'), 'frame':body, 'legs':body, 'base':('paint',ink) if not song else ('oak',ink),
        'handles':('steel',metal), 'trim':('steel',metal), 'seat':(cloth,seat),
        'back':body if song and kind=='chair' else ('cane','e9b97c') if bau and kind=='chair' else (cloth,seat), 'pillow':('hide',seat) if bau and kind=='chaise' else (wool,accent), 'cushion':('flax','fff8ec'),
        'blanket':(wool, '64645c' if modern else accent),
        'mattress':('flax','fffcf2'), 'curtain':('silk','fff6dd'),
        'shade':('glass','fff9e5') if bau else ('silk','fff2dc'),
        'cane':('cane','d8ab71'), 'glass':('mirror','b5c3ca'),
        'panel':('paint','bb3827') if bau else ('oak',wood),
        'case':('paint',ink) if bau else ('oak','f3dfbf' if cream else wood),
        'shelf':('paint','f6f1e7') if bau else body,
        'accent':('paint',accent), 'top':('paint',ink if kind=='coffee' else
            'e7b038' if kind=='table_side' else 'fff8e6') if bau else
            ('stone','f8ead6' if cream else '615e59') if cream or
            (modern and kind.startswith('coffee')) else body
    }[slot]
    mat = mats[slot] = bpy.data.materials.new(key+'__'+slot)
    mat.use_nodes = True
    nodes, link = mat.node_tree.nodes, mat.node_tree.links.new
    bs = nodes.get('Principled BSDF').inputs
    color = [*(np.array(list(bytes.fromhex(tint)))/255)**2.2, 1.]
    bs['Base Color'].default_value = color
    bs['Roughness'].default_value = .19 if typ=='steel' else .12 if typ=='mirror' else .39
    bs['Metallic'].default_value = .92 if typ in ('steel','mirror') else 0
    if slot == 'curtain':
        bs['Alpha'].default_value = .61
        mat.surface_render_method = 'BLENDED'
    specular = dict(boucle=.08, chenille=.08, flax=.12, silk=.18, hide=.32)
    if typ in specular:
        bs['Specular IOR Level'].default_value = specular[typ]
    if typ in ('flax','silk','boucle','chenille'):
        weight = dict(boucle=.86, chenille=.82, flax=.64, silk=.38)[typ]
        bs['Sheen Weight'].default_value = weight
        bs['Sheen Roughness'].default_value = .55
        bs['Sheen Tint'].default_value = (.98,.95,.89,1) if typ=='boucle' else (.82,.78,.71,1)
    if typ not in ('steel','paint','glass','mirror'):
        def tex(channel):
            t = nodes.new('ShaderNodeTexImage')
            t.image = bpy.data.images.load(str((work/f'{typ}-{channel}.jpg').resolve()), check_existing=True)
            if channel != 'color':
                t.image.colorspace_settings.name = 'Non-Color'
            return t.outputs[0]
        multiply = nodes.new('ShaderNodeMixRGB')
        multiply.blend_type = 'MULTIPLY'
        multiply.inputs[0].default_value = 1
        multiply.inputs[2].default_value = color
        link(tex('color'), multiply.inputs[1])
        link(multiply.outputs[0], bs['Base Color'])
        normal = nodes.new('ShaderNodeNormalMap')
        normal.inputs['Strength'].default_value = 1.0
        link(tex('normal'), normal.inputs['Color'])
        link(normal.outputs[0], bs['Normal'])
        split = nodes.new('ShaderNodeSeparateColor')
        link(tex('rough'), split.inputs[0])
        link(split.outputs[1], bs['Roughness'])
        link(split.outputs[2], bs['Metallic'])
    mat['repeat_mm'] = dict(oak=770,stone=850,cane=174,hide=180,boucle=268,
                            flax=228,chenille=238,silk=190).get(typ,400)
    return mat


def mesh(slot, points, faces, uv=None):
    data = bpy.data.meshes.new(slot or 'last')
    data.from_pydata((np.asarray(points).reshape(-1,3)/1000).tolist(), [], list(faces))
    data.update()
    ob = bpy.data.objects.new(slot or 'last', data)
    scene.collection.objects.link(ob)
    if slot:
        mat = material(slot)
        data.materials.append(mat)
        if uv is not None:
            coords = np.asarray(uv).reshape(-1,2)/mat['repeat_mm']
            layer = data.uv_layers.new()
            indices = np.empty(len(data.loops), 'i')
            data.loops.foreach_get('vertex_index', indices)
            layer.data.foreach_set('uv', coords[indices].astype('f').ravel())
    return ob


def apply(ob):
    graph = bpy.context.evaluated_depsgraph_get()
    data = bpy.data.meshes.new_from_object(ob.evaluated_get(graph))
    old = ob.data
    ob.modifiers.clear()
    ob.data = data
    bpy.data.meshes.remove(old)
    return ob


def coords(ob):
    a = np.empty(3*len(ob.data.vertices), 'f')
    ob.data.vertices.foreach_get('co', a)
    return a.reshape(-1,3)*1000.


def bevel(ob, r, segments=3):
    mod = ob.modifiers.new('Edge profile','BEVEL')
    mod.width = r/1000
    mod.segments = segments
    mod.harden_normals = True
    mod.limit_method = 'ANGLE'
    mod.angle_limit = .55
    ob.modifiers.new('Planar highlights','WEIGHTED_NORMAL').keep_sharp = True
    return ob


def box(slot, pos, size, r=3, seg=3):
    a = np.array([[i,j,k] for k in signs for j in signs for i in signs])
    o = mesh(slot, a*np.array(size)*.5+pos, [(0,2,3,1),(4,5,7,6),(0,1,5,4),
        (1,3,7,5),(3,2,6,7),(2,0,4,6)])
    return bevel(o,min(r,min(size)*.46),seg) if r else o


def quads(rows, cols, loop=False):
    a = np.arange(rows*cols).reshape(rows,cols)
    b = np.roll(a,-1,axis=1)
    q = stack([a[:-1],b[:-1],b[1:],a[1:]],axis=-1)
    return (q if loop else q[:,:-1]).reshape(-1,4).tolist()


def tube(slot, path, r, sides=12, closed=False, smooth=0, end=None):
    p = np.array(path,float)
    for _ in range(smooth):
        a,b = p[:-1],p[1:]
        p = np.vstack([p[0], stack([.75*a+.25*b,.25*a+.75*b],1).reshape(-1,3), p[-1]])
    tangent = np.roll(p,-1,0)-np.roll(p,1,0)
    if not closed:
        tangent[0],tangent[-1] = p[1]-p[0],p[-1]-p[-2]
    def unit(x):
        return x/np.maximum(1e-8,np.linalg.norm(x,axis=-1,keepdims=True))
    t = unit(tangent)
    ref = np.eye(3)[np.argmin(np.max(abs(t), axis=0))]
    a = unit(np.cross(t,ref))
    b = np.cross(t,a)
    v = np.arange(sides)*2*pi/sides
    rad = np.linspace(r,end if end else r,len(p))[:,None,None]
    xyz = p[:,None]+rad*(a[:,None]*cos(v)[:,None]+b[:,None]*sin(v)[:,None])
    faces = quads(len(p)+int(closed),sides,True)
    if closed:
        faces = (np.array(faces)%(sides*len(p))).tolist()
    else:
        faces += [list(reversed(range(sides))),list(range((len(p)-1)*sides,len(p)*sides))]
    return mesh(slot,xyz,faces)


def turn(slot,x,y,profile,n=32,aspect=1, ripple=0):
    a = np.arange(n)*2*pi/n
    points=[]
    for r,z in profile:
        radius = r*(1+ripple*cos(32*a))
        points.extend(zip(x+radius*cos(a),y+aspect*radius*sin(a),np.full(n,z)))
    faces = quads(len(profile),n,True)
    faces += [list(reversed(range(n))),list(range(len(points)-n,len(points)))]
    return mesh(slot,points,faces)


def disc(slot,x,y,z,r,h,aspect=1,n=48):
    return bevel(turn(slot,x,y,[(r,z-h/2),(r,z+h/2)],n,aspect),min(4,h*.32))


def collision(o):
    if o.modifiers:
        apply(o)
    o.modifiers.new('Upholstery form','COLLISION')
    o.collision.thickness_outer = .003
    o.collision.cloth_friction = 9
    return o


def solve(ob, pins, pressure, forms=(), frames=20, gravity=.29, *, subdivide=True, bending=.48, relax=1.):
    scene.frame_set(1)
    group = ob.vertex_groups.new(name='Stitch restraint')
    for ids, weight in pins:
        group.add(list(map(int,ids)),weight,'REPLACE')
    mod = ob.modifiers.new('Drape','CLOTH')
    c = mod.settings
    c.quality = 5
    c.mass = .17
    c.tension_stiffness = 38
    c.compression_stiffness = 30
    c.shear_stiffness = 18
    c.bending_stiffness = bending
    c.vertex_group_mass = group.name
    c.pin_stiffness = 12
    c.use_pressure = bool(pressure)
    c.uniform_pressure_force = pressure
    c.effector_weights.gravity = gravity
    cc = mod.collision_settings
    cc.use_collision = True
    cc.use_self_collision = True
    cc.distance_min = .003
    cc.self_distance_min = .002
    cc.collision_quality = 3
    mod.point_cache.frame_end = frames
    initial = coords(ob)
    for i in range(1,frames+1):
        scene.frame_set(i)
    apply(ob)
    delta = np.linalg.norm(coords(ob)-initial,axis=1)
    print('CLOTH',key,ob.name,frames,'max travel mm',round(float(delta.max()),2),flush=True)
    assert np.isfinite(delta).all() and .001 < delta.max() < 750
    for form in forms:
        bpy.data.objects.remove(form,do_unlink=True)
    # Retain the cut and the tensioned form, limiting sag in upholstered panels.
    if relax < 1:
        points = initial + relax*(coords(ob)-initial)
        ob.data.vertices.foreach_set('co',(points*.001).astype('f').ravel())
        ob.data.update()
    smooth = ob.modifiers.new('Ease cloth','SMOOTH')
    smooth.factor = .28
    smooth.iterations = 2 if ob.name.startswith('blanket') else 1
    if subdivide:
        sub = ob.modifiers.new('Catmull-Clark','SUBSURF')
        sub.levels = sub.render_levels = 1
    apply(ob)
    ob['cloth'] = True
    return ob


def reduce_mesh(o, budget):
    count = sum(len(p.vertices)-2 for p in o.data.polygons)
    if count > budget:
        mod = o.modifiers.new('Fit rigid details','DECIMATE')
        mod.ratio = budget/count
        apply(o)


def panel(slot, pos, size, shape='seat', tilt=0, yaw=0, twist=0, budget=3700, channels=0, buttons=0):
    w,d,h = size
    loose = shape=='loose'
    roundish = shape in ('cloud','petal','drum')
    # Two skins and a closed rim cost 16*(nx*ny + nx + ny) triangles
    # after one Catmull-Clark pass. Keep that topology all the way to glTF.
    aspect = np.clip(w/d, .75, 2.8)
    nx = int(round(sqrt((budget/16+1)*aspect)))-1
    ny = int((budget/16+1)/(nx+1))-1
    divisions = buttons or channels
    if divisions:
        nx = max(3,round(nx/divisions))*divisions
    if buttons:
        ny = max(3,round(ny/3))*3
    u,v = np.meshgrid(np.linspace(-1,1,nx+1),np.linspace(-1,1,ny+1))
    x,y = sin(u*pi/2),sin(v*pi/2)
    # Equal mitred panels, with extra rows at the outer turn of the leather.
    def sections(q,n):
        t = (1-abs(q))*n*.5
        return q + np.sign(q)*np.where(t<1,t*(1-t)**2*2/n,0)
    if divisions:
        x = sections(u,divisions)
    if buttons:
        y = sections(v,3)
    linen = slot=='mattress' or shape=='quilt'
    k = .115 if roundish else -.024 if loose and not linen else .095 if shape=='arm' else .038
    a = x*w*.5*(1-k*y**(4 if roundish else 8))
    b = y*d*.5*(1-k*x**(4 if roundish else 8))
    if shape=='drum':
        a,b = x*w*.5*sqrt(1-y*y*.5),y*d*.5*sqrt(1-x*x*.5)
    if shape=='petal':
        a *= 1+.09*y
        b += 14*x*x
    mid = np.zeros_like(x)
    if loose and not linen:
        phase = rng.uniform(0,2*pi)
        a += 6*sin(2*y+phase)
        b += 7*sin(3*x+phase)-10*exp(-((x+.26)/.38)**2)*np.maximum(y,0)**4
        mid += 4*cos(2*x+phase)*y
    if shape=='shell':
        mid += 185*x*x*(1-.29*y)
        b -= 108*x**4
    if shape=='arm':
        b += 44*x - (48 if cream and kind=='sofa_duo' else 0)
    # Flatter, fitted bedding and soft continuous crowns on the upholstered seats.
    power = 14 if linen else 2 if loose else 6 if roundish else 8
    loft = sqrt(np.maximum(0,(1-x**power)*(1-y**power)))
    crown = 0 if linen or loose else .085 if cream else .046
    thickness = 3+(h*.5-3)*loft*(1-crown*(x*x+y*y))
    grid = np.arange(x.size).reshape(x.shape)
    edge = np.r_[grid[0,:-1],grid[:-1,-1],grid[-1,:0:-1],grid[:0:-1,0]]
    m = x.size
    verts = np.vstack([stack([a,b,mid+i*thickness],2).reshape(-1,3) for i in (1,-1)])
    faces = quads(ny+1,nx+1)
    faces += (np.array(faces)[:,::-1]+m).tolist()
    nxt = np.roll(edge,-1)
    faces += stack([edge,edge+m,nxt+m,nxt],1).tolist()
    def allowance(q, length):
        return q*length/2 + np.sign(q)*h*.39*(1-(1-q*q)**.27)
    uv = np.tile(stack([allowance(x,w),allowance(y,d)],2).reshape(-1,2),(2,1))
    o = mesh(slot,verts,faces,uv)
    # Carry the pattern coordinates through Cloth and subdivision. This keeps
    # stitching on the chosen rows even when the arm or back curves in space.
    pattern = np.vstack([stack([u,v,np.full_like(u,i)],2).reshape(-1,3) for i in (1,-1)])
    attr = o.data.attributes.new('pattern','FLOAT_VECTOR','POINT')
    attr.data.foreach_set('vector',pattern.astype('f').ravel())
    support = collision(box(None,(0,0,-h*.5-21),(w*1.2,d*1.2,44),8))
    forms = [support]
    if bau and shape in ('seat','arm'):
        for i in signs:
            forms.append(collision(tube(None,[(i*(w/2+10),-d/2,0),(i*(w/2+10),d/2,0)],15)))
    solve(o,[(range(2*m),.58 if loose else .74),(np.r_[edge,edge+m],.98)],
          3.2 if loose else 1.85,forms,relax=.38 if loose else .14)
    surface = coords(o)
    attr = o.data.attributes['pattern']
    pattern = np.empty(surface.shape,'f')
    attr.data.foreach_get('vector',pattern.ravel())
    o.data.attributes.remove(attr)
    s,t,face = pattern.T
    # Both skins share pattern coordinates. Unfold the narrow strip around
    # the piping after subdivision so the pile continues across the turn.
    layer = o.data.uv_layers.active.data
    ids = np.empty(len(layer),'i')
    o.data.loops.foreach_get('vertex_index',ids)
    mapped = np.empty((len(layer),2),'f')
    layer.foreach_get('uv',mapped.ravel())
    allowance_mm = (1-abs(face))**2*(.065*h+2)
    outward = pattern[:,:2]**9
    mapped += (outward*allowance_mm[:,None])[ids]/material(slot)['repeat_mm']
    layer.foreach_set('uv',mapped.ravel())
    if loose or linen:
        # A long bias crease and its soft raised lip die out before the crown.
        # Work in panel space so that the seam and both skins move together.
        for side in signs:
            for end in signs:
                gap = 1-end*t
                along = (side*s-.81+.55*gap+.18*gap**2)/(.084+.07*gap)
                taper = sin(pi*np.clip(gap/.64,0,1))**2
                fold = .46*exp(-(along+1.48)**2)-exp(-along**2)
                surface[:,2] += face*3.7*taper*fold
                if linen:
                    # Pull the side inwards under tension near the rounded turn.
                    line = (side*s-.69+.28*face)/.136
                    surface[:,1] -= end*3.6*exp(-(gap/.17)**2-line**2)
                    line = (end*t-.61-.19*face)/.15
                    surface[:,0] -= side*3.4*exp(-((1-side*s)/.18)**2-line**2)
            if not linen:
                line = (s-side*(.36-.42*(t+1)))/.12
                surface[:,2] += face*3.5*exp(-((t+.74)/.19)**2)*(
                    .48*exp(-(line+1.45)**2)-exp(-line**2))
    if divisions:
        # One continuous welt depression per cut. No ripples between joins.
        def seam_row(q,n,count):
            gap = abs(q[:,None]-np.linspace(-1,1,n+1)[1:-1]).min(axis=1)
            return np.where(abs(q)<1-1/n, exp(-(gap*count/.65)**2), 0)
        f = seam_row(s,divisions,nx)
        g = seam_row(t,3,ny) if buttons else 0
        taper = np.clip((1-np.maximum(abs(s),abs(t)))*9,0,1)
        depth = 3.4*(f+g)+4.2*f*g if buttons else min(16,h*.075)*f
        surface[:,2] -= face*taper*depth
    o.data.vertices.foreach_set('co',(surface*.001).astype('f').ravel())
    o.data.update()
    # Subdivision keeps coarse cage vertex indices. Follow the evaluated seam.
    seam = (surface[edge]+surface[edge+m])/2
    cord = tube(slot,seam,2.1 if cream else 2.5,5,True)
    transform = Matrix.Translation(Vector(pos)*.001) @ Matrix.Rotation(yaw,4,'Z') @ Matrix.Rotation(tilt,4,'X') @ Matrix.Rotation(twist,4,'Z')
    parts = [o,cord]
    if divisions:
        # Trace the actual subdivided grid rows. The welt follows the shell
        # curvature, rather than crossing it on a straight chord.
        def stitch_lines(across,along,n):
            for cut in np.linspace(-1,1,n+1)[1:-1]:
                ids = np.flatnonzero((abs(across-cut)<.001) & (face>.1))
                path = surface[ids[np.argsort(along[ids])]]
                parts.append(tube(slot,path,1.25 if buttons else 1.7,4))
        stitch_lines(s,t,divisions)
        if buttons:
            stitch_lines(t,s,3)
    if buttons:
        bvh = BVHTree.FromObject(o,bpy.context.evaluated_depsgraph_get())
        for px in np.linspace(-w/2,w/2,buttons+1)[1:-1]:
            for py in (-d/6,d/6):
                loc,_,_,_ = bvh.ray_cast((px*.001,py*.001,h*.001),(0,0,-1))
                z = loc.z*1000
                parts.append(turn(slot,px,py,[(8,z-2),(9,z+1),(7,z+3),(3,z+3.5)],12))
    for part in parts:
        part['cloth'] = True
        part.data.transform(transform)
    return o

def finish(row):
    objects = list(scene.objects)
    for o in objects:
        if o.modifiers:
            apply(o)
        data = o.data
        if not data.uv_layers:
            # Orient the long grain along the major axis, incl. splayed legs.
            points = coords(o)
            order = np.argsort(-np.ptp(points,axis=0))
            layer = data.uv_layers.new()
            uv = np.empty((len(data.loops),2),'f')
            for face in data.polygons:
                normal = np.argmax(abs(face.normal))
                axes = order[order!=normal]
                uv[list(face.loop_indices)] = points[list(face.vertices)][:,axes]
            layer.data.foreach_set('uv',(uv/data.materials[0]['repeat_mm']).ravel())
        data.shade_smooth()
        data.set_sharp_from_angle(angle=1.05)
    def count(o):
        return len(o.data.loops)-2*len(o.data.polygons)
    hero = kind in ('sofa','sofa_duo','chaise','bed','bed_single')
    small = kind in ('chair','club','stool','stool_bar','bench')
    limit = 47900 if hero else 21900 if small else 15900
    total = sum(map(count,objects))
    if total > limit:
        heavy = [o for o in objects if not o.get('cloth') and count(o)>900]
        weight = sum(map(count,heavy))
        if weight < total-limit+500:
            heavy = [o for o in objects if not o.get('cloth')]
            weight = sum(map(count,heavy))
        assert weight > total-limit, (key,total,weight)
        for o in heavy:
            reduce_mesh(o,int(count(o)*(1-(total-limit)/weight)))
    points = np.vstack([coords(o) for o in objects])
    center = (points.max(0)+points.min(0))/2
    center[2] = points[:,2].min()
    scale = np.array([row['w'],row['d'],row['h']])/np.ptp(points,axis=0)
    for o in objects:
        o.data.transform(Matrix.Diagonal(Vector((*scale,1))) @ Matrix.Translation(Vector(-center*.001)))
        o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.join()
    path = work/(key+'.glb')
    bpy.ops.export_scene.gltf(filepath=str(path.resolve()),export_format='GLB',export_yup=True,
        export_image_format='JPEG',export_image_quality=86,export_texcoords=True,export_normals=True)
    data = path.read_bytes()
    end = 20+struct.unpack_from('<I',data,12)[0]
    doc = json.loads(data[20:end])
    # Blender 4.5 loses constant tint on MixRGB and exports sheen tint without its weight.
    for m in doc['materials']:
        mat = mats[m['name'].split('__')[1]]
        bs = mat.node_tree.nodes.get('Principled BSDF').inputs
        pbr = m['pbrMetallicRoughness']
        if 'baseColorTexture' in pbr:
            pbr['baseColorFactor'] = [*bs['Base Color'].default_value[:3],bs['Alpha'].default_value]
            assert 'metallicRoughnessTexture' in pbr and 'normalTexture' in m
        if bs['Sheen Weight'].default_value:
            ext = m['extensions']['KHR_materials_sheen']
            ext['sheenColorFactor'] = [i*bs['Sheen Weight'].default_value for i in ext['sheenColorFactor']]
    encoded = json.dumps(doc,separators=(',',':')).encode()
    encoded += b' '*(-len(encoded)%4)
    binary = data[end:]
    path.write_bytes(struct.pack('<4sIIII',b'glTF',2,20+len(encoded)+len(binary),len(encoded),0x4E4F534A)+encoded+binary)
    slots = [m['name'] for m in doc['materials']]
    tris = sum(doc['accessors'][p['indices']]['count']//3 for mesh in doc['meshes'] for p in mesh['primitives'])
    print('EXPORT',key,tris,path.stat().st_size,'slots',slots,flush=True)
    assert tris<=limit+100
    (work/(key+'.json')).write_text(json.dumps(dict(triangles=tris,slots=slots)),encoding='utf8')


def legs(x,y,h,r=23):
    for i in signs:
        if bau:
            tube('frame',[(i*x,y,h),(i*x,y,14),(i*x,-y,14),(i*x,-y,h)],14,16,smooth=3)
            for j in signs:
                disc('frame',i*x,j*y,h-20,17,26,n=16)
            continue
        for j in signs:
            a,b = i*x,j*y
            if cream:
                turn('legs',a,b,[(.7*r,0),(.72*r,17),(.54*r,29),(.82*r,h*.64),
                    (r,h*.74),(1.12*r,h*.79),(r,h*.83),(.8*r,h*.88),(r,h*.91),(r,h)],20)
                disc('trim',a,b,12,.77*r,14,n=20)
            else:
                tube('legs',[(a+14*i,b+11*j,0),(a,b,h)],r*.79,20,end=r)
                if song:
                    disc('base',a+14*i,b+11*j,12,r*.91,21,n=16)
        if song:
            tube('frame',[(a+i*10,-y-8,h*.29),(a+i*10,y+8,h*.29)],12)
            tube('frame',[(-x-9,i*(y+9),h*.21),(x+9,i*(y+9),h*.21)],11)


def fret(x,y,z,w,h,n=4):
    for k in signs:
        box('frame',(x,y,z+k*h/2),(w+24,28,25),4,2)
        box('frame',(x+k*w/2,y,z),(22,24,h),3,2)
    for t in range(n):
        a = x+w*((t+.5)/n-.5)
        if t:
            box('frame',(a-w/(2*n),y,z),(14,19,h),3,2)
        for s in signs:
            box('frame',(a+s*w/n*.28,y,z),(11,15,h),2,1)
            box('frame',(a,y,z+s*h*.27),(.56*w/n,15,11),2,1)
        box('cane',(a,y,z),(.56*w/n,9,h*.52),2,1)


def bolster(x,y,z,length,r,slot):
    n = 40
    t = np.arange(n)*2*pi/n
    profiles = [(.09,-.442),(.39,-.48),(.74,-.5),(.94,-.495),(1,-.468)]
    profiles += [(1.015-.025*(v/.42)**2,v) for v in np.linspace(-.42,.42,11)]
    profiles += [(a,-b) for a,b in reversed(profiles[:5])]
    rows = []
    for a,b in profiles:
        radius = r*a*(1+(.068 if a<.94 else 0)*sin(12*t+4*b))
        end_fold = np.sign(b)*sin(12*t+4*b)*min(r*.08,8) if a<.94 else np.zeros(n)
        rows.append(stack([radius*cos(t),length*b+end_fold,-radius*sin(t)],1))
    xyz = np.vstack(rows)
    faces = quads(len(rows),n,True)+[list(reversed(range(n))),list(range(len(xyz)-n,len(xyz)))]
    uv = [[i*2*pi*r/n,b*length] for _,b in profiles for i in range(n)]
    o = mesh(slot,xyz,faces,uv)
    last = collision(box(None,(0,0,-r-17),(r*3,length+80,38)))
    solve(o,[(range(len(xyz)),.45),(range(n),1),(range(len(xyz)-n,len(xyz)),1)],2.2,[last],subdivide=False,relax=.18)
    center = np.array([x,y,z])
    for idx in [3,len(rows)-4]:
        tube(slot,coords(o)[idx*n:(idx+1)*n]+center,3.4,6,True)
    o.data.transform(Matrix.Translation(Vector(center)*.001))


def drape(slot, pos, width, depth, overhang, cushion, front=False):
    # Lay a straight grain across the support, then turn it over a round edge.
    # Parameterise by cloth length so a vertical drop does not stretch the weave.
    radius = 108 if front else 100
    edge = 452 if front else width/2+5
    top = edge-radius
    span = np.linspace(-width/2+24 if front else -top,top,13 if front else 17)
    tail = top+np.linspace(0,pi*radius/2+overhang,10)[1:]
    length = np.r_[span,tail] if front else np.r_[-tail[::-1],span,tail]
    s,v = np.meshgrid(length,np.linspace(-1,1,17))
    drop = np.maximum(0,abs(s)-top)
    bend = np.minimum(drop/radius,pi/2)
    fall = np.maximum(0,drop-radius*pi/2)
    ease = (1-cos(bend))*(.22+.78*fall/overhang)
    axis = np.sign(s)*(np.minimum(abs(s),top)+radius*sin(bend)+ease*14)
    across = v*depth/2 + 17*s/edge
    dx,dy = (across,-axis) if front else (axis,across)
    dz = 6-radius*(1-cos(bend))-fall
    xyz = stack([dx+pos[0],dy+(0 if front else pos[1]),dz+pos[2]],2)
    o = mesh(slot,xyz,quads(*s.shape),stack([s,across],2))
    collision(cushion)
    cushion.collision.thickness_outer = .006
    flat = np.flatnonzero(drop==0)
    solve(o,[(range(s.size),.16),(flat,.64)],0,frames=33,gravity=1,
          bending=1.08,relax=.36,subdivide=False)
    cushion.modifiers.clear()
    bvh = BVHTree.FromObject(cushion,bpy.context.evaluated_depsgraph_get())
    for vert in o.data.vertices:
        loc,normal,_,distance = bvh.find_nearest(vert.co)
        gap = (vert.co-loc).dot(normal)
        # Settle the flat run onto the actual cushion crown. Blend out at
        # the turn, leaving enough clearance over the timber rail below it.
        height = vert.co.z*1000-pos[2]
        follow = np.clip((height+radius*.85)/(radius*.78),0,1)
        if front:
            # The rail stands proud of the pad. Bridge it without pulling
            # the descending fabric back into the underside of the seat.
            follow *= np.clip((vert.co.y*1000+392)/70,0,1)
        if distance<.095:
            vert.co += (.005-gap)*normal*(1 if gap<.005 else follow)
    o.data.update()
    smooth = o.modifiers.new('Ease contact transition','SMOOTH')
    smooth.factor = .36
    smooth.iterations = 2
    apply(o)
    cage = coords(o).reshape(*s.shape,3)
    bpy.data.objects.remove(o,do_unlink=True)
    # Sample the settled centre sheet more densely across the folds and at
    # the turn. Catmull-Rom interpolates the contact rows without shrinking.
    def sample(a, q):
        i = np.minimum(q.astype(int),len(a)-2)
        t = (q-i)[:,None,None]
        padded = np.concatenate([2*a[:1]-a[1:2],a,2*a[-1:]-a[-2:-1]])
        p,b,c,d = [padded[i+k] for k in range(4)]
        return b+.5*t*(c-p+t*(2*p-5*b+4*c-d+t*(3*(b-c)+d-p)))

    turn = np.r_[np.linspace(0,4,9),np.linspace(5,9,5)]
    run = np.linspace(0,len(span)-1,15)
    q = np.r_[run,run[-1]+turn[1:]]
    if not front:
        q = np.r_[9-turn[:0:-1],9+q]
    path = sample(cage.transpose(1,0,2),q).transpose(1,0,2)
    sheet = sample(path,np.linspace(0,16,45))
    u,v = np.meshgrid(np.interp(q,np.arange(len(length)),length),np.linspace(-1,1,45))
    def unit(a):
        return a/np.maximum(np.linalg.norm(a,axis=-1,keepdims=True),1e-8)
    def normals(a):
        return unit(np.cross(np.gradient(a,axis=1),np.gradient(a,axis=0)))

    # Four asymmetric rolled folds. The crest leans across its return,
    # fans out at the hem, then gradually unwinds towards the bed centre.
    reach = u if front else abs(u)
    hanging = np.clip((reach-top+100)/(overhang+radius+100),0,1)
    lift = .5+.5*np.tanh((reach-top+180)/210)
    phase = .55*sin(u/185)+.32*sin(u/89)+.41*hanging
    angle = 3.75*pi*v + phase + .72*sin(2*pi*v+u/300)+.48*v*sin(u/85)
    amp = (6+19*lift+20*hanging)*(1+.24*sin(3*pi*v+u/255))
    roll = .5+.5*cos(angle)
    outward = normals(sheet)
    across = unit(np.gradient(sheet,axis=0))
    # Clear the chord between neighbouring support samples at the turn.
    clearance = 1.8 + 3*exp(-((u+top-65)/160)**2) if not front else 1.8
    sheet += outward*(clearance+amp*roll**.89)[:,:,None]
    sheet += across*((.17+.83*lift)*(36*roll+4*sin(angle)))[:,:,None]
    sheet[:,:,2] += hanging**3*(17*sin(1.5*pi*v+.4)+8*cos(angle)-8*v)
    # Recover physical arc length on the finished folds for the texture.
    def arc(axis):
        delta = np.linalg.norm(np.diff(sheet,axis=axis),axis=2)
        return np.cumsum(np.insert(delta,0,0,axis=axis),axis=axis)
    uv = stack([arc(1),arc(0)],2).reshape(-1,2)
    rows,cols = sheet.shape[:2]
    grid = np.arange(rows*cols).reshape(rows,cols)
    edge = np.r_[grid[0,:-1],grid[:-1,-1],grid[-1,:0:-1],grid[:0:-1,0]]
    n = normals(sheet).reshape(-1,3)
    center = sheet.reshape(-1,3)
    tangent = np.roll(center[edge],-1,0)-np.roll(center[edge],1,0)
    radial = unit(np.cross(tangent,n[edge]))
    # Two skins 7 mm apart, connected by a semicircular bound edge.
    m = len(center)
    vertices = [center+3.5*n,center-3.5*n]
    faces = quads(rows,cols)
    faces += (np.array(faces)[:,::-1]+m).tolist()
    rings = [edge]
    for i in (1,2):
        rings.append(2*m+(i-1)*len(edge)+np.arange(len(edge)))
        vertices.append(center[edge]+3.5*(cos(i*pi/3)*n[edge]+sin(i*pi/3)*radial))
    rings.append(edge+m)
    for a,b in zip(rings,rings[1:]):
        faces += stack([a,b,np.roll(b,-1),np.roll(a,-1)],1).tolist()
    cloth = mesh(slot,np.vstack(vertices),faces,np.vstack([uv,uv,uv[edge],uv[edge]]))
    # Give the binding its own 10.5 mm strip of UVs, including the return.
    data = cloth.data
    layer = data.uv_layers.active.data
    for i in range(3):
        offset = 2*(rows-1)*(cols-1)+i*len(edge)
        for j,idx in enumerate(edge):
            nxt = edge[(j+1)%len(edge)]
            a,b = uv[idx],uv[nxt]
            normal = unit((b-a)[[1,0]]*[1,-1])
            for loop,point,k in zip(data.polygons[offset+j].loop_indices,(a,a,b,b),(i,i+1,i+1,i)):
                layer[loop].uv = (point+normal*k*3.5)/material(slot)['repeat_mm']
    cloth['cloth'] = True


def curtain(x,y):
    u,v = np.meshgrid(np.linspace(-1,1,25),np.linspace(0,1,24))
    waist = exp(-((v-.31)/.14)**2)
    a = x+u*(172-132*waist)+np.sign(x)*(96*waist-75)
    b = y+(39-29*waist)*sin(16*u+1.6*v)+20*cos(6*v)
    c = 378+v*1510+13*sin(13*u)*(1-v)
    o = mesh('curtain',stack([a,b,c],2),quads(24,25),stack([u*230,v*1425],2))
    form = collision(box(None,(x,y,310),(390,280,88),12))
    solve(o,[(range(25*7,25*8),.98),(range(25*23,25*24),1)],0,[form],24,1,subdivide=False,bending=.94,relax=.32)
    tube('trim',[(x+np.sign(x)*21+52*cos(t),y+27*sin(t),820)
         for t in np.arange(24)*pi/12],5,6,True)


def lounge():
    solo, day = kind=='club', kind=='chaise'
    n = 1 if solo or day else 3 if kind=='sofa' else 2
    w = 800 if solo else 1780 if day else 710*n+215
    d = 765 if solo else 870
    x,y = w/2-48,d/2-46
    if song:
        legs(x-15,y-10,302,24)
        box('frame',(0,0,308),(w,d,53),6)
        box('base',(0,0,272),(w-31,d-34,25),4)
        box('panel',(0,0,331),(w-42,d-42,15))
        height = 790 if solo else 668
        if not solo:
            for i in signs:
                disc('trim',i*x,-y+48,height-108,16,13,n=24)
        fret(0,y,(height+340)/2,2*x,height-340,2 if solo else 5)
        for i in signs:
            tube('frame',[(i*x,-y+38,height-79),(i*x,y,height-79)],18,20)
            for j in [-1,0,1]:
                b = (y-48)*j
                tube('frame',[(i*x,b,317),(i*x,b,height-79)],14,16)
            for j in signs:
                box('frame',(i*x,j*(y-48)/2,height-164),(17,y-48,14))
        pad = panel('seat',(0,-11,386),(w-105,d-97,118),'seat',budget=6400)
        if not solo:
            for i in signs:
                bolster(i*(x-127),5,524,d-156,105,'pillow' if i<0 else 'cushion')
            panel('back',(-w*.21,215,565),(435,346,163),'loose',1.12,-.17,.12)
            drape('blanket',(w*.106,34,448),d-156,454,171,pad,True)
        else:
            panel('back',(0,221,556),(486,344,153),'loose',1.19,.02,-.06,budget=3920)
        return
    if bau and solo:
        legs(x-12,y-12,332)
        for i in signs:
            u = i*x
            tube('frame',[(u,-y,289),(u,-y,621),(u,y,621),(u,y,286)],14,16,smooth=3)
            tube('frame',[(u,y,312),(u,y+63,793)],14,18)
            panel('back',(u,0,593),(d-61,111,34),'seat',1.5,i*pi/2,budget=1480)
        for z in (318,784):
            tube('frame',[(-x,y+(z-312)*.13,z),(x,y+(z-312)*.13,z)],14,18)
        for j in signs:
            tube('frame',[(-x,j*y,312),(x,j*y,312)],14,18)
        for a in np.linspace(-x+48,x-48,6):
            box('base',(a,0,317),(78,2*y,13),4)
        panel('seat',(0,-22,374),(w-127,d-79,135),budget=4200)
        panel('back',(0,y+14,668),(w-75,266,92),'seat',1.42,budget=3300)
        return
    if bau:
        legs(x-18,y-15,232)
        box('base',(0,0,219),(w-66,d-67,69),10)
        for i in signs:
            if day:
                continue
            u = i*(x+76)
            for j in signs:
                tube('frame',[(u,j*y,219),(i*(x-48),j*y,219)],15,18)
            tube('frame',[(u,-y,201),(u,-y,588),(u,y,588),(u,y,201)],15,18,smooth=3)
            tube('frame',[(u,y,212),(u,y+54,738)],14,16)
            disc('frame',u,-y,220,18,36,n=16)
        for z in ([] if day else [344,547,728]):
            tube('frame',[(-x-76,y+(z-212)*.1,z),(x+76,y+(z-212)*.1,z)],14,18)
        if day:
            for i in range(17):
                box('back',((i-8)*94,0,262),(60,d-80,11),3,2)
            panel('seat',(0,0,353),(w-127,d-89,206),buttons=6,budget=10600)
            bolster(-x+186,0,545,d-140,108,'pillow')
            return
    else:
        legs(x*.65 if cream else x-84,y*.59 if cream else y-83,123 if cream else 167,33)
        if cream:
            disc('frame',0,0,120,w*.418,83,d/w,64)
            panel('seat',(0,0,210),(w-80,d-12,240),'cloud',budget=2700)
        else:
            box('frame',(0,0,174),(w-96,d-90,73),9)
    margin = 128 if bau else 186 if cream else 164
    usable = w-margin*2
    for j in range(n):
        a = usable*((j+.5)/n-.5)
        panel('seat',(a,-74,346+rng.uniform(-5,5)),
              (usable/n+24,d-145,248 if cream else 224 if bau else 275),
              'cloud' if cream else 'seat',budget=3650 if not day else 6100,
              buttons=3 if bau else 0)
    if cream and kind=='sofa_duo':
        skirt(w,d)
    if cream or (modern and solo):
        panel('back',(0,y-126,536),(w-100,655,278),'shell',1.39,
              channels=(0 if modern else 4) if solo else 3 if not day else 2,budget=5200 if solo else 7200)
    else:
        for j in range(n):
            a = usable*((j+.5)/n-.5)
            panel('back',(a,y-85,550),(usable/n+36,512 if not day else 420,216),
                  'seat',1.39,twist=rng.uniform(-.024,.024),buttons=3 if bau else 0,
                  budget=3100 if not day else 5400)
    for i in signs:
        if day and i==1:
            continue
        panel('back',(i*(w/2-margin*.55),0,438),(d-108,415 if bau else 517,margin*1.44),
              'arm',1.54,i*pi/2,budget=2440,channels=0)
    if not solo:
        for i in signs:
            if day and i==1:
                continue
            panel('pillow' if i<0 else 'cushion',(i*(usable/2-159),32,608),
                  (391,387 if i<0 else 354,184),'loose',1.14,-i*.31,i*.16,budget=2770)


def bed():
    single = kind=='bed_single'
    w = 1040 if single else 1820
    x = w/2-21
    legs(x-62,922,223,39)
    box('frame',(0,0,240),(w,2090,125),8)
    if song:
        box('panel',(0,992,390),(w-51,37,114),4)
        if single:
            for i in signs:
                disc('trim',i*x,996,989,27,19,n=24)
        fret(0,983,652,w-48,681,3 if single else 5)
        for i in signs:
            for j in signs:
                tube('frame',[(i*x,j*996,0),(i*x,j*996,1940 if not single else 1010 if j>0 else 482)],24,16)
            if not single:
                box('frame',(i*x,0,1905),(55,2082,69))
                box('frame',(0,i*996,1905),(w+35,55,69))
                box('frame',(0,i*996,1797),(w,32,26))
                for j in range(-6,7):
                    box('frame',(j*126,i*996,1835),(14,19,87),2,1)
                curtain(i*x,-1061)
    else:
        if bau:
            tube('frame',[(-x,1018,242),(-x,1018,1030),(x,1018,1030),(x,1018,242)],21,18,smooth=3)
        panel('back',(0,963,672),(w+45,904 if cream else 746,215 if cream else 145),
              'petal' if cream else 'seat',1.51,budget=5820,
              channels=(5 if single else 9) if cream else 0,buttons=4 if bau else 0)
    panel('mattress',(0,0,390),(w-45,1950,219),budget=3650)
    for i in ([0] if single else signs):
        panel('cushion',(i*w*.234,671,628),(w*.435 if not single else 762,491,225),
              'loose',.76+.1*i,.045*i,-.043*i,budget=2950)
        panel('pillow',(i*w*.197+34,409,609),(563,379,190),'loose',.85+.1*i,-.09*i,.085*i,budget=2440)
    quilt = panel('cushion',(0,-392,530),(w+64,1411,215),'quilt',budget=6160)
    panel('mattress',(0,160,616),(w+45,314,104),'loose',.08,.024,budget=2880)
    drape('blanket',(0,-655,639),w+64,497,285,quilt)


def chair():
    if bau:
        for i in signs:
            x = 223*i
            tube('frame',[(x,204,14),(x,-209,14),(x,-209,418),(x,196,418),
                          (x,244,823)],14,20,smooth=3)
            disc('frame',x,208,553,16,35,n=20)
        tube('frame',[(-223,204,14),(223,204,14)],14,20)
        box('back',(0,224,714),(440,18,188),8)
        for i in signs:
            box('wood',(0,224,712+i*93),(478,37,32),9)
            box('wood',(i*224,224,712),(31,37,196),9)
    else:
        legs(193,184,420,21)
        for i in signs:
            tube('frame',[(i*193,184,397),(i*193,222,991 if song else 736)],17,20)
        if song:
            tube('frame',[(-302,206,987),(-249,218,973),(-82,229,1027),(82,229,1027),
                          (249,218,973),(302,206,987)],22,22,smooth=3)
            box('back',(0,199,1001),(159,25,27),5)
            # Bent central splat, eased away at the shoulder.
            rows = []
            for t in np.linspace(0,1,25):
                z = 423+590*t
                y = 178+41*t-28*sin(2*pi*t)
                r = 59-17*sin(pi*t)
                rows += [(-r,y-13,z),(r,y-13,z),(r,y+13,z),(-r,y+13,z)]
            bevel(mesh('panel',rows,quads(25,4,True)+[(3,2,1,0),(96,97,98,99)]),4)
            for i in signs:
                tube('frame',[(i*195,-155,417),(i*195,-155,684)],15,18)
                tube('frame',[(i*194,-211,686),(i*194,-112,675),(i*194,211,746)],17,20,smooth=3)
                disc('trim',i*195,-155,652,16,9,n=20)
        elif cream:
            panel('back',(0,185,663),(501,465,134),'petal',1.45,channels=5,budget=4750)
        else:
            tube('frame',[(x,247-25*(x/245)**2,730) for x in np.linspace(-245,245,28)],21,20)
            panel('back',(0,189,724),(509,204,95),'petal',1.44,budget=2830)
    box('frame',(0,0,416),(464,446,31),8)
    panel('seat',(0,-6,463),(476,465,88),'cloud' if cream else 'seat',budget=4850)


def stool():
    if kind=='bench':
        legs(574,154,292,26)
        box('frame',(0,0,312),(1310,410,66),7)
        panel('seat',(0,0,391),(1330,429,135),'seat',channels=6 if cream else 0,
              buttons=5 if bau else 0,budget=9500)
        return
    tall = kind=='stool_bar'
    r,h = (194,740) if tall else (221,450)
    if cream and not tall:
        # A single continuous upholstered drum over a recessed timber plinth.
        disc('trim',0,0,10,171,20)
        disc('frame',0,0,25,181,23)
        profile = [(158,21),(182,25),(198,34),(209,49),(216,73),
                   (220,111),(222,197),(221,277),(218,330),(211,367),
                   (202,390),(187,409),(163,425),(128,437),(80,444),(32,447)]
        turn('seat',0,0,profile,112)
        for t in np.arange(6)*pi/3+.19:
            tube('seat',[(a*cos(t),a*sin(t),z) for a,z in profile[1:12]],1.3,6)
        tube('seat',[(187*cos(t),187*sin(t),409) for t in np.arange(112)*pi/56],1.4,6,True)
        return
    legs(.53*r,.53*r,h-114,19)
    disc('frame',0,0,h-116,r-21,37,n=56)
    for z in ([239,h-99] if tall else [h-99]):
        tube('trim',[(r*.87*cos(t),r*.87*sin(t),z) for t in np.arange(48)*pi/24],9,10,True)
    panel('seat',(0,0,h-53),(r*2,r*2,148),'drum',budget=5070)


def shade(cx,z):
    n = 152 if cream else 96
    t = np.arange(n)*2*pi/n
    rows,uv = [],[]
    for k in range(9):
        f = k/8
        radius = (237 if cream else 202)*(1-.37*f)
        r = radius*(1+.053*cos(38*t) if cream else 1+.018*cos(24*t))
        if song:
            r = 143/(abs(cos(t))**6+abs(sin(t))**6)**(1/6)
        rows += list(zip(cx+r*cos(t),r*sin(t),np.full(n,z+308*(f-.5))))
        uv += [(a*182,f*308) for a in t]
    ob = mesh('shade',rows,quads(9,n,True),uv)
    last = collision(disc(None,cx,0,z-186,159,23))
    solve(ob,[(range(n),1),(range(8*n,9*n),1)],0,[last],20,.64,subdivide=False,bending=.16)
    for j in (0,8):
        tube('frame' if song else 'trim',coords(ob)[n*j:n*(j+1):2],5,8,True)
    if song:
        for i in signs:
            for j in signs:
                tube('frame',[(cx+122*i,122*j,z-154),(cx+122*i,122*j,z+154)],8)
    for i in signs:
        tube('trim',[(cx,0,z),(cx+125*i,0,z+154)],4)


def lamp():
    arc = kind=='lamp_arc'
    x,z = (229,1320) if arc else (0,1504)
    disc('base',-x,0,20,182,40)
    disc('trim',-x,0,45,137,12)
    if arc:
        tube('frame',[(-x,0,46),(-x,0,1560),(x,0,1604),(x,0,z+121)],14,20,smooth=4)
    else:
        tube('frame',[(0,0,48),(0,0,z)],16,24,end=11)
    disc('trim',x,0,z+150 if arc else z-151,33,49,n=28)
    if bau:
        turn('shade',x,0,[(167*cos(t),z+167*sin(t)) for t in np.linspace(-1.53,1.53,28)],48)
        disc('panel',x,0,z+(114 if arc else -114),122,38)
    else:
        shade(x,z)


def mirror(z,r,h,y):
    for slot,dy,size,thick in [('frame',0,1,44),('glass',-22,.947,12)]:
        o = disc(slot,0,0,0,r*size,thick,h/r,80)
        apply(o)
        o.data.transform(Matrix.Translation(Vector((0,y+dy,z))*.001) @ Matrix.Rotation(pi/2,4,'X'))
    tube('trim',[(r*.96*cos(t),y-30,z+h*.96*sin(t)) for t in np.arange(72)*pi/36],7,9,True)


def top(w,d,h,round_top):
    # Ice-plate moulding, undercut stone and hand-finished pebble outlines.
    n = 112
    t = np.arange(n)*2*pi/n
    profile = [(-49,24),(-43,12),(-33,9),(-30,12),(-22,7),(-10,0),(-3,0),(0,4)] if song else [
        (-37,31),(-32,24),(-13,1),(-5,0),(0,5)] if modern else [
        (-54,28),(-52,16),(-44,6),(-31,0),(-16,1),(-6,7),(0,21)] if cream else [
        (-34,6),(-30,1),(-5,0),(0,6)]
    rows = []
    for dz,inset in profile:
        a,b = w/2-inset,d/2-inset
        if round_top:
            k = 1+.067*sin(3*t)+.044*cos(2*t) if cream and kind=='coffee' else 1
            rows.extend(zip(a*k*cos(t),b*k*sin(t),np.full(n,h+dz)))
        else:
            radius = 37 if cream else 12 if modern else 8
            for j,(i,l) in enumerate([(1,1),(-1,1),(-1,-1),(1,-1)]):
                arc = np.linspace(j*pi/2,(j+1)*pi/2,n//4)
                rows.extend(zip(i*(a-radius)+radius*cos(arc),l*(b-radius)+radius*sin(arc),np.full(n//4,h+dz)))
    mesh('top',rows,quads(len(profile),n,True)+[list(reversed(range(n))),list(range(len(rows)-n,len(rows)))])
    return h+profile[0][0]


def table():
    w,d,h = row['w'],row['d'],row['h']
    if kind=='vanity':
        h = 752
    if kind=='console' and song:
        h = 838
    circle = kind.endswith('round') or kind=='table_side'
    oval = cream and kind in ('coffee','table_small','console')
    k = top(w,d,h,circle or oval)
    if circle or oval:
        for i in (signs if w/d>1.65 else [0]):
            x,r = i*w*.255,d*.31
            if cream:
                turn('panel',x,0,[(r,0),(r,22),(.91*r,39),(.78*r,53),(.68*r,k*.68),
                                  (.69*r,k-59),(.96*r,k-23),(r,k)],128,ripple=.043)
                disc('trim',x,0,24,r*1.023,14)
            elif song:
                for a in np.arange(4)*pi/2:
                    tube('frame',[(x+rr*cos(a),rr*sin(a),z) for rr,z in
                         [(r,8),(.8*r,41),(.71*r,k*.54),(r,k-50),(r,k)]],18,16,smooth=2)
                for z in [63,k-22]:
                    disc('frame',x,0,z,r*1.06,31)
                disc('trim',x,0,k-5,r*1.12,11)
            elif bau and kind=='table_side':
                for z in [15,k-13]:
                    tube('frame',[(x+.46*d*cos(t),.46*d*sin(t),z) for t in np.linspace(-1.02,4.13,58)],13,16)
                tube('frame',[(x,.46*d,12),(x,.46*d,k+85)],15,20)
                disc('base',x,.46*d,k*.48,18,k*.51,n=24)
                disc('trim',x,.46*d,k*.76,21,21,n=20)
            else:
                disc('base',x,0,16,r,32)
                turn('frame',x,0,[(r*.74,31),(r*.69,41),(r*.54 if modern else 27,69),
                    (r*.43 if modern else 27,k-47),(r*.7,k-21),(r*.72,k)],56)
                disc('trim',x,0,k-8,r*.78,16)
    else:
        x,y = w/2-81,d/2-57
        legs(x,y,k,35 if kind=='table' else 26)
        if modern:
            for j in signs:
                box('base',(j*x,0,k-19),(38,2*y,38),4,4)
        for i in signs:
            if song:
                box('frame',(0,i*y,k-38),(2*x+58,33,70),4)
                box('panel',(0,i*y,k-72),(2*x-45,41,12),3)
                for j in signs:
                    tube('frame',[(j*(x-125),i*y,k-62),(j*x,i*y,k-151)],14,16)
                if kind=='console':
                    box('frame',(i*(w/2-19),0,h+15),(39,d,48),7)
            else:
                box('base',(0,i*y,k-19),(w-134,37,38),4)
                if cream:
                    box('case',(i*x,0,k-38),(58,d-98,69),7)
        if kind in ('desk','vanity'):
            for i in signs:
                a = i*w*.181
                box('case',(a,0,k-57),(w*.36, d-91,112),5)
                box('panel',(a,37-d/2,k-57),(w*.349,28,93),4)
                tube('handles',[(a-49,38-d/2,k-57),(a-49,2-d/2,k-57),
                     (a+49,2-d/2,k-57),(a+49,38-d/2,k-57)],7,10,smooth=2)
            if kind=='vanity':
                for i in signs:
                    tube('trim',[(135*i,184,h),(135*i,184,h+393)],11,18)
                mirror(h+382,297,297,163)
def skirt(w,d):
    n = 216
    t = np.arange(n)*2*pi/n
    rows,uv = [],[]
    for j in range(8):
        f = j/7
        k = (abs(cos(t))**4+abs(sin(t))**4)**(-.25)
        flare = (1-f)*(27+18*cos(48*t+sin(5*t)))
        rows.extend(zip((w/2-92+flare)*k*cos(t),(d/2-38+flare)*k*sin(t),
                        32+192*f+7*sin(26*t)*(1-f)))
        uv.extend(zip(t*612,np.full(n,192*f)))
    ob = mesh('seat',rows,quads(8,n,True),uv)
    form = collision(disc(None,0,0,101,w*.39,120,d/w))
    solve(ob,[(range(7*n,8*n),1)],0,[form],20,.5,subdivide=False,bending=.8)
    tube('seat',coords(ob)[:n],3,5,True)
def cabinet():
    w,d,h = row['w'],row['d']-36,row['h']
    cols,rows = dict(night=(1,2),wardrobe=(3,1),dresser=(3 if song else 1,4),
                     cabinet=(4,1),tvunit=(4,1))[kind]
    bottom = 108 if h<600 else 159
    legs(w/2-59,d/2-48,bottom+17)
    box('case',(0,0,(h+bottom)/2),(w-22,d-25,h-bottom-31),9,4)
    top(w,d,h,False)
    a,b = (w-48)/cols,(h-bottom-73)/rows
    for j in range(rows):
        for i in range(cols):
            x,z = (i-(cols-1)/2)*a,bottom+20+(j+.5)*b
            y = -d/2
            slot = ['panel','top','accent'][(i+j)%3] if bau else 'panel'
            box(slot,(x,y,z),(a-6,34,b-6),6,3)
            if cream or song:
                for k in signs:
                    box('frame' if song else 'case',(x+k*(a/2-22),y-19,z),(12,12,b-36),3,2)
                    box('frame' if song else 'case',(x,y-19,z+k*(b/2-22)),(a-42,12,12),3,2)
                if cream and kind in ('night','tvunit'):
                    for u in np.linspace(-a/2+48,a/2-48,15):
                        tube('case',[(x+u,y-17,z-b/2+31),(x+u,y-17,z+b/2-31)],7,10)
            if modern:
                box('base',(x,y-19,z+b/2-16),(a-17,14,13),3)
            else:
                u = x+((1 if i%2==0 else -1)*(a/2-62) if rows==1 else 0)
                tube('handles',[(u,y-15,z),(u,y-48,z)],9,16,end=15)
                if song:
                    tube('handles',[(u+19*cos(t),y-48,z-16+19*sin(t))
                         for t in np.arange(20)*pi/10],4,8,True)
                else:
                    tube('handles',[(u,y-43,z),(u,y-54,z)],18,24,end=16)


def shelf():
    low = kind=='shelf_low'
    w,h,n = (1290,860,2) if low else (1050,1860,5)
    for i in signs:
        for j in signs:
            tube('frame',[(i*(w/2-25),j*152,0),(i*(w/2-25),j*152,h)],17,24)
            disc('frame',i*(w/2-25),j*152,53,21,30,n=20)
        if cream:
            tube('frame',[(w*.48*cos(t),152*i,h+243*sin(t))
                 for t in np.linspace(0,pi,42)],22,18)
    b = (h-116)/n
    for i in range(n+1):
        z = 91+i*b
        box('shelf',(0,0,z),(w,352,37),6,4)
        if i<n:
            x = w*.171*(-1)**i
            box('panel' if bau else 'frame',(x,0,z+b/2),(29,319,b-28),5)
            if song:
                box('frame',(0,0,z+b/2),(2*abs(x),313,23),4)
                box('frame',(-x,0,z+b*.74),(17,310,b*.46),4)
            if bau and i%2==0:
                box('accent' if i==2 else 'base',(-w*.331,151,z+b/2),(w*.299,21,b-36),4)


def screen():
    for i in [-1,0,1]:
        x,h = i*502,1490 if cream else 1722
        for j in signs:
            box('frame',(x+j*238,0,h/2),(23,43,h),4,2)
            box('frame',(x+j*213,0,25),(61,360,50),6)
            box('frame',(x,0,93 if j<0 else h-14),(489,44,27),4,2)
        if song:
            fret(x,0,898,449,1577,3)
            for j in range(1,5):
                box('frame',(x,0,100+j*316),(461,31,19),3,2)
        elif modern:
            for j in range(11):
                box('frame',(x+(j-5)*41,0,893),(22,49,1591),4,2)
        else:
            slot = ['panel','accent','shade'][i+1]
            box(slot,(x,0,h/2+41),(455,29,h-111),8)
            if cream:
                arch = [(x+238*cos(t),0,h-17+247*sin(t)) for t in np.linspace(0,pi,41)]
                tube('frame',arch,14,16)
                mesh(slot,arch,[list(range(41))])
        for j in (232,h-187):
            disc('trim',x+246,0,j,12,71,n=16)


def other():
    if kind in ('night','wardrobe','dresser','cabinet','tvunit'):
        cabinet()
    elif kind.startswith('shelf'):
        shelf()
    elif kind=='screen':
        screen()
    elif kind=='mirror':
        mirror(936,296,772,0)
        for i in signs:
            box('base',(i*321,0,24),(71,412,48),8)
            tube('frame',[(i*321,0,29),(i*321,0,1124)],19,24)
            tube('trim',[(i*271,0,952),(i*355,0,952)],13,22)
        box('frame',(0,0,118),(649,42,38),5)
        if song:
            box('panel',(0,0,1704),(558,31,24),4)
            fret(0,0,1799,526,151,3)
    elif kind=='rack':
        if song:
            for i in signs:
                box('base',(i*492,0,34),(91,462,68),7)
                tube('frame',[(i*492,0,36),(i*492,0,1585)],26,26)
                disc('trim',i*492,0,1544,28,22,n=24)
            box('panel',(0,0,190),(1013,38,29),4)
            fret(0,0,399,972,387,5)
            tube('frame',[(-642,0,1614),(-532,0,1577),(532,0,1577),(642,0,1614)],24,20,smooth=3)
        else:
            disc('base',0,0,21,234,42)
            tube('frame',[(0,0,37),(0,0,1755)],32,30,end=19)
            for j in range(7):
                t,z = j*2*pi/7,1523-j*79
                x,y = 211*cos(t),211*sin(t)
                tube('frame',[(0,0,z),(x*.7,y*.7,z+44),(x,y,z+153)],13,14,smooth=2)
                turn(['panel','accent','base'][j%3] if bau else 'trim',x,y,
                     [(31*cos(a),z+159+31*sin(a)) for a in np.linspace(-1.53,1.53,13)],20)
    else:
        raise KeyError(kind)


only = sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else []
for row in pieces:
    key = row['id']
    if only and key not in only:
        continue
    for ob in list(scene.objects):
        bpy.data.objects.remove(ob,do_unlink=True)
    bpy.data.orphans_purge(do_recursive=True)
    kind, style = key.rsplit('_',1)
    bau, cream, modern, song = [style==s for s in ('bau','creme','line','ming')]
    mats = {}
    rng = np.random.default_rng(zlib.crc32(key.encode()))
    if kind.startswith('bed'):
        bed()
    elif kind in ('club','sofa','sofa_duo','chaise'):
        lounge()
    elif kind=='chair':
        chair()
    elif kind in ('stool','stool_bar','bench'):
        stool()
    elif kind.startswith('lamp'):
        lamp()
    elif kind in ('coffee','coffee_round','table_side','table','table_round','table_small',
                  'desk','console','table_bar','vanity'):
        table()
    else:
        other()
    finish(row)
