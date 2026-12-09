#!/usr/bin/env bash
# task-ready-scan / scan.sh —— 只读取证：列出 open 的 task issue、状态标签、引用到的 issue/PR 现状，
# 以及机械可判的「标签失真」候选。判定与结论由 SKILL.md 的四件事完成；本脚本不改标签、不写仓库。
#
# 用法：scan.sh [--repo owner/name] [--label type:task] [--limit 200] [--json]
# 默认 repo = 当前 git 远端的 GitHub 仓库；只扫 open。
# 依赖：gh（已登录）、jq、git；相邻脚本 resolve-ref.sh 负责单条引用解析（并行调用）。
set -uo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
REPO=""; LABEL="type:task"; LIMIT=200; JSON_OUT=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --repo)  REPO="$2"; shift 2 ;;
    --label) LABEL="$2"; shift 2 ;;
    --limit) LIMIT="$2"; shift 2 ;;
    --json)  JSON_OUT=1; shift ;;
    -h|--help) sed -n '2,9p' "$0"; exit 0 ;;
    *) echo "unknown arg: $1" >&2; exit 2 ;;
  esac
done

command -v gh >/dev/null || { echo "需要 gh CLI" >&2; exit 1; }
command -v jq >/dev/null || { echo "需要 jq" >&2; exit 1; }

if [[ -z "$REPO" ]]; then
  REPO=$(git remote get-url origin 2>/dev/null | sed -E 's#(git@github.com:|https://github.com/)##; s#\.git$##')
fi
[[ -n "$REPO" ]] || { echo "无法推断仓库，请用 --repo owner/name" >&2; exit 1; }

TMP=$(mktemp -d); CACHE="$TMP/refcache"; mkdir -p "$CACHE"
trap 'rm -rf "$TMP"' EXIT

gh issue list --repo "$REPO" --state open --label "$LABEL" --limit "$LIMIT" \
  --json number,title,body,labels,assignees,comments,updatedAt,url > "$TMP/issues.json" \
  || { echo "拉取 issue 失败" >&2; exit 1; }
gh pr list --repo "$REPO" --state open --limit 100 \
  --json number,title,headRefName,isDraft > "$TMP/prs.json" 2>/dev/null || echo '[]' > "$TMP/prs.json"

# 规范化：状态标签、priority、正文+评论合并文本、引用列表（排除自引用）
jq --arg repo "$REPO" '
  def status: ([.labels[].name | select(startswith("status:"))] | first) // "";
  def prio:   ([.labels[].name | select(startswith("priority:"))] | first) // "";
  def text:   ([.body // ""] + [.comments[].body // ""]) | join("\n");
  def refs:
    .number as $self
    | [ text | scan("((?:[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)?)#([0-9]{1,5})") ]
    | map({ repo: (if .[0] == "" then $repo else .[0] end), num: (.[1] | tonumber) })
    | map(select(.repo != $repo or .num != $self))
    | unique_by(.repo + "#" + (.num|tostring));
  map({
    number, title, url, updatedAt,
    status: status, priority: prio,
    labels: [.labels[].name],
    assignees: [.assignees[].login],
    comments: (.comments | length),
    body: (.body // ""),
    text: text,
    refs: refs
  })
' "$TMP/issues.json" > "$TMP/norm.json"

# 并行预取所有引用的现状（8 并发；单条结果落 $CACHE）
jq -r '.[] | .refs[] | "\(.repo) \(.num)"' "$TMP/norm.json" | sort -u > "$TMP/allrefs.txt"
if [[ -s "$TMP/allrefs.txt" ]]; then
  xargs -P 8 -n 2 bash "$HERE/resolve-ref.sh" "$CACHE" < "$TMP/allrefs.txt" >/dev/null 2>&1 || true
fi
ref_state() { # repo num -> kind/state/merged（未预取则现取）
  local key; key=$(printf '%s#%s' "$1" "$2" | tr '/#' '__')
  if [[ -f "$CACHE/$key" ]]; then cat "$CACHE/$key"; else bash "$HERE/resolve-ref.sh" "$CACHE" "$1" "$2" 2>/dev/null || printf 'unknown/unknown/-'; fi
}

# 逐条汇总引用：只列 open / notfound，已关的只报数量（\x1f 分隔，避免空字段塌陷）
: > "$TMP/rows.tsv"
jq -r '.[] | [.number, .status, .priority, .comments] | map(tostring) | join("\u001f")' "$TMP/norm.json" |
while IFS=$'\x1f' read -r num status prio ncomments; do
  open_list=""; n_closed=0; n_open=0; n_unknown=0
  while IFS=$'\x1f' read -r rr rn; do
    [[ -z "${rr:-}" ]] && continue
    st=$(ref_state "$rr" "$rn")
    case "$st" in
      */open/*) open_list+="$rr#$rn($st) "; n_open=$((n_open+1)) ;;
      unknown/*) open_list+="$rr#$rn($st) "; n_unknown=$((n_unknown+1)) ;;
      *) n_closed=$((n_closed+1)) ;;
    esac
  done < <(jq -r --argjson n "$num" '.[] | select(.number==$n) | .refs[] | "\(.repo)\u001f\(.num)"' "$TMP/norm.json")
  printf '%s\x1f%s\x1f%s\x1f%s\x1f%d\x1f%d\x1f%d\x1f%s\n' "$num" "$status" "$prio" "$ncomments" "$n_open" "$n_closed" "$n_unknown" "$open_list" >> "$TMP/rows.tsv"
done

# 机械失真候选（需人工确认，不是最终判定）
jq -r --slurpfile prs "$TMP/prs.json" '
  .[] as $i
  | ($prs[0] | map(select(.headRefName | test("/" + ($i.number|tostring) + "-")))) as $mine
  | [
      (if ($i.status == "ready" and ($mine|length) > 0) then "ready 但已有开放 PR/分支 → 应为 in-progress" else empty end),
      (if ($i.status == "") then "缺 status:* 标签" else empty end),
      (if ($i.priority == "") then "缺 priority:* 标签" else empty end),
      (if (($i.text | test("无待答项|不需要维护者答复|建议摘掉|建议摘标|没有待答项"))) then "正文/评论自称无待答项 → 核对是否仍挂 needs-decision" else empty end),
      (if ($i.status == "blocked") then "blocked → 逐条核引用件是否全部完成" else empty end),
      (if ($i.status == "needs-decision") then "needs-decision → 找出决定项并核对是否已有拍板记录" else empty end)
    ]
  | select(length > 0)
  | "\($i.number)\u001f\($i.status)\u001f\($i.title)\u001f\(join(" | "))"
' "$TMP/norm.json" > "$TMP/flags.tsv"

if [[ "$JSON_OUT" == "1" ]]; then
  jq -n --arg repo "$REPO" --slurpfile issues "$TMP/norm.json" \
        --rawfile rows "$TMP/rows.tsv" --rawfile flags "$TMP/flags.tsv" '
    { repo: $repo,
      issues: $issues[0] | map({number,title,status,priority,comments,refs,url}),
      ref_summary: ($rows | split("\n") | map(select(length>0) | split("\u001f")
                    | {number:(.[0]|tonumber), status:.[1], priority:.[2], open_refs:(.[7]|rtrimstr(" "))})),
      flags: ($flags | split("\n") | map(select(length>0) | split("\u001f")
                    | {number:(.[0]|tonumber), status:.[1], title:.[2], flags:.[3]}))
    }'
  exit 0
fi

echo "== 概览 =="
echo "repo=$REPO  label=$LABEL  open=$(jq 'length' "$TMP/norm.json")"
echo
echo "== 状态分布 =="
jq -r 'group_by(.status) | map("\(.[0].status // "(无)")\t\(length)") | .[]' "$TMP/norm.json"
echo
echo "== 逐条 =="
while IFS=$'\x1f' read -r num status prio ncomments n_open n_closed n_unknown open_list; do
  title=$(jq -r --argjson n "$num" '.[] | select(.number==$n) | .title' "$TMP/norm.json")
  echo "#$num [${status:-(无)}] ${prio:--} comments=$ncomments refs: open=$n_open closed=$n_closed unknown=$n_unknown"
  echo "    $title"
  [[ -n "$open_list" ]] && echo "    未完成/未找到: $open_list"
done < "$TMP/rows.tsv"
echo
echo "== 机械失真候选（需人工确认）=="
if [[ -s "$TMP/flags.tsv" ]]; then tr '\037' '\t' < "$TMP/flags.tsv"; else echo "(无)"; fi
