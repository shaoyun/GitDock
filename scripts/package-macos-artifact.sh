#!/bin/sh
# 按 tag 打包 macOS 应用并生成 zip 制品。需要已设置 GITDOCK_RELEASE_TAG。
set -e
cd "$(dirname "$0")/.."

tag="${GITDOCK_RELEASE_TAG:-}"
if [ -z "$tag" ]; then
  echo "缺少 GITDOCK_RELEASE_TAG，无法生成 tag 制品" >&2
  exit 1
fi

out_dir="${GITDOCK_ARTIFACT_DIR:-dist}"
safe_tag=$(printf '%s' "$tag" | tr '/:' '--')
mkdir -p "$out_dir" .nsh/out

sh scripts/build.sh --sign - --arch universal -o .nsh/out

app=".nsh/out/GitDock.app"
if [ ! -d "$app" ]; then
  echo "未找到打包产物 $app" >&2
  ls -la .nsh/out >&2 || true
  exit 1
fi

zip_path="$out_dir/GitDock-macos-${safe_tag}.zip"
rm -f "$zip_path"
ditto -c -k --keepParent "$app" "$zip_path"
echo "已生成制品: $zip_path"
