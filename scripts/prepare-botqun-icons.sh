#!/usr/bin/env bash
# 智群图标：从 icon-src 的 base64 源图生成各平台尺寸
# 注意：tauri icon 在 gen/android 存在时直接写 gen 的 mipmap；
# 不要再把 src-tauri/icons/android 拷回 gen，会用旧图覆盖新图（v0.4.0 图标没更新的根源）。
set -e
cd "$(dirname "$0")/.."
if [ -f icon-src/botqun-icon-1024.png.b64 ]; then
  base64 -d < icon-src/botqun-icon-1024.png.b64 > /tmp/botqun-icon.png
  mkdir -p public/logos
  cp /tmp/botqun-icon.png public/logos/app-logo.png
  if [ -x node_modules/.bin/tauri ]; then
    node_modules/.bin/tauri icon /tmp/botqun-icon.png
  fi
fi
