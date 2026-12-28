"""Compare review inputs with a clean lab rebuild. Never signs or edits binaries."""
from pathlib import Path
import hashlib,sys

PINS={
 'bootloader.bin':'973b0ce24f810d3ce47297b3aa6e8c64886fb1a1bb14ad3d188fb6846b6e05b0',
 'partition-table.bin':'1954e05c9898142842c35fa4178859a02e26252750e86f7493adc439efafb5b8',
 'ota_data_initial.bin':'7d2c7ac4888bfd75cd5f56e8d61f69595121183afc81556c876732fd3782c62f',
 'unsigned-app.bin':'c1a7909bbf2cf3a74927a334fb12c97ee32c42610903579b2735048663780245'
}
def compare(review,build):
    for n,pin in PINS.items():
        expected=(review/n).read_bytes()
        if hashlib.sha256(expected).hexdigest()!=pin:
            raise ValueError('Unexpected reference '+n)
        if n=='unsigned-app.bin':
            raw=(build/'liferaft-mini.bin').read_bytes()
            if len(raw)!=len(expected)+4096 or raw[-4096]!=231:
                raise ValueError('Expected a lab build with one signature sector')
            candidate=raw[:-4096]
        else:
            candidate=(build/n).read_bytes()
        if candidate!=expected:
            raise ValueError('Rebuild differs '+n+' '+hashlib.sha256(candidate).hexdigest())
        print('MATCH',n,len(candidate),pin)
if __name__=='__main__':
    compare(Path(sys.argv[1]),Path(sys.argv[2]))
