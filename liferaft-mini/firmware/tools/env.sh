# Settings for ESP-IDF 5.5.7 in WSL. Everything is under one folder, nothing is downloaded.
export LRB="${LRB:-$HOME/liferaft-mini-build}"
export IDF_PATH="$LRB/idf/esp-idf-v5.5.7"
export IDF_TOOLS_PATH="$LRB/idf-tools"
export IDF_PYTHON_ENV_PATH="$LRB/py"
export IDF_PYTHON_CHECK_CONSTRAINTS=no
export IDF_COMPONENT_MANAGER=0
export IDF_CCACHE_ENABLE=0
export ESP_ROM_ELF_DIR="$LRB/tools/rom-elfs"
export ESP_IDF_VERSION=5.5
export PATH="$LRB/py/bin:$LRB/tools/xtensa/xtensa-esp-elf/bin:$LRB/tools/cmake/bin:$LRB/tools/ninja:$LRB/tools/qemu/qemu/bin:$IDF_PATH/tools:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
export LD_LIBRARY_PATH="$LRB/tools/sdl-stub"
export PYTHONDONTWRITEBYTECODE=1
# Where the finished builds and the development keys are: LR_BUILD, or .liferaft-build in the user folder of Windows, or in Linux.
lr_build_folder() {
  local cmd=/mnt/c/Windows/System32/cmd.exe home=
  if [ -n "${LR_BUILD:-}" ]; then echo "$LR_BUILD"; return; fi
  if [ -x "$cmd" ]; then home=$(cd /mnt/c && "$cmd" /d /c 'echo %USERPROFILE%' 2>/dev/null | tr -d '\r'); fi
  if [ -n "$home" ]; then echo "$(wslpath -u "$home")/.liferaft-build"; else echo "$HOME/.liferaft-build"; fi
}
