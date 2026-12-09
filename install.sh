#!/usr/bin/env bash
# code-factory 安装器：把 skills/ 分发到各 agent 的全局技能目录
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SKILLS="$ROOT/skills"
MODE="link"
FORCE=0
UNINSTALL=0
AGENTS=()

DEFAULT_AGENTS=(claude-code trae trae-cn zcode codebuddy workbuddy universal)

usage() {
  cat <<'EOF'
用法: ./install.sh [选项]

  -a, --agent <name>   只处理指定 agent，可重复（默认全部）
  --link               软链安装（默认；改仓库即时生效）
  --copy               复制安装（agent 不跟随符号链接时用）
  --force              覆盖同名但不由本仓库管理的技能
  --uninstall          只移除指向本仓库的链接
  --list               列出 agent 与目标目录
  -h, --help           显示帮助

支持的 agent:
  claude-code  trae  trae-cn  zcode  codebuddy  workbuddy  universal
EOF
}

agent_dir() {
  case "$1" in
    claude-code) echo "$HOME/.claude/skills" ;;
    trae) echo "$HOME/.trae/skills" ;;
    trae-cn) echo "$HOME/.trae-cn/skills" ;;
    zcode) echo "$HOME/.zcode/skills" ;;
    codebuddy) echo "$HOME/.codebuddy/skills" ;;
    workbuddy) echo "$HOME/.workbuddy-ai/skills" ;;
    universal) echo "$HOME/.config/agents/skills" ;;
    *) return 1 ;;
  esac
}

while [ $# -gt 0 ]; do
  case "$1" in
    -a | --agent)
      shift
      [ $# -gt 0 ] || { echo "缺少 agent 名称" >&2; exit 2; }
      AGENTS+=("$1")
      ;;
    --link) MODE="link" ;;
    --copy) MODE="copy" ;;
    --force) FORCE=1 ;;
    --uninstall) UNINSTALL=1 ;;
    --list)
      for a in "${DEFAULT_AGENTS[@]}"; do
        printf '  %-12s %s\n' "$a" "$(agent_dir "$a")"
      done
      exit 0
      ;;
    -h | --help) usage; exit 0 ;;
    *)
      echo "未知参数: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
  shift
done

if [ ${#AGENTS[@]} -eq 0 ]; then
  AGENTS=("${DEFAULT_AGENTS[@]}")
fi

for a in "${AGENTS[@]}"; do
  agent_dir "$a" >/dev/null || { echo "未知 agent: $a" >&2; exit 2; }
done

if [ "$UNINSTALL" = 1 ]; then
  echo "移除本仓库的软链"
  for a in "${AGENTS[@]}"; do
    dir="$(agent_dir "$a")"
    [ -d "$dir" ] || continue
    removed=0
    for dest in "$dir"/*; do
      [ -L "$dest" ] || continue
      case "$(readlink "$dest")" in
        "$SKILLS"/*)
          rm -f "$dest"
          printf '  - %-12s %s\n' "$a" "$(basename "$dest")"
          removed=1
          ;;
      esac
    done
    [ "$removed" = 0 ] || true
  done
  exit 0
fi

total=0
for a in "${AGENTS[@]}"; do
  dir="$(agent_dir "$a")"
  base="$(dirname "$dir")"
  if [ ! -d "$base" ]; then
    printf '  跳过 %-12s （未安装：%s 不存在）\n' "$a" "$base"
    continue
  fi
  mkdir -p "$dir"
  printf '==> %s → %s\n' "$a" "$dir"

  for src in "$SKILLS"/*/; do
    src="${src%/}"
    [ -f "$src/SKILL.md" ] || continue
    name="$(basename "$src")"
    dest="$dir/$name"

    if [ -L "$dest" ]; then
      cur="$(readlink "$dest")"
      if [ "$cur" != "$src" ] && [ "$FORCE" != 1 ]; then
        printf '  跳过 %s （已链到别处：%s）\n' "$name" "$cur"
        continue
      fi
      rm -f "$dest"
    elif [ -e "$dest" ]; then
      if [ "$FORCE" != 1 ]; then
        printf '  跳过 %s （已存在且非本仓库管理，用 --force 覆盖）\n' "$name"
        continue
      fi
      rm -rf "$dest"
    fi

    if [ "$MODE" = "copy" ]; then
      cp -R "$src" "$dest"
    else
      ln -sfn "$src" "$dest"
    fi
    printf '  + %s\n' "$name"
    total=$((total + 1))
  done
done

printf '\n完成：%d 处安装（模式：%s）\n' "$total" "$MODE"
echo "多数 agent 只在启动时扫描技能目录，重开一次会话才会生效。"
