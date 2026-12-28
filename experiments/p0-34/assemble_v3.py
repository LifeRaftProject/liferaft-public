"""Assemble the current V3 installer package offline. No private keys, signing or upload."""
import argparse, base64, io, json, tempfile, zipfile
from pathlib import Path
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
from review_v3 import inspect, SEGMENTS, require, sha

PIN = bytes.fromhex("63823ed4c4b3daa5200fca81246235d18da76b2520fe4d4d16f4b8eedddca661")
LAB_KEY = "6d5f5d67b2c5f6756ea4944211966d17678097b0df88b52e2511eec49956e932"

def assemble(folder, review, public, tool):
    require(sha(public) != LAB_KEY, "Lab application key")
    names = {n for n, _, _ in SEGMENTS} | {"manifest.json", "manifest.sig"}
    require({p.name for p in folder.iterdir()} == names, "Expected only the six V3 files")
    limits = {n: limit for n, _, limit in SEGMENTS}
    limits.update({"manifest.json":8192, "manifest.sig":100})
    files = {}
    for name in sorted(names):
        path = folder / name
        require(path.is_file() and not path.is_symlink(), "Regular files only")
        with path.open("rb") as stream:
            data = stream.read(limits[name]+1)
        require(0 < len(data) <= limits[name], "File size "+name)
        files[name] = data
    raw = files["manifest.json"]
    sig = base64.b64decode(files["manifest.sig"].strip(), validate=True)
    require(len(sig) == 64, "Signature length")
    Ed25519PublicKey.from_public_bytes(PIN).verify(sig,raw)
    # Use a private snapshot so a changed source file cannot slip into the archive.
    with tempfile.TemporaryDirectory() as work:
        for n, _, _ in SEGMENTS:
            (Path(work)/n).write_bytes(files[n])
        expected = inspect(Path(work),review,public,tool)
    require(json.dumps(expected,separators=(',',':')).encode()==raw,"Manifest differs from reviewed inputs")
    buf=io.BytesIO()
    with zipfile.ZipFile(buf,'w') as archive:
        for name, data in files.items():
            archive.writestr(zipfile.ZipInfo(name),data)
    with zipfile.ZipFile(buf) as archive:
        require(set(archive.namelist())==names and all(archive.read(n)==v for n,v in files.items()),"ZIP mismatch")
    return buf.getvalue()

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    for arg in ('folder','review','application_public_pem','espsecure','output_zip'):
        parser.add_argument(arg,type=Path)
    a=parser.parse_args()
    result=assemble(a.folder,json.loads(a.review.read_text('utf8')),a.application_public_pem.read_bytes(),a.espsecure)
    with a.output_zip.open('xb') as out:
        out.write(result)
    print("V3 archive SHA-256",sha(result))
