#!/bin/sh
# 每次编译前将 nsh.json 的 patch 版本号 +1（v0.1.0 -> v0.1.1），并同步递增 build 号。
set -e
cd "$(dirname "$0")/.."
python3 - <<'PY'
import json, re
p = "nsh.json"
raw = open(p, encoding="utf-8").read()
major, minor, patch = map(int, re.search(r'"version":\s*"(\d+)\.(\d+)\.(\d+)"', raw).groups())
build = int(re.search(r'"build":\s*(\d+)', raw).group(1))
new = f"{major}.{minor}.{patch + 1}"
raw = re.sub(r'("version":\s*")[^"]+(")', rf'\g<1>{new}\2', raw, count=1)
raw = re.sub(r'("build":\s*)\d+', rf'\g<1>{build + 1}', raw, count=1)
open(p, "w", encoding="utf-8").write(raw)
print(f"版本号已更新: v{new} (build {build + 1})")
PY
