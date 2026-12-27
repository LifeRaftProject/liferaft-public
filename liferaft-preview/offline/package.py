"""Run from a clean output directory after building the standalone field kit."""
from pathlib import Path
import hashlib,json,zipfile,re
here=Path(__file__).resolve().parent
public=here.parent/'public'
bundle={}
for f in sorted(public.rglob('*')):
    if not f.is_file():continue
    name=f.relative_to(public).as_posix()
    if not name.startswith(('assets/','demo/')):raise ValueError(name)
    raw=f.read_bytes()
    if name=='demo/shell.js':
        lines=raw.decode().splitlines()
        old=next(line for line in lines if "find('#get').href=" in line)
        lines[lines.index(old)]=" find('#get').href='kit.html'"
        raw=('\n'.join(lines)+'\n').encode()
    if name=='demo/index.html':
        raw=raw.replace(b'href="../#setup" id="get">Get Life Raft',b'href="kit.html" id="get">Field kit')
    if name=='demo/android.html':
        raw=raw.replace(b'href="../android/" id="get">Android guide',b'href="./" id="get">Products')
    bundle[name]=raw
bundle['demo/kit.html']=b'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Field kit</title><link rel="stylesheet" href="style.css"><main><a href="./">Back to products</a><h1>Open the field kit</h1><p>Open Life-Raft-Field-Kit.html in the extracted folder. It works even after stopping the simulator.</p></main></html>'
bundle['demo/index.html']=re.sub(rb'shell\.js\?v=[0-9a-f]+',b'shell.js?v='+hashlib.sha256(bundle['demo/shell.js']).hexdigest()[:12].encode(),bundle['demo/index.html'])
index={k:hashlib.sha256(v).hexdigest() for k,v in bundle.items()}
out=Path('Life-Raft-Offline.zip')
with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as z:
    def add(name,data):
        info=zipfile.ZipInfo(name)
        info.create_system=3
        info.external_attr=0o100644<<16
        z.writestr(info,data,compress_type=zipfile.ZIP_DEFLATED)
    for name,raw in bundle.items():add('public/'+name,raw)
    add('assets.json',json.dumps(index,indent=1))
    for base,names in [(here,['README.txt','start.cjs']),(here.parents[1],['LICENSE','NOTICE','THIRD_PARTY_NOTICES.md']),(Path.cwd(),['Life-Raft-Field-Kit.html'])]:
        for name in names:add(name,(base/name).read_bytes().replace(b'\r\n',b'\n'))
with zipfile.ZipFile(out) as z:
    assert z.testzip() is None
    print(len(z.namelist()),'files',hashlib.sha256(out.read_bytes()).hexdigest())
