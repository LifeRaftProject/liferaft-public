"""Offline V3 review helper. Never signs or publishes any file."""
import argparse,hashlib,json,subprocess,tempfile
from pathlib import Path
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

BOARD='heltec-v3-us915-8mb'
SEGMENTS=[('bootloader.bin',0,32768),('partition-table.bin',32768,4096),('ota_data_initial.bin',61440,8192),('liferaft-mini.bin',131072,3145728)]
def require(ok,reason):
    if not ok:raise ValueError(reason)
def sha(data):return hashlib.sha256(data).hexdigest()
def inspect(folder,review,public,tool):
    key=serialization.load_pem_public_key(public)
    require(isinstance(key,rsa.RSAPublicKey) and key.key_size==3072,'Expected RSA-3072 public key')
    require(sha(public)==review['key_sha256'],'Wrong verification key')
    data={}
    rows=[]
    for name,address,limit in SEGMENTS:
        raw=(folder/name).read_bytes()
        require(0<len(raw)<=limit and len(raw)%4==0,'Size '+name)
        if address in [0,131072]:
            require(raw[0]==233 and raw[12:14]==b'\x09\x00','ESP32-S3 only')
        if address!=131072:require(sha(raw)==review[name],'Unreviewed '+name)
        data[name]=raw
        rows.append(dict(name=name,address=address,size=len(raw),sha256=sha(raw)))
    app=data['liferaft-mini.bin']
    require(len(app)%4096==0 and app[-4096]==231,'Missing signature sector')
    require(app[48:80].split(b'\0',1)[0]==b'0.1.5-alpha.33' and app[288:292]==b'LRB1' and app[292:332]==BOARD.encode().ljust(40,b'\0') and app[332]==0,'Unexpected descriptor')
    require(sha(app[:-4096])==review['unsigned-app.bin'],'Changed application')
    content=bytes.fromhex(review['content_key'])
    require(len(content)==65 and content[0]==4 and content in app[:-4096],'Missing reviewed content key')
    require(sha(tool.read_bytes())==review['verifier_sha256'],'Wrong verification tool')
    with tempfile.TemporaryDirectory() as tmp:
        pem=Path(tmp)/'key.pem'
        image=Path(tmp)/'app.bin'
        pem.write_bytes(public)
        image.write_bytes(app)
        subprocess.run([str(tool.resolve()),'verify-signature','--version','2','--keyfile',str(pem),str(image)],check=True,stdout=subprocess.PIPE)
    return dict(board=BOARD,version='0.1.5-alpha.33',flash=8388608,files=rows)
if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    for name in ('folder','review','public_key','espsecure','draft'):p.add_argument(name,type=Path)
    a=p.parse_args()
    m=inspect(a.folder,json.loads(a.review.read_text('utf8')),a.public_key.read_bytes(),a.espsecure)
    with a.draft.open('xb') as f:f.write(json.dumps(m,separators=(',',':')).encode())
    print('Unsigned review draft only. Independent review and distribution signature required.')
