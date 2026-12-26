#!/bin/bash
# The Raspberry Pi project's own hub program in its preview mode, in a network of its own, so that it can't meet another preview.
# A bridge leads from 127.0.0.1:PORT to it.   real-hub.sh PORT SECONDS
set -eu
bin=$HOME/.cache/liferaft/target/debug/liferaft; [ -x "$bin" ] || exit 3
W=$(mktemp -d); trap 'kill $(jobs -p) 2>/dev/null; rm -rf "$W"' EXIT; mkdir -p "$W/d" "$W/t" "$W/s"; export HOME="$W"
cat > "$W/bridge.py" <<'PY'
import asyncio, sys
async def pump(r, w):
    try:
        while (b := await r.read(65536)): w.write(b); await w.drain()
    except OSError: pass
    finally: w.close()
async def main(kind, a, b):
    async def on(r, w):
        try: r2, w2 = await (asyncio.open_connection('127.0.0.1', int(b)) if kind == 'in' else asyncio.open_unix_connection(b))
        except OSError: return w.close()
        await asyncio.gather(pump(r, w2), pump(r2, w))
    s = await (asyncio.start_unix_server(on, a) if kind == 'in' else asyncio.start_server(on, '127.0.0.1', int(a)))
    await s.serve_forever()
asyncio.run(main(*sys.argv[1:]))
PY
timeout "$2" unshare -Urn bash -c "ip link set lo up; python3 '$W/bridge.py' in '$W/hub.sock' 8443 & exec '$bin' preview --documents '$W/d' --text '$W/t' --state '$W/s'" > "$W/log" 2>&1 &
timeout "$2" python3 "$W/bridge.py" out "$1" "$W/hub.sock" &
wait -n || true; cat "$W/log" | tail -5; sleep "$2" & wait -n || true
