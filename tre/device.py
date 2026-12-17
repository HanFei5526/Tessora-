# SPDX-License-Identifier: GPL-3.0-or-later
import bpy
import sys
import json

def select_device(backend):
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    if backend == 'CPU':
        return ['CPU']
    if backend == 'EEVEE':
        scene.render.engine = 'BLENDER_EEVEE_NEXT'
        scene.eevee.taa_render_samples = 4
        return ['EEVEE']
    prefs = bpy.context.preferences.addons['cycles'].preferences
    prefs.compute_device_type = backend
    prefs.refresh_devices()
    for device in prefs.devices:
        device.use = device.type == backend
    names = [d.name for d in prefs.devices if d.use]
    if not names:
        raise RuntimeError('No device ' + backend)
    scene.cycles.device = 'GPU'
    return names

if __name__ == '__main__':
    names = select_device(sys.argv[-1])
    s = bpy.context.scene
    s.render.resolution_percentage = 5
    s.cycles.samples = 2
    s.cycles.use_denoising = False
    if 'FINISHED' not in bpy.ops.render.render():
        raise RuntimeError('probe failed')
    print('TRE_OK',json.dumps(names))
