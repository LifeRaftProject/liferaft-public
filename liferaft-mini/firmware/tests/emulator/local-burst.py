"""Repeat the guest load directly on QEMU's WSL loopback socket."""
import asyncio
import sys
import time

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 18090


async def connect():
    return await asyncio.wait_for(asyncio.open_connection("127.0.0.1", PORT), 5)


async def guest():
    reader, writer = await connect()
    try:
        writer.write(f"GET /api/v1/public/bootstrap HTTP/1.1\r\nHost: 127.0.0.1:{PORT}\r\nConnection: close\r\n\r\n".encode())
        await writer.drain()
        response = await asyncio.wait_for(reader.read(), 15)
        return response.startswith(b"HTTP/1.1 200")
    finally:
        writer.close()


async def main():
    for n in range(3):
        burst = await asyncio.gather(*(guest() for _ in range(12)))
        silent = await asyncio.gather(*(connect() for _ in range(9)))
        try:
            await asyncio.sleep(.5)
            start = time.monotonic()
            ok = await guest()
            elapsed = time.monotonic() - start
            print("WSL guest", n+1, "burst", sum(burst), "silent", len(silent),
                  "ok", ok, "seconds", round(elapsed, 3), flush=True)
            if not all(burst) or not ok or elapsed >= 12:
                raise RuntimeError("Local guest check failed")
        finally:
            for _, writer in silent:
                writer.close()


asyncio.run(main())
