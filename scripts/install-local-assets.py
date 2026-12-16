import argparse,hashlib,json,zipfile
from pathlib import Path
parser=argparse.ArgumentParser()
parser.add_argument('materials',type=Path)
parser.add_argument('furniture',type=Path)
args=parser.parse_args()
root=Path(__file__).resolve().parents[1]
destination=root/'apps/web/public/local'
lock=json.loads((root/'scripts/local-assets-lock.json').read_text())
files={x['path']:x for x in lock}
for archive,prefix,target in [
 (args.materials,'Tessora_COLOR_003_Starter/assets/','materials/'),
 (args.furniture,'Tessora_Furniture_3D/','furniture/')]:
 with zipfile.ZipFile(archive) as z:
  for member in z.infolist():
   if not member.filename.startswith(prefix) or member.is_dir():continue
   relative=target+member.filename[len(prefix):]
   if relative not in files:continue
   data=z.read(member)
   if hashlib.sha256(data).hexdigest()!=files[relative]['sha256']:raise ValueError(relative)
   output=(destination/relative).resolve()
   if not output.is_relative_to(destination.resolve()):raise ValueError(relative)
   output.parent.mkdir(parents=True,exist_ok=True)
   output.write_bytes(data)
for relative,entry in files.items():
 if hashlib.sha256((destination/relative).read_bytes()).hexdigest()!=entry['sha256']:raise ValueError(relative)
print('Installed and verified',len(files),'local files')
