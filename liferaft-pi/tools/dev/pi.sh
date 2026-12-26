. "$(dirname "$0")/env.sh"
export CC_aarch64_unknown_linux_musl=aarch64-linux-gnu-gcc AR_aarch64_unknown_linux_musl=aarch64-linux-gnu-ar
s=$(date +%s); cargo build --offline --release --target aarch64-unknown-linux-musl -p liferaft 2>&1 | tail -15
b=$CARGO_TARGET_DIR/aarch64-unknown-linux-musl/release/liferaft
echo "$(( $(date +%s) - s )) s"; ls -la $b; file $b 2>/dev/null; readelf -h $b | grep -E "Machine|Type"; readelf -l $b | grep -i interp || echo "needs no other files"
# Instructions the Pi 4 lacks must only be reached after a check at run time.
aarch64-linux-gnu-objdump -d $b | grep -cE '\s(aese|aesd|sha256h|sha1c|pmull)\s' 
