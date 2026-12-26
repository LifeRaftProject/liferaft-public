import socket, pathlib, time, sys
root=pathlib.Path.home()/'liferaft-mini-build'/'emu'
with socket.socket(socket.AF_UNIX) as s:
    s.settimeout(3)
    s.connect(str(root/'monitor.sock'))
    if b'QEMU' not in s.recv(2048):
        sys.exit('Not QEMU')
    if time.time()-(root/'flash.bin').stat().st_mtime < 210:
        sys.exit('Emulated flash recently active')
    s.sendall(b'quit\n')
