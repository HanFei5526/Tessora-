"""Validate the staged Blender output, then install it as a complete collection."""
import json
import struct
from pathlib import Path

root = Path('apps/web')
work = Path('dist/atelier')
manifest = root/'src/furniture-pieces.json'
pieces = json.loads(manifest.read_text('utf8'))
names = {
    'club_ming':'宋式折背玫瑰椅', 'chair_ming':'宋式官帽禅椅', 'sofa_ming':'藤心矮围罗汉榻',
    'sofa_duo_ming':'素围双人榻', 'bed_ming':'素纱架子床', 'rack_ming':'宋式衣架',
    'desk_ming':'冰盘沿平头画案', 'console_ming':'翘头香案', 'coffee_creme':'卵石双柱几',
    'sofa_duo_creme':'褶裙双人座', 'chaise_bau':'拉扣皮日床', 'club_line':'纵褶休闲椅',
    'bed_creme':'分瓣软包床', 'table_side_bau':'黄盘弯管边几'
}


def prepare(row):
    key = row['id']
    data = (work/(key+'.glb')).read_bytes()
    magic,version,length,size,chunk = struct.unpack_from('<4sIIII',data)
    assert (magic,version,length,chunk)==(b'glTF',2,len(data),0x4E4F534A)
    doc = json.loads(data[20:20+size])
    materials = doc['materials']
    names_in_file = [m['name'] for m in materials]
    # Saved colour bindings use the numeric glTF material index. Append new slots.
    slots = list(dict.fromkeys(row['slots']+names_in_file))
    assert set(slots)==set(names_in_file) and len(slots)==len(materials), key
    assert all(name.startswith(key+'__') for name in slots)
    doc['materials'] = [materials[names_in_file.index(name)] for name in slots]
    triangles = 0
    for mesh in doc['meshes']:
        for p in mesh['primitives']:
            p['material'] = slots.index(names_in_file[p['material']])
            assert {'POSITION','NORMAL','TEXCOORD_0'} <= p['attributes'].keys()
            triangles += doc['accessors'][p['indices']]['count']//3
    kind = key.rsplit('_',1)[0]
    if kind.startswith(('sofa','bed','chaise')):
        assert 15000<=triangles<=48000,key
    elif kind in ('club','chair','stool','stool_bar','bench'):
        assert 6000<=triangles<=22000,key
    else:
        assert 2000<=triangles<=16000,key
    for mat in materials:
        pbr = mat['pbrMetallicRoughness']
        if 'baseColorTexture' in pbr:
            assert 'normalTexture' in mat and 'metallicRoughnessTexture' in pbr
    for image in doc.get('images',[]):
        assert 'bufferView' in image
    row.update(slots=slots,triangles=triangles,name=names.get(key,row['name']))
    encoded = json.dumps(doc,separators=(',',':')).encode()
    encoded += b' '*(-len(encoded)%4)
    binary = data[20+size:]
    return struct.pack('<4sIIII',magic,version,20+len(encoded)+len(binary),len(encoded),chunk)+encoded+binary


files = {row['id']:prepare(row) for row in pieces}
assert len(files)==128
for key,data in files.items():
    dest = root/'public/furniture'/(key+'.glb')
    if not dest.exists() or dest.read_bytes() != data:
        pending = work/(key+'.pending')
        pending.write_bytes(data)
        pending.replace(dest)
manifest.write_text('[\n'+',\n'.join('  '+json.dumps(row,ensure_ascii=False,separators=(',',':'))
                                    for row in pieces)+'\n]\n',encoding='utf8')
print('Installed',len(files),'models,',sum(map(len,files.values())),'bytes')
