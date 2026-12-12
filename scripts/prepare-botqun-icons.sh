#!/usr/bin/env bash
# BOT群图标：从 icon-src 的 base64 源图生成各平台尺寸（仓库里不存二进制图标）
set -e
cd "$(dirname "$0")/.."
if [ -f icon-src/botqun-icon-1024.png.b64 ]; then
  base64 -d < icon-src/botqun-icon-1024.png.b64 > /tmp/botqun-icon.png
  mkdir -p public/logos
  cp /tmp/botqun-icon.png public/logos/app-logo.png
  if [ -x node_modules/.bin/tauri ]; then
    node_modules/.bin/tauri icon /tmp/botqun-icon.png
    # Android gen 目录若已 init，同步新 mipmap 过去
    if [ -d src-tauri/gen/android/app/src/main/res ] && [ -d src-tauri/icons/android ]; then
      cp -R src-tauri/icons/android/mipmap-* src-tauri/gen/android/app/src/main/res/ 2>/dev/null || true
    fi
  fi
fi
