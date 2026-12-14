# 核实事实

编制方案时，把方案依赖的每条事实用只读命令核实一遍，并记录成证据表。全部命令只读；任何写操作都不属于核实。

## 基线与时间

```sh
date '+%Y-%m-%d %H:%M'                                  # 核实时间
gh api repos/<owner>/<repo>/commits/main --jq '.sha[0:8]'   # 远端 main 最新提交，署名用
```

基线取远端的值，不取本地分支。本地的 `origin/main` 可能没有更新，用它做基线会指向过时的代码。

## 本地文件可能过时

本地工作区的文件不一定等于远端默认分支。读规则文件、核对现状之前，先确认两者一致；不一致时以远端为准。

```sh
git fetch origin --quiet
git diff --stat HEAD origin/main -- <文件路径>    # 有输出，说明本地与远端不同
git show origin/main:<文件路径>                    # 直接读远端版本
```

无法或不宜改动本地仓库时，从远端读取：

```sh
gh api repos/<owner>/<repo>/contents/<路径> --jq '.content' | base64 -d
```

## issue、PR 与 Discussion

```sh
gh issue view <N> --json title,state,labels,body,comments,url
gh pr view <N> --json state,mergedAt,title,headRefName
gh api repos/<owner>/<repo>/issues/<N> --jq '{number,state,pull_request}'   # 区分 issue 与 PR
gh api repos/<owner>/<repo>/pulls/<N> --jq '.merged_at'                     # 是否已合并，看这里，不看标签
```

编号在 issue 接口查不到（返回 404）时，它可能是 Discussion。Discussion 要用另一个接口：

```sh
gh api graphql -f query='{repository(owner:"<owner>",name:"<repo>"){discussion(number:<N>){title createdAt category{name}}}}'
```

跨仓库引用写成 `owner/repo#N`。不同仓库的同一个编号是两件不同的事。

## 仓库状态

```sh
git status --porcelain | cut -c1-2 | sort | uniq -c     # 各类差异的条数
git ls-files | wc -l                                     # 索引文件数
git ls-tree -r --name-only HEAD | wc -l                  # HEAD 文件数
git diff --quiet                                         # 工作区与暂存区
git diff --cached --quiet <commit>                      # 暂存区与某个提交
git reflog -10 --format='%h %gd %ci %gs'                 # 最近操作的时间线
git worktree list
git config --list --show-origin | grep -v -i 'token\|password\|secret'
```

输出里可能含有令牌或密码的命令，要过滤后再记录。

## 环境变量的影响

`GIT_DIR`、`GIT_WORK_TREE`、`GIT_INDEX_FILE`、`GIT_COMMON_DIR` 会把 git 命令指向**别的仓库**，检查落空却显示正常。检查任何仓库时，先去掉这些变量，并显式指定目录：

```sh
env -u GIT_DIR -u GIT_COMMON_DIR -u GIT_INDEX_FILE -u GIT_WORK_TREE \
  git --git-dir="$PWD/.git" --work-tree="$PWD" diff --quiet
```

## 退出码的含义

| 退出码 | 含义 | 处理 |
| --- | --- | --- |
| 0 | 无差异，判定通过 | 继续下一项 |
| 1 | 有差异，判定不通过 | 按方案里写明的处置执行 |
| 其他（如 128） | 命令本身报错，不是判定结果 | 停下，改为人工检查 |

仓库处于损坏状态时，命令可能直接报错。**命令报错不等于判定不通过**，两者不能混为一谈。

## 验证有破坏性的命令

需要确认某条命令的效果时，不直接在被核实的仓库上执行：

1. 把仓库目录复制到临时目录。
2. 在副本上执行命令，记录结果。
3. 验证后删除副本。

## 证据表

每条断言一行，随方案一起交给用户：

| 断言 | 命令 | 结果 | 核实时间 |
| --- | --- | --- | --- |
| `core.bare` 的值是 `true` | `git config --get core.bare` | `true` | 2026-12-09 11:50 |

三条要求：

- 每条都是本会话执行命令得到的，不引用别人评论里的核验结论。
- 转述别人的结论时，带上出处链接，并注明是转述。
- 关键结论尽量找两个互相独立的证据。例如「暂存区等于某个已知提交」，既比较两者是否无差异，也核对文件数量是否吻合。
