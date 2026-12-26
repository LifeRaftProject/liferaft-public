# What a build for the Pi needs. Source this after env.sh. The finished program names no folder of this computer.
export CC_aarch64_unknown_linux_musl=aarch64-linux-gnu-gcc AR_aarch64_unknown_linux_musl=aarch64-linux-gnu-ar
export CARGO_TARGET_AARCH64_UNKNOWN_LINUX_MUSL_RUSTFLAGS="--remap-path-prefix=$HOME/.cargo=/cargo --remap-path-prefix=$HOME/.rustup=/rust"
export CFLAGS_aarch64_unknown_linux_musl="-ffile-prefix-map=$HOME/.cargo=/cargo"
