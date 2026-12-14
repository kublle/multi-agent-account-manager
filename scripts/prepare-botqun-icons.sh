#!/usr/bin/env bash
# 智群图标：从 icon-src 的 base64 源图生成各平台尺寸，并同步进 gen/android。
# 根因（v0.4.1图标没换）：tauri icon 只写 src-tauri/icons/android，gen/android 是 init 时
# 从旧图拷的；workflow 在 init 后用旧 icon.png 生成又覆盖一遍。beforeBuild 时把新生成
# 的 mipmap 强制同步进 gen，gradle 编译用的就是新图标。
set -e
cd "$(dirname "$0")/.."
if [ -f icon-src/botqun-icon-1024.png.b64 ]; then
  base64 -d < icon-src/botqun-icon-1024.png.b64 > /tmp/botqun-icon.png
  mkdir -p public/logos
  cp /tmp/botqun-icon.png public/logos/app-logo.png
  cp /tmp/botqun-icon.png src-tauri/icons/icon.png
  if [ -x node_modules/.bin/tauri ]; then
    node_modules/.bin/tauri icon /tmp/botqun-icon.png
  fi
  # 同步新 mipmap 进已 init 的 gen/android（覆盖旧图标）
  for res in src-tauri/gen/android/app/src/main/res src-tauri/gen/android/app/src/main/res-*; do
    [ -d "$res" ] || continue
    for d in src-tauri/icons/android/mipmap-*; do
      name="$(basename "$d")"
      mkdir -p "$res/$name"
      cp -f "$d"/*.png "$res/$name/" 2>/dev/null || true
      cp -f "$d"/*.xml "$res/$name/" 2>/dev/null || true
    done
    # 自适应图标背景色同步（否则 gen 里还是旧白色背景）
    if [ -d src-tauri/icons/android/values ]; then
      mkdir -p "$res/values"
      cp -f src-tauri/icons/android/values/*.xml "$res/values/" 2>/dev/null || true
    fi
  done
fi
