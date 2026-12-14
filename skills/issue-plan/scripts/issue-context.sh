#!/usr/bin/env bash
# issue-plan / issue-context.sh —— 只读取证：一次取回 issue 的正文、标签、全部评论，
# 以及正文与评论里引用的 issue / PR / Discussion 的现状，供编制方案时通读背景。
# 本脚本不写仓库、不改标签、不发评论；方案与结论由 SKILL.md 的步骤完成。
#
# 用法：issue-context.sh <编号> [--repo owner/name] [--brief]
#   <编号>    目标 issue 编号（必填）
#   --repo    目标仓库 owner/name；缺省时取当前目录 git 远端 origin
#   --brief   正文与评论只显示首行，引用仍然全部解析
# 依赖：gh（已登录）、jq、git
#
# 引用的识别规则：`#N` 指目标仓库；`repo#N` 指同一组织名下的仓库；`owner/repo#N` 带组织名的写法原样解析。
# 编号在 issue 接口查不到时，再查它是不是 Discussion。
set -uo pipefail

num=""
repo=""
brief=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --repo)
      [[ $# -ge 2 && -n "$2" ]] || { echo "--repo 需要参数 owner/name" >&2; exit 2; }
      repo="$2"; shift 2 ;;
    --brief) brief=1; shift ;;
    -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
    -*) echo "未知参数: $1" >&2; exit 2 ;;
    *) num="$1"; shift ;;
  esac
done

[[ "$num" =~ ^[0-9]+$ ]] || { echo "用法: issue-context.sh <issue 编号> [--repo owner/name] [--brief]" >&2; exit 2; }
command -v gh >/dev/null || { echo "需要 gh CLI" >&2; exit 1; }
command -v jq >/dev/null || { echo "需要 jq" >&2; exit 1; }

if [[ -z "$repo" ]]; then
  repo=$(git remote get-url origin 2>/dev/null \
    | sed -E 's#(git@github.com:|https://github.com/)##; s#\.git$##') || repo=""
fi
[[ "$repo" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] \
  || { echo "无法推断仓库，请用 --repo owner/name 指定" >&2; exit 1; }

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

if ! gh issue view "$num" --repo "$repo" \
  --json number,title,state,author,createdAt,updatedAt,labels,body,comments,url \
  >"$TMP/issue.json" 2>"$TMP/err.log"; then
  echo "读取 $repo#$num 失败（不存在、无权限，或它是 Discussion）：" >&2
  sed 's/^/  /' "$TMP/err.log" >&2
  exit 1
fi

json() { jq -r "$1" "$TMP/issue.json"; }
first_line() { awk 'NF { print; exit }'; }

# 远端默认分支的最新提交：评论署名里的基线用它，不用可能过时的本地分支
base="未知"
default_branch=$(gh api "repos/$repo" --jq '.default_branch' 2>/dev/null) || default_branch=""
if [[ -n "$default_branch" ]]; then
  sha=$(gh api "repos/$repo/commits/$default_branch" --jq '.sha[0:8]' 2>/dev/null) || sha=""
  [[ -n "$sha" ]] && base="$default_branch@$sha"
fi

# ---- 引用解析 ----------------------------------------------------------------
# $1 owner/name  $2 编号  → 类型 / 状态 / 标题
resolve() {
  local r="$1" n="$2" info state kind title merged d
  info=$(gh api "repos/$r/issues/$n" \
    --jq '"\(.state)\t\(if .pull_request then "pr" else "issue" end)\t\(.title)"' 2>/dev/null) || info=""
  if [[ -n "$info" ]]; then
    IFS=$'\t' read -r state kind title <<<"$info"
    if [[ "$kind" == "pr" ]]; then
      merged=$(gh api "repos/$r/pulls/$n" --jq 'if .merged_at then "merged" else "" end' 2>/dev/null) || merged=""
      [[ -n "$merged" ]] && state="merged"
    fi
    printf '%s\t%s\t%s\n' "$kind" "$state" "$title"
    return 0
  fi
  d=$(gh api graphql \
    -f query="query { repository(owner: \"${r%%/*}\", name: \"${r#*/}\") { discussion(number: $n) { title category { name } } } }" \
    --jq '.data.repository.discussion | if . then "\(.category.name)\t\(.title)" else "" end' 2>/dev/null) || d=""
  if [[ -n "$d" ]]; then
    printf 'discussion\t-\t%s\n' "$d"
  else
    printf 'unknown\t-\t（未找到：可能不存在，或当前账号无权限）\n'
  fi
}

json '[.body] + [.comments[].body] | join("\n")' >"$TMP/all.txt"

# 1) 带组织名的引用：owner/repo#N
grep -oE '[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+#[0-9]+' "$TMP/all.txt" | sort -u >"$TMP/remote.txt" || true
# 2) 只带仓库名的引用：repo#N（按目标仓库的组织名补全）
sed -E 's|[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+#[0-9]+| |g' "$TMP/all.txt" \
  | grep -oE '(^|[^A-Za-z0-9_./-])[A-Za-z0-9_.-]+#[0-9]+' \
  | sed -E 's/^[^A-Za-z0-9_.-]*//' | sort -u >"$TMP/sibling.txt" || true
# 3) 其余的 #N：目标仓库自己的引用
sed -E 's|[A-Za-z0-9_.-]+#[0-9]+| |g' "$TMP/all.txt" \
  | grep -oE '#[0-9]+' | tr -d '#' | sort -n -u | grep -vx "$num" >"$TMP/local.txt" || true

{
  while IFS= read -r n; do resolve "$repo" "$n" | sed "s|^|#$n\t|"; done <"$TMP/local.txt"
  # 同一引用若已有带组织名的写法，不再按省略组织名的写法重复解析
  while IFS= read -r ref; do
    grep -qx "${repo%%/*}/$ref" "$TMP/remote.txt" && continue
    resolve "${repo%%/*}/${ref%#*}" "${ref##*#}" | sed "s|^|$ref\t|"
  done <"$TMP/sibling.txt"
  while IFS= read -r ref; do resolve "${ref%#*}" "${ref##*#}" | sed "s|^|$ref\t|"; done <"$TMP/remote.txt"
} >"$TMP/refs.txt"

# ---- 输出：先写临时文件再一次输出，接管道（如 head）时不会中途出错 ----------------
{
  echo "【issue】$repo#$num  $(json '.title')"
  echo "状态 $(json '.state') · 作者 $(json '.author.login') · 创建 $(json '.createdAt') · 更新 $(json '.updatedAt')"
  echo "标签 $(json '[.labels[].name] | join(", ") | if . == "" then "（无）" else . end')"
  echo "链接 $(json '.url')"
  case "$(json '.url')" in
    */pull/*) echo "注意：这个编号是 PR，不是 issue" ;;
  esac
  echo "基线（署名用）：$base"

  echo "===== 正文 ====="
  if [[ "$brief" -eq 1 ]]; then
    json '.body' | first_line
  else
    json '.body'
  fi

  count=$(json '.comments | length')
  echo "===== 评论 $count 条 ====="
  i=0
  while (( i < count )); do
    # 正文逐条用 jq 读取，不走 tsv：tsv 会把换行转义成字面的 \n，读起来失真
    author=$(json ".comments[$i].author.login")
    created=$(json ".comments[$i].createdAt")
    url=$(json ".comments[$i].url")
    body=$(json ".comments[$i].body")
    i=$((i + 1))
    label=$(printf '%s\n' "$body" | head -n 3 | grep -oE '【[^】]+】' | head -n 1)
    echo "--- [$i] $author · $created · $url${label:+ · $label}"
    if [[ "$brief" -eq 1 ]]; then
      printf '%s\n' "$body" | first_line
    else
      printf '%s\n' "$body"
    fi
  done

  total=$(wc -l <"$TMP/refs.txt" | tr -d ' ')
  echo "===== 引用 $total 个 ====="
  if [[ "$total" -eq 0 ]]; then
    echo "（正文与评论里没有引用其他编号）"
  else
    echo "引用	类型	状态	标题"
    cat "$TMP/refs.txt"
  fi
} >"$TMP/out.txt"

cat "$TMP/out.txt"
