---
title: "Git for DevOps: undoing mistakes, rescuing lost work, rebasing safely, and finding the commit that broke things"
summary: How Git stores history (with diagrams of its four places and of merge versus rebase), a table of "I need to undo X" with the right command for each case, recovering commits, branches and stashes with the reflog, reverting a merge and the trap that follows, force-pushing safely, conflicts and the ours/theirs swap, bisect, tags and hotfixes, the error messages you'll meet and what they mean, branching strategy, and the settings worth turning on.
category: cicd
tags: [Git, Version control, CI/CD, Troubleshooting]
created: 2026-11-22
---

For anyone who already commits, branches and pushes every day and wants to fix mistakes without fear; it assumes nothing beyond that. Every scenario and message quoted here was re-run on 2026-11-23 with Git 2.56.1 in throwaway repositories, with the global configuration switched off so the defaults are Git's own. Commands that need a newer Git than about 2.30 say so.

## How Git stores history

- A **commit** is a snapshot of the whole tree plus metadata and a pointer to its parent commit(s). Its ID (SHA) is a hash of all that, so changing anything in a commit, even its message, creates a different commit.
- A **branch** is a movable pointer to one commit. A **tag** is a fixed pointer. `HEAD` is the commit you're on, usually through a branch; on a commit without a branch it's a **detached HEAD**.
- `origin/main` is a **remote-tracking branch**: your local copy of where `main` was on the remote at your last `git fetch`. The branch it follows is your branch's **upstream**. `git pull` is `fetch` followed by `merge` or `rebase`.
- A **fast-forward** is when the target branch has no commits of its own, so Git just moves the pointer ahead with no merge commit.
- Commits that are no longer on any branch aren't deleted right away. The **reflog** remembers where `HEAD` and every branch pointed; unreachable entries expire after 30 days by default (`gc.reflogExpireUnreachable`), reachable ones after 90 (`gc.reflogExpire`).

Changes move through four places:

```plaintext
 working tree     index            local repo       remote
 (files)          (staging)        (.git)           (origin)
     │                │                │                │
     ├─── git add ───▶│                │                │
     │                ├── git commit ─▶│                │
     │                │                ├─── git push ──▶│
     │                │                │◀── git fetch ──┤
     │◀─ git restore ─┤                │                │
     │◀── git switch / merge / reset ──┤                │
```

## Undoing things: which command for which case

| Situation | Command | Safe after pushing? |
|---|---|---|
| Throw away uncommitted changes to a file | `git restore app.txt` | Yes (nothing was pushed) |
| Unstage a file, keep the change | `git restore --staged app.txt` | Yes |
| Get a file back as it was in an older commit | `git restore --source=HEAD~1 app.txt` | Yes: only changes your working tree |
| Fix the last commit's message or add a forgotten file | `git commit --amend` | No: rewrites the commit |
| Undo the last commit, keep its changes staged | `git reset --soft HEAD~1` | No |
| Throw away local commits and match the remote | `git fetch && git reset --hard origin/main` | Destroys local work: check `git status` and `git log` first |
| Undo a commit that's already pushed | `git revert <sha>` | Yes: adds a new commit |
| Undo a merge that's already pushed | `git revert -m 1 <merge-sha>` | Yes, but read the section after next |
| Stop tracking a file, keep it on disk | `git rm --cached config.local.yml`, add it to `.gitignore`, commit | Yes |
| Get back a commit after a bad reset, rebase or branch delete | `git reflog`, then `git branch rescue <sha>` | Yes |

The rule behind the last column: **never rewrite commits other people may have pulled** (amend, reset, rebase on a shared branch). Rewrite your own unpushed work freely; on shared branches, add new commits that undo old ones (`revert`).

## Rescuing "lost" work with the reflog

```text
$ git reset --hard HEAD~1
HEAD is now at 66992ef base
$ git reflog
66992ef HEAD@{0}: reset: moving to HEAD~1
df7c614 HEAD@{1}: commit: feature work
66992ef HEAD@{2}: commit (initial): base
$ git branch rescue df7c614        # the "lost" commit is on a branch again
```

- **Deleted branch**: `git branch -D` prints the SHA it deleted (`Deleted branch tmp (was 24376aa).`); `git branch tmp 24376aa` brings it back.
- **Rebase gone wrong**: `git reset --hard ORIG_HEAD` right after it, or find the pre-rebase position in the reflog.
- **Dropped stash**: `git stash drop` prints the SHA (`Dropped refs/stash@{0} (c9410f7…)`), and `git stash apply c9410f7` restores it. If that output is gone, `git fsck --unreachable | grep commit` lists the candidates.
- What the reflog can't save: changes that were never committed or stashed. Commit early, even as a WIP commit you'll squash later.

## Merge and rebase

```plaintext
 before:          A───B───C      main
                       \
                        D───E    feature

 git merge:       A───B───C───M  main (M has two parents)
                       \     /
                        D───E

 git rebase:      A───B───C───D'──E'   feature; main stays at C
                                       (new commits, new SHAs)
```

- **Merge** joins two histories with a merge commit; nothing is rewritten. **Rebase** replays your commits on top of another branch, producing new commits and a straight history.
- Rebase your own feature branch onto the latest main before opening or updating a merge request: `git fetch && git rebase origin/main`. Don't rebase a branch others are building on.
- `git pull --rebase` avoids a merge commit every time you pull your own branch; `git config --global pull.rebase true` makes it the default.
- Clean up a branch before review with fixup commits and autosquash. In the test, `git commit --fixup <sha>` created `fixup! add login`, and the rebase folded it into `add login`:

```bash
git commit --fixup <sha>                 # "this belongs to that earlier commit"
git rebase -i --autosquash origin/main   # folds the fixups into their targets
```

- `git rebase --onto <newbase> <oldbase> <branch>` moves a branch that was started from the wrong place.

## Reverting a merge, and the trap that follows

`git revert -m 1 <merge-sha>` undoes everything a merge brought in. `-m 1` means "compare against the first parent", the branch you merged into.

```plaintext
 main     A───────M───R───M2
           \     /       /
 feature    D───E───────F
```

The trap: after `R` (the revert of merge `M`), Git still considers `D` and `E` **merged**. Merging the branch again with no new commits answers `Already up to date.` Merging it after a fix `F` only brings in `F`; in the test, where `F` touched the file the revert had deleted, it stopped with `CONFLICT (modify/delete): login.txt deleted in HEAD and modified in feature/login`.

To restore the feature, **revert the revert first** (`git revert <sha-of-R>`), which puts `D` and `E` back, then merge the fixes on top.

## Force-pushing safely

After rewriting a pushed branch you have to force-push. The test had Alice amend a commit while Bob had already pushed on top of the old one:

```text
$ git push origin main
 ! [rejected]        main -> main (fetch first)
$ git push --force-with-lease origin main
 ! [rejected]        main -> main (stale info)
$ git fetch
$ git push --force-with-lease --force-if-includes origin main
 ! [rejected]        main -> main (remote ref updated since checkout)
$ git push --force-with-lease origin main
 + 179b09d...8be2b6b main -> main (forced update)      # Bob's commit is gone
```

- **`--force-with-lease`** refuses if the remote moved since your last fetch, so it protects you only until you fetch. After the `git fetch` above, it went through and silently erased Bob's commit. IDEs that fetch in the background cause exactly this.
- **`--force-if-includes`** (Git 2.30+) also checks that the commits you fetched are part of what you're pushing, which caught the case. Use both: `git config --global alias.pushf 'push --force-with-lease --force-if-includes'`.
- Never use plain `--force` on a shared branch.

## Conflicts

With `merge.conflictStyle zdiff3` (Git 2.35+), each conflict also shows the common ancestor. The real markers for the same conflict (line `shared` changed to `main` on one branch and to `topic` on the other), first as a merge, then as a rebase:

```text
$ git merge topic                   # on main
<<<<<<< HEAD
main
||||||| 15483ec
shared
=======
topic
>>>>>>> topic

$ git rebase main                   # on topic
<<<<<<< HEAD
main
||||||| parent of 8baf5ea (topic change)
shared
=======
topic
>>>>>>> 8baf5ea (topic change)
```

- `git status` lists the conflicted files; edit, `git add`, then `git merge --continue` or `git rebase --continue`. `--abort` returns to where you started.
- **`--ours` and `--theirs` swap meaning during a rebase.** A rebase replays your commits onto the other branch, so `HEAD` is the other branch. Tested with the conflict above:

| You ran | `git checkout --ours f.txt` keeps | `git checkout --theirs f.txt` keeps |
|---|---|---|
| On `main`: `git merge topic` | `main` (where you are) | `topic` |
| On `topic`: `git rebase main` | `main` (**not** where you started) | `topic` (your own commit) |

- `git config --global rerere.enabled true` records how you resolved a conflict and replays it when the same conflict appears again, for instance on repeated rebases.

## Finding when and why something changed

```bash
git log --oneline --graph --all            # the shape of history
git log -p -- path/to/file                 # every change to one file, with diffs
git log -S 'max_connections' --oneline     # commits that added or removed this string
git blame -w -C path/to/file               # last change per line; -w ignores whitespace, -C follows lines copied from other files
git show <sha>                             # one commit in full
```

When you know a good and a bad version but not which commit broke it, **bisect** binary-searches the history; with a test command it does it unattended:

```bash
git bisect start <bad-sha> <good-sha>
git bisect run ./scripts/test.sh   # exit 0 = good, 1-127 = bad, 125 = skip this commit
git bisect reset
```

In the test, 20 commits with a bug introduced in `change 13`, bisect ran the test five times:

```text
Bisecting: 9 revisions left to test after this (roughly 3 steps)
...
d43117655c9c01c13d7d529f4d1cd191c67f0330 is the first 'bad' commit
    change 13
bisect found first 'bad' commit
```

Each run halves the range, so a thousand commits need about ten runs. `git log -S 'bug'` pointed at the same commit.

## Tags, releases and hotfixes

```bash
git tag -a v1.4.2 -m "Release 1.4.2"   # annotated: has author, date, message
git push origin main                    # pushed the branch, no tags
git push --follow-tags origin main      # also pushes annotated tags on the pushed commits
git describe --tags                     # v1.4.2-3-g35883c4: 3 commits after v1.4.2
```

- Use **annotated tags** for releases, and semantic versions (`MAJOR.MINOR.PATCH`). Deploy from tags or commit SHAs, never from "whatever main is now".
- **Hotfix on an older release** without touching your current work: `git worktree add -b hotfix/1.4.3 ../hotfix v1.4.2` checks out a second working directory on a new branch from the tag (`Preparing worktree (new branch 'hotfix/1.4.3')`). Fix there, tag `v1.4.3`, then bring the fix to main with `git cherry-pick -x <sha>`; `-x` appends `(cherry picked from commit 268116c…)` to the message so anyone can trace it. `git worktree remove ../hotfix` cleans up.

## Error messages and what they mean

| Message | Cause | Fix |
|---|---|---|
| `! [rejected] main -> main (fetch first)` | Someone pushed since you last pulled | `git pull --rebase`, then push |
| `Your branch and 'origin/main' have diverged` | Both sides have commits the other lacks (`git status -sb`: `[ahead 1, behind 1]`) | `git pull --rebase`, or merge |
| `fatal: Need to specify how to reconcile divergent branches.` | `git pull` on diverged branches with no `pull.rebase` or `pull.ff` setting | Set `pull.rebase true` once, or pass `--rebase` |
| `fatal: Not possible to fast-forward, aborting.` | `--ff-only` (or `pull.ff only`) and the branches diverged | Rebase or merge explicitly |
| `error: cannot pull with rebase: You have unstaged changes.` | Uncommitted changes in the working tree | Commit or `git stash` first |
| `fatal: a branch is expected, got tag 'v1.0.0'` | `git switch` only switches to branches | `git switch --detach v1.0.0` to look, `git switch -c fix-1 v1.0.0` to work |
| `HEAD detached at v1.0.0` | You're on a commit, not a branch; new commits here belong to no branch | `git switch -c <new-branch>` before committing, or rescue them from the reflog |
| `fatal: refusing to merge unrelated histories` | The two branches share no commit, typically a remote created with its own README | Only if joining them is intended: `git merge --allow-unrelated-histories` |
| `fatal: pathspec 'x' did not match any files` | Typo, or a path relative to the wrong directory | `git status` from the repository root |

## Secrets, large files and cleanup

- Never commit secrets, even "temporarily". Deleting the file in a later commit leaves it in history. If it happens, rotate the secret first, then clean up ([what to do](/knowledge/tls-certificates-secrets/#when-a-secret-leaks)).
- `git filter-repo` (a separate tool: the `git-filter-repo` package) rewrites history to remove a file everywhere; it replaces `filter-branch`. Everyone must re-clone or reset afterwards, and existing forks and clones keep the old data.
- `.gitignore` only affects untracked files: a committed file stays tracked until `git rm --cached` (the test showed `D  config.local.yml` staged while the file stayed on disk).
- Large binaries bloat every clone forever. Store them elsewhere (an artifact registry, S3) or use Git LFS.
- `git clean -fdx` deletes every untracked **and ignored** file, including local config and build caches. Always run `git clean -ndx` first: in the test it listed `Would remove config.local.yml`, the file that had just been untracked to keep it.

## A branching strategy that works for most teams

- **Trunk-based**: short-lived branches (a day or two), merged into a protected `main` through merge requests with CI and review. Long-lived branches drift and turn every merge into a project.
- Releases come from tags on `main`; long-lived release branches exist only for versions you actively maintain.
- Protect `main` and release branches: no direct pushes, no force-pushes, required pipeline success. GitLab's protected branches and tags also decide which pipelines get protected CI variables ([GitLab CI](/knowledge/gitlab-ci-runners/#variables-and-secrets)).
- Keep commits small and messages useful: a subject line saying what changes, and a body saying why.

## Settings worth turning on

```bash
git config --global init.defaultBranch main
git config --global pull.rebase true
git config --global push.autoSetupRemote true     # first push of a new branch sets its upstream (2.37+)
git config --global fetch.prune true              # forget remote branches that were deleted
git config --global merge.conflictStyle zdiff3
git config --global rerere.enabled true
# Sign commits with your SSH key (2.34+), so GitLab can show them as verified
git config --global gpg.format ssh
git config --global user.signingKey ~/.ssh/id_ed25519.pub
git config --global commit.gpgSign true
```

## Going further

- **Hooks**: the pre-commit framework for linters, formatters and secret scanning before anything is committed.
- **Big repositories**: partial clone (`--filter=blob:none`), sparse checkout, and `git maintenance start` for background housekeeping.
- **Ignoring bulk reformatting in blame**: list those commits in a file and set `blame.ignoreRevsFile`.
- **Submodules versus subtrees** for sharing code between repositories, and why a package registry is often better than either.
- **Internals**: *Pro Git* (free at git-scm.com), especially the chapter on Git objects, explains why all of the above works the way it does.
