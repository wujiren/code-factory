# 取证配方

核验事实断言时的命令清单。全部只读；跑之前先想清楚查的是哪个仓、哪个工作树。

## 基线与出处

```sh
git rev-parse --short=8 origin/main        # 评论署名用：基线：main@<hash>
git log -1 --format='%h %ci %s' origin/main
```

署名里的「我跑过 X」必须是本会话执行；转述别人的结论必须带出处链接。

## 仓库状态取证（git）

```sh
# 状态概览（哪几类差异、各多少条）
git status --porcelain | awk '{print substr($1,1,1)}' | sort | uniq -c
git ls-files | wc -l                        # 索引文件数（截断检测基线）
git ls-tree -r HEAD --name-only | wc -l     # HEAD 文件数

# 三方对比：workdir vs index vs 某提交
git diff --quiet                    # workdir vs index：0 无差异 / 1 有差异
git diff --cached --quiet <commit>  # index vs 已知提交树
git write-tree                      # 当前索引树，可与 <commit>^{tree} 比对

# 时序取证：损坏何时发生
stat -f '%Sm %N' .git/config .git/index .git/refs/heads/main   # macOS
stat -c '%y %n' .git/config .git/index .git/refs/heads/main    # Linux
git reflog -10 --format='%h %gd %ci %gs'
```

三角互证示例：「暂存区 == 已知良好提交」= `git diff --cached --quiet <commit>` 通过 + `git write-tree` == `<commit>^{tree}` + `<commit>..HEAD` 文件数 == 暂存区相对 HEAD 的差异条数。

## 防环境劫持（关键！）

`GIT_DIR` / `GIT_WORK_TREE` / `GIT_INDEX_FILE` 会把命令重定向到**别的仓**，检查空转还自以为绿：

```sh
env -u GIT_DIR -u GIT_COMMON_DIR -u GIT_INDEX_FILE -u GIT_WORK_TREE \
  git --git-dir="$PWD/.git" --work-tree="$PWD" diff --quiet
```

查任意目标仓一律显式传 `--git-dir/--work-tree` 或先 `env -u GIT_*`。

## 退出码语义（判定 vs 报错）

| 命令 | 0 | 1 | 其他（128 等） |
| --- | --- | --- | --- |
| `git diff --quiet` | 无差异，判定通过 | 有差异，判定不通过 | 命令报错，**不是判定结果**，停 |

`core.bare=true` 等损坏态下裸跑会 fatal——报错 ≠ 判定不通过，两者处置不同。

## issue / PR / Discussion 取证（gh）

```sh
gh issue view <N> --json title,state,labels,body,comments \
  --jq '{title,state,labels:[.labels[].name],body,comments:[.comments[]|{a:.author.login,t:.createdAt,b:.body}]}'
gh pr view <N> --json state,mergedAt,title
gh api repos/<owner>/<repo>/issues/<N>/timeline --jq '[.[]|.event]|group_by(.)|map({event:.[0],n:length})'
gh api repos/<owner>/<repo>/issues/<N> --jq '{number,title,state}'   # 判断 issue vs 别的实体
```

注意：Discussion 不是 issue（`gh issue view` 会 404），用 GraphQL：

```sh
gh api graphql -f query='{repository(owner:"O",name:"R"){discussion(number:N){title body}}}'
```

## 其他配置取证

```sh
git config --list --show-origin | grep -v -i 'token\|password\|secret'  # 异常项定位到文件
grep -v '^\s*#' .git/config | grep -v '^\s*$'
git check-ignore -v <path>          # 某路径是否被忽略
git worktree list
```

**只读原则**：以上命令全部只读。任何写操作（reset/update-ref/config 修改）不属于取证，属于处置。
