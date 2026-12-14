#!/usr/bin/env bash
# 智群图标：从 icon-src 的 base64 源图生成各平台尺寸。
# 根因（v0.4.1/v0.4.2 图标没换，本地模拟 CI 实测）：
#   tauri icon 在 gen/android 已 init 时，Android mipmap 直接写进
#   gen/android/app/src/main/res，不写 src-tauri/icons/android。
#   旧版脚本随后把仓库里旧的 src-tauri/icons/android 拷回 gen，
#   把刚生成的新图标覆盖回旧图，APK 里就是旧图标。
# 修法：绝不把 icons/android 拷进 gen；生成后反向把 gen 同步回
#   icons/android（保持仓库图标最新），并校验 gen 前景图确为新图，
#   校验不过直接失败，禁止静默打出旧图标包。
set -e
cd "$(dirname "$0")/.."
if [ ! -f icon-src/botqun-icon-1024.png.b64 ]; then
  echo "缺少 icon-src/botqun-icon-1024.png.b64，拒绝继续" >&2
  exit 1
fi
base64 -d < icon-src/botqun-icon-1024.png.b64 > /tmp/botqun-icon.png
mkdir -p public/logos
cp /tmp/botqun-icon.png public/logos/app-logo.png
cp /tmp/botqun-icon.png src-tauri/icons/icon.png
if [ ! -x node_modules/.bin/tauri ]; then
  echo "缺少 node_modules/.bin/tauri，无法生成图标" >&2
  exit 1
fi
node_modules/.bin/tauri icon /tmp/botqun-icon.png
for values in src-tauri/icons/android/values src-tauri/gen/android/app/src/main/res/values; do
  mkdir -p "$values"
  printf '%s\n' '<?xml version="1.0" encoding="utf-8"?>' '<resources>' '  <color name="ic_launcher_background">#1556E8</color>' '</resources>' > "$values/ic_launcher_background.xml"
done
GEN_RES="src-tauri/gen/android/app/src/main/res"
if [ -d "$GEN_RES" ]; then
  for d in "$GEN_RES"/mipmap-*; do
    [ -d "$d" ] || continue
    name="$(basename "$d")"
    mkdir -p "src-tauri/icons/android/$name"
    cp -f "$d"/*.png "src-tauri/icons/android/$name/" 2>/dev/null || true
    cp -f "$d"/*.xml "src-tauri/icons/android/$name/" 2>/dev/null || true
  done
  fg="$GEN_RES/mipmap-xxxhdpi/ic_launcher_foreground.png"
  if [ ! -f "$fg" ]; then
    echo "gen 缺少 ic_launcher_foreground.png，图标生成失败" >&2
    exit 1
  fi
  size=$(stat -c%s "$fg" 2>/dev/null || stat -f%z "$fg")
  echo "gen ic_launcher_foreground.png size=$size"
  if [ "$size" -lt 20000 ]; then
    echo "gen 图标仍是旧图（前景图过小），拒绝打包" >&2
    exit 1
  fi
fi
