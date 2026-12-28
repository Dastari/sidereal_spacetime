#!/bin/bash
# gpu.sh KIND ARGS: gpu.mjs with WebGPU in one of three set-ups
kind=$1; shift; ulimit -n $(ulimit -Hn); D=$(ls -d ~/.cache/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-linux64 | tail -1); ls $D | tr '\n' ' '
case $kind in
  icd) export VK_ICD_FILENAMES=$D/vk_swiftshader_icd.json VK_DRIVER_FILES=$D/vk_swiftshader_icd.json ;;
  mesa) sudo apt-get install -y -q mesa-vulkan-drivers libvulkan1 > /dev/null; I=$(ls /usr/share/vulkan/icd.d/lvp_icd*.json | head -1); export VK_ICD_FILENAMES=$I VK_DRIVER_FILES=$I ;;
  chrome) W=~/.cache/ms-playwright/chromium_headless_shell-99999/chrome-headless-shell-linux64; mkdir -p $W; printf '#!/bin/bash\nexec google-chrome "$@"\n' > $W/chrome-headless-shell; chmod +x $W/chrome-headless-shell; google-chrome --version ;;
esac
timeout 900 node tmp-pad/fx/gpu.mjs out --webgpu --vulkan $([ $kind = mesa ] && echo --native) "$@"
