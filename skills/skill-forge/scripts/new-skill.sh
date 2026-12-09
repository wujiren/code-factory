#!/usr/bin/env bash
# 从 templates/SKILL.md 生成一个新的技能骨架
set -euo pipefail

name="${1:-}"
if [ -z "$name" ]; then
  echo "用法: new-skill.sh <skill-name>" >&2
  exit 2
fi

case "$name" in
  *[!a-z0-9-]* | -* | *- | *--*)
    echo "名称只能用 a-z 0-9 和单个连字符，且不能首尾是连字符: $name" >&2
    exit 2
    ;;
esac

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
dest="$ROOT/skills/$name"

if [ -e "$dest" ]; then
  echo "已存在: $dest" >&2
  exit 1
fi

mkdir -p "$dest"
sed "s/^name: skill-name$/name: $name/" "$ROOT/templates/SKILL.md" >"$dest/SKILL.md"

echo "已创建 $dest/SKILL.md"
echo "下一步: 改 description 的触发词 → node scripts/validate.mjs → ./install.sh"
