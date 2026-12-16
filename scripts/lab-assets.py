"""Check the pinned COLOR-002 assets offline. --restore fetches missing files only."""
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from subprocess import check_output
from sys import argv
from zipfile import ZipFile
import json

root = Path('apps/web/public/lab')
records = json.loads((root / 'sources.json').read_text())
def download(url):
    return check_output(['curl.exe', '-fsSL', '--max-time', '90', url])

for asset, record in records.items():
    archive = None
    for name, expected in record['files'].items():
        path = root / name
        if not path.exists() and '--restore' in argv:
            if name.endswith('.hdr'):
                data = download('https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/' + name)
            else:
                if archive is None:
                    archive = ZipFile(BytesIO(download('https://ambientcg.com/get?file=' + asset + '_1K-JPG.zip')))
                data = archive.read(name)
            if sha256(data).hexdigest() != expected:
                raise ValueError('Source has changed: ' + name)
            path.write_bytes(data)
        if sha256(path.read_bytes()).hexdigest() != expected:
            raise ValueError(name)
    print(asset, 'OK')
