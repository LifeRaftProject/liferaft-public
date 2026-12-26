"""Offline diagnostic snapshots for this project's QEMU instance only."""
import pathlib, socket, re, time, subprocess, sys
root = pathlib.Path.home() / 'liferaft-mini-build'
monitor = root / 'emu' / 'monitor.sock'
elf = root / 'work/emulator/build/liferaft-mini.elf'
tool = root / 'tools/xtensa/xtensa-esp-elf/bin/xtensa-esp32s3-elf-addr2line'
def reply(sock):
    data = b''
    while b'(qemu)' not in data and len(data) < 100000:
        part = sock.recv(4096)
        if not part: break
        data += part
    return data.decode('ascii',errors='ignore')
with socket.socket(socket.AF_UNIX) as sock:
    sock.settimeout(4)
    sock.connect(str(monitor))
    reply(sock)
    for n in range(4):
        sock.sendall(b'info registers\n')
        data = reply(sock)
        pc = re.search(r'\bPC\s*[=:]?\s*(?:0x)?([0-9A-Fa-f]{8})',data)
        stamp = (root/'emu/flash.bin').stat().st_mtime
        print('Flash file age (seconds)',int(time.time()-stamp), flush=True)
        if pc:
            print('PC',pc[1],flush=True)
            subprocess.run([str(tool),'-f','-e',str(elf),pc[1]],check=True)
        time.sleep(1)
