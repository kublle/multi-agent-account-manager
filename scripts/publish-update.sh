#!/usr/bin/env bash
# 智群推送更新发布：把新版 APK 发到专用私有更新仓库，并清理旧版只留最近 2 个 Release。
# 用法: ZHIQUN_UPDATE_WRITE_TOKEN=xxx bash scripts/publish-update.sh <version> <apk路径> [更新说明]
# 写令牌只在发布机/CI 用，绝不进 app、绝不进仓库；app 内只有只读令牌。
set -euo pipefail
VERSION="${1:?版本号，如 0.4.1}"; APK="${2:?APK 路径}"
# 优化内容说明：优先用参数，其次 docs/更新说明-v<版本>.md，保证推送弹窗能显示本版本优化了什么。
NOTES_FILE="$(cd "$(dirname "$0")/.." && pwd)/docs/更新说明-v$VERSION.md"
if [ -n "${3:-}" ]; then NOTES="$3"; elif [ -f "$NOTES_FILE" ]; then NOTES="$(cat "$NOTES_FILE")"; else NOTES="智群 v$VERSION"; fi
REPO="${ZHIQUN_UPDATE_REPO:-kublle/zhiqun-updates}"
: "${ZHIQUN_UPDATE_WRITE_TOKEN:?缺少写令牌环境变量}"
export GH_TOKEN="$ZHIQUN_UPDATE_WRITE_TOKEN"
gh release create "v$VERSION" "$APK" --repo "$REPO" --title "智群 v$VERSION" --notes "$NOTES" || \
  gh release upload "v$VERSION" "$APK" --repo "$REPO" --clobber
# 清理旧版：只保留最近 2 个 Release（最新+上一版可回滚），其余删 Release 和 tag。
gh release list --repo "$REPO" --limit 100 --json tagName,createdAt \
  --jq 'sort_by(.createdAt) | reverse | .[2:][] | .tagName' | while read -r tag; do
  [ -n "$tag" ] && gh release delete "$tag" --repo "$REPO" --yes --cleanup-tag || true
done
echo "已发布 v$VERSION 到 $REPO，旧版已清理（保留最近 2 个）"
