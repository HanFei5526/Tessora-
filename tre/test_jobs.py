import json, time, os, sys
from pathlib import Path
from urllib.request import Request,urlopen

host = sys.argv[1] if len(sys.argv)>1 else 'http://127.0.0.1:5627'
def api(path,body=None,method=None,raw=False):
    req=Request(host+'/tre/'+path,None if body is None else json.dumps(body).encode(),{'X-TRE':'1'},method=method)
    with urlopen(req,timeout=120) as res:
        data=res.read()
    return data if raw else json.loads(data)
def wait(j,expected):
    while True:
        j=api(j['id'])
        if j['state'] in ('FAILED','CANCELLED','COMPLETED'):
            print(j['state'],j['device'] if 'device' in j else '-',j.get('notice'),j.get('error'),flush=True)
            assert j['state']==expected,j['log'][-900:]
            return j
        time.sleep(.6)
root=Path(os.environ['LOCALAPPDATA'])/'Tessora/TRE/jobs'
source=Path(sys.argv[2]) if len(sys.argv)>2 else max(
    (p.parent/'job.json' for p in root.glob('*/state.json')
     if json.loads(p.read_text('utf8')).get('project',{}).get('name')=='review'),
    key=lambda p:p.stat().st_mtime)
data=json.loads(source.read_text('utf8'))
data['project']={'id':'app-007-test','name':'TRE test'}
s=data['settings']
s.pop('taa',None)
s.update(width=320,height=180,samples=128,engine='CYCLES',transparent=False,device='CPU')
j=api('jobs',data)
s.update(device='AUTO',samples=4,format='JPEG')
gpu=api('jobs',data)
assert gpu['state']=='QUEUED'
while api(j['id'])['state'] in ('QUEUED','PREPARING'): time.sleep(.3)
api(j['id']+'/cancel',{})
wait(j,'CANCELLED')
g=wait(gpu,'COMPLETED')
assert api(g['id']+'/export',raw=True).startswith(b'\xff\xd8')
s.update(device='HIP',format='OPEN_EXR',transparent=True)
fallback=wait(api('jobs',data),'COMPLETED')
assert api(fallback['id']+'/export',raw=True).startswith(b'v/1\x01')
s.pop('samples')
s.update(engine='EEVEE',format='PNG',taa=4,transparent=False)
ee=wait(api('jobs',data),'COMPLETED')
assert api(ee['id']+'/image',raw=True).startswith(b'\x89PNG')
s.update(engine='CYCLES',device='CPU',samples=4)
data['meshes'][0]['indices'][0]=-1
bad=wait(api('jobs',data),'FAILED')
assert 'ValueError' in bad['log']
retry=api(g['id']+'/retry',{})
wait(retry,'COMPLETED')
api(retry['id'],method='DELETE')
assert not any(j['id']==retry['id'] for j in api('jobs'))
print('PASS')
