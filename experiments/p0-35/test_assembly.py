"""Integration exercises using a disposable local fixture only. No archive is saved."""
from pathlib import Path
import base64, json, shutil, sys, tempfile
from unittest.mock import patch
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
import assemble_v3 as package

def refused(run,reason):
    try:run()
    except (ValueError,InvalidSignature):
        print('PASS refusal',reason)
        return
    raise AssertionError(reason)

fixture, tool = map(Path,sys.argv[1:])
review=json.loads((fixture/'development.json').read_text())
pem=(fixture/'test-public.pem').read_bytes()
with tempfile.TemporaryDirectory() as temp:
    root=Path(temp)
    for name,_,_ in package.SEGMENTS:
        shutil.copyfile(fixture/name,root/name)
    manifest=package.inspect(root,review,pem,tool)
    key=Ed25519PrivateKey.generate()
    def seal(m):
        raw=json.dumps(m,separators=(',',':')).encode()
        (root/'manifest.json').write_bytes(raw)
        (root/'manifest.sig').write_bytes(base64.b64encode(key.sign(raw)))
    def run():return package.assemble(root,review,pem,tool)
    seal(manifest)
    refused(run,'known development application key')
    with patch.object(package,'LAB_KEY','fixture-only'):
        refused(run,'untrusted distribution signature')
        with patch.object(package,'PIN',key.public_key().public_bytes_raw()):
            assert run()==run()
            print('PASS deterministic six-file fixture')
            for field,val in [('version','0.1.4'),('board','other'),('flash',4194304),('files',list(reversed(manifest['files'])))]:
                seal({**manifest,field:val})
                refused(run,field)
            seal(manifest)
            extra=root/'unexpected.txt'
            extra.write_text('fixture')
            refused(run,'extra file')
            extra.unlink()
            for n,_,_ in package.SEGMENTS:
                f=root/n
                original=f.read_bytes()
                f.write_bytes(bytes([original[0]^1])+original[1:])
                refused(run,n)
                f.write_bytes(original)
            (root/'manifest.sig').unlink()
            refused(run,'missing signature')

