"""Run from repository root with a freshly built portable package and port 5628 free."""
import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.request import Request, urlopen
from urllib.error import HTTPError
from contextlib import contextmanager

bundle = Path('dist/Tessora-TRE').resolve()
host = 'http://127.0.0.1:5628/'

def request(path):
    return urlopen(Request(host+'tre/'+path,headers={'X-TRE':'1'}),timeout=10)

@contextmanager
def serve(home):
    env = {**os.environ,'LOCALAPPDATA':home,'PATH':os.environ['SystemRoot']+'\\System32',
           'HTTPS_PROXY':'http://127.0.0.1:1', 'NO_PROXY':'127.0.0.1'}
    proc = subprocess.Popen([str(bundle/'node.exe'),'tre/host.mjs'],cwd=bundle,env=env)
    try:
        time.sleep(1)
        assert proc.poll() is None
        assert urlopen(host).status==200
        yield
    finally:
        proc.terminate()
        proc.wait()

with tempfile.TemporaryDirectory(dir='dist',prefix='tre-test-') as temp:
    home=str(Path(temp).resolve())
    with serve(home):
        for headers in [{},{'Origin':'https://invalid.example','X-TRE':'1'}]:
            try:
                urlopen(Request(host+'tre/jobs',headers=headers))
                raise AssertionError('origin accepted')
            except HTTPError as exc:
                assert exc.code==403
        assert not json.load(request('jobs'))
        subprocess.run([sys.executable,'tests/e2e/tre.py',host],check=True)
        job=json.load(request('jobs'))[0]
        assert job['state']=='COMPLETED'
        folder=Path(home)/'Tessora/TRE/jobs'/job['id']
        assert (folder/'result.png').read_bytes()==Path('evidence/tre/render.png').read_bytes()
        print('COLD_START',job['device'],job['end']-job['start'],flush=True)
    with serve(home):
        assert json.load(request('jobs'))[0]['id']==job['id']
        assert request(job['id']+'/thumb').read()[:4]==b'\x89PNG'
        retry=json.load(urlopen(Request(host+'tre/'+job['id']+'/retry',data=b'',headers={'X-TRE':'1'})))
        for _ in range(240):
            current=json.load(request(retry['id']))
            if current['state'] in ('COMPLETED','FAILED'):
                break
            time.sleep(1)
        assert current['state']=='COMPLETED',current
        print('RESTART_OK',current['device'],current['end']-current['start'],flush=True)
