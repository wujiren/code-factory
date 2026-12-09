#!/usr/bin/env bash
# 解析一条引用的现状：是 issue 还是 PR、open/closed、PR 是否已合并。
# 用法：resolve-ref.sh <cache_dir> <owner/repo> <number>
# 输出（并缓存）：kind/state/merged，例如 pr/closed/merged、issue/open/-、unknown/notfound/-
set -uo pipefail

CACHE="$1"; R="$2"; N="$3"; mkdir -p "$CACHE"
key=$(printf '%s#%s' "$R" "$N" | tr '/#' '__')
[[ -f "$CACHE/$key" ]] && { cat "$CACHE/$key"; exit 0; }

info=$(gh api "repos/$R/issues/$N" --jq '"\(.state)\t\(if .pull_request then "pr" else "issue" end)"' 2>/dev/null)
if [[ -z "$info" || "$info" == *'"message"'* ]]; then
  out="unknown/notfound/-"
else
  state=$(printf '%s' "$info" | cut -f1)
  kind=$(printf '%s' "$info" | cut -f2)
  merged="-"
  if [[ "$kind" == "pr" ]]; then
    merged=$(gh api "repos/$R/pulls/$N" --jq 'if .merged_at then "merged" else .state end' 2>/dev/null) || merged="unknown"
  fi
  out="$kind/$state/$merged"
fi

printf '%s' "$out" > "$CACHE/$key"
printf '%s' "$out"
