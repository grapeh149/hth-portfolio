---
title: "Git for DevOps: undoing mistakes, rescuing lost work, rebasing safely, and finding the commit that broke things"
summary: How Git stores history, a table of "I need to undo X" with the right command for each case, recovering commits and branches with the reflog, reverting a merge and the trap that follows, rebase versus merge and force-pushing safely, conflicts and the ours/theirs swap, bisect, tags and hotfixes, branching strategy, and the settings worth turning on.
category: cicd
tags: [Git, Version control, CI/CD, Troubleshooting]
created: 2026-11-22
---

Every scenario in this note (reflog rescues, reverting a merge, ours/theirs, autosquash, bisect, cherry-pick, force-with-lease, worktrees) was run with Git 2.56 in throwaway repositories, and the outputs quoted come from those runs. Commands that need a newer Git than about 2.30 say so.

## How Git stores history

- A **commit** is a snapshot of the whole tree plus metadata and a pointer to its parent commit(s). Its ID (SHA) is a hash of all that, so changing anything in a commit, even its message, creates a different commit.
- A **branch** is a movable pointer to one commit. A **tag** is a fixed pointer. `HEAD` is the commit (usually through a branch) you're on.
- Changes move through three places: the **working tree** (files on disk), the **index** or staging area (`git add`), and the **repository** (`git commit`).
- `origin/main` is your local copy of where `main` was on the remote at your last `git fetch`. `git pull` is `fetch` followed by `merge` (or `rebase`).
- Commits that are no longer on any branch aren't deleted right away. The **reflog** remembers where `HEAD` and every branch pointed; unreachable entries expire after 30 days by default (`gc.reflogExpireUnreachable`), reachable ones after 90.

## Undoing things: which command for which case

| Situation | Command | Safe after pushing? |
|---|---|---|
| Throw away uncommitted changes to a file | `git restore app.txt` | Yes (nothing was pushed) |
| Unstage a file, keep the change | `git restore --staged app.txt` | Yes |
| Fix the last commit's message or add a forgotten file | `git commit --amend` | No: rewrites the commit |
| Undo the last commit, keep its changes staged | `git reset --soft HEAD~1` | No |
| Throw away local commits and match the remote | `git fetch && git reset --hard origin/main` | Destroys local work: check `git status` and `git log` first |
| Undo a commit that's already pushed | `git revert <sha>` | Yes: adds a new commit |
| Undo a merge that's already pushed | `git revert -m 1 <merge-sha>` | Yes, but read the next section |
| Stop tracking a file, keep it on disk | `git rm --cached config.local.yml` and add it to `.gitignore` | Yes |
| Get back a commit after a bad reset, rebase or branch delete | `git reflog`, then `git branch rescue <sha>` | Yes |

The rule behind the "Safe after pushing?" column: **never rewrite commits other people may have pulled** (amend, reset, rebase on a shared branch). Rewrite your own unpushed work freely; on shared branches, add new commits that undo old ones (`revert`).

## Rescuing "lost" work with the reflog

```bash
git reset --hard HEAD~1          # oops: that commit is gone from the branch
git reflog                       # every position HEAD has been at, newest first
# 3f2a9c1 HEAD@{0}: reset: moving to HEAD~1
# 8be4d07 HEAD@{1}: commit: feature work
git branch rescue 8be4d07        # put a branch on it; the work is back
```

The same works for a deleted branch (`git branch -D` prints the SHA it deleted, and the reflog has it too), for a rebase that went wrong (`git reset --hard ORIG_HEAD` right after it, or find the pre-rebase position in the reflog), and for a dropped stash (`git fsck --unreachable | grep commit`). What the reflog can't save: changes that were never committed or stashed. Commit early, even as a WIP commit you'll squash later.

## Reverting a merge, and the trap that follows

`git revert -m 1 <merge-sha>` undoes everything a merge brought in. `-m 1` says "keep the first parent", which is the branch you merged into.

The trap: Git now considers that branch's commits **already merged**. Merging the same branch again brings nothing back, and Git answers `Already up to date.` Fixing the problem on the branch and merging again only brings in the fix, not the original work. To restore the feature, **revert the revert** (`git revert <sha-of-the-revert-commit>`; Git names that commit `Reapply "Merge feature/login"`), then merge any fixes on top.

## Rebase, merge, and force-pushing safely

- **Merge** joins two histories with a merge commit; nothing is rewritten. **Rebase** replays your commits on top of another branch, producing new commits with new SHAs and a straight history.
- Rebase your own feature branch onto the latest main before opening or updating a merge request: `git fetch && git rebase origin/main`. Don't rebase a branch others are building on.
- `git pull --rebase` avoids a merge commit every time you pull your own branch; `git config --global pull.rebase true` makes it the default.
- Clean up a branch before review with fixup commits and autosquash:

```bash
git commit --fixup <sha>                 # "this belongs to that earlier commit"
git rebase -i --autosquash origin/main   # folds the fixups into their targets
```

- After rewriting a pushed branch you must force-push. Use **`git push --force-with-lease`**, never plain `--force`. It refuses if the remote branch moved since you last fetched (`! [rejected] … (stale info)`), so you can't silently erase a teammate's commit. Add `--force-if-includes` (Git 2.30+): it also refuses when a background fetch (from an IDE, say) updated your remote-tracking branch without you integrating the new commits.
- `git rebase --onto <newbase> <oldbase> <branch>` moves a branch that was started from the wrong place.

## Conflicts

```text
<<<<<<< HEAD
the version on the branch you're on
||||||| base
the common ancestor (shown with merge.conflictStyle = zdiff3)
=======
the version being merged in
>>>>>>> feature/login
```

- `git status` lists the conflicted files; edit, `git add`, then `git merge --continue` or `git rebase --continue`. `--abort` returns to where you started.
- **`--ours` and `--theirs` swap meaning during a rebase.** In a merge, `ours` is your current branch. In a rebase, Git is replaying your commits onto the other branch, so `ours` is the branch you're rebasing **onto** and `theirs` is **your own** commit. `git checkout --theirs file` during a rebase keeps your version. Tested on a branch `topic` conflicting with `main`:

```text
merge  --ours   = topic        rebase --ours   = main
merge  --theirs = main         rebase --theirs = topic
```
- `git config --global merge.conflictStyle zdiff3` (Git 2.35+) shows the common ancestor in each conflict, which makes most conflicts much easier to resolve.
- `git config --global rerere.enabled true` records how you resolved a conflict and replays it when the same conflict appears again, for instance on repeated rebases.

## Finding when and why something changed

```bash
git log --oneline --graph --all            # the shape of history
git log -p -- path/to/file                 # every change to one file, with diffs
git log -S 'max_connections' --oneline     # commits that added or removed this string
git blame -w -C path/to/file               # who last changed each line (ignoring whitespace and moves)
git show <sha>                             # one commit in full
```

When you know a good and a bad version but not which commit broke it, **bisect** binary-searches the history; with a test command it does it unattended:

```bash
git bisect start <bad-sha> <good-sha>
git bisect run ./scripts/test.sh   # exit 0 = good, 1-127 = bad, 125 = skip this commit
git bisect reset
```

With a thousand commits in between, that's about ten test runs. In the test, `git bisect run` went through 20 commits and stopped at `change 13`, the one that introduced the bug, and `git log -S 'bug'` pointed at the same commit.

## Tags, releases and hotfixes

```bash
git tag -a v1.4.2 -m "Release 1.4.2"   # annotated: has author, date, message
git push origin v1.4.2                  # tags aren't pushed by plain git push
git describe --tags                     # v1.4.2-3-g8be4d07: 3 commits after v1.4.2
```

- Use **annotated tags** for releases, and semantic versions (`MAJOR.MINOR.PATCH`). Deploy from tags or commit SHAs, never from "whatever main is now".
- **Hotfix on an older release**: branch from the release tag, fix, tag `v1.4.3`, then bring the fix to main with `git cherry-pick -x <sha>`. `-x` appends `(cherry picked from commit …)` to the message, so anyone can trace where it came from.
- `git worktree add ../hotfix v1.4.2` checks out a second working directory from the same repository, so you can fix production without stashing or disturbing your current branch.

## A branching strategy that works for most teams

- **Trunk-based**: short-lived branches (a day or two), merged into a protected `main` through merge requests with CI and review. Long-lived branches drift and turn every merge into a project.
- Releases come from tags on `main`; long-lived release branches exist only for versions you actively maintain.
- Protect `main` and release branches: no direct pushes, no force-pushes, required pipeline success. GitLab's protected branches and protected tags also decide which pipelines get protected CI variables ([GitLab CI](/knowledge/gitlab-ci-runners/#variables-and-secrets)).
- Keep commits small and messages useful: a subject line saying what changes, and a body saying why.

## Secrets and large files

- Never commit secrets, even "temporarily". Deleting the file in a later commit leaves it in history. If it happens, rotate the secret first, then clean up ([what to do](/knowledge/tls-certificates-secrets/#when-a-secret-leaks)).
- `git filter-repo` rewrites history to remove a file everywhere (it replaces the old `filter-branch`). Everyone must re-clone or reset afterwards, and forks and clones keep the old data.
- `.gitignore` only affects untracked files: a file already committed stays tracked until `git rm --cached`.
- Large binaries bloat every clone forever. Store them elsewhere (an artifact registry, S3) or use Git LFS.
- `git clean -fdx` deletes every untracked and ignored file, including local config and build caches. Run `git clean -ndx` (dry run) first.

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
- **Submodules versus subtrees** for sharing code between repositories, and why a package registry is often better than either.
- **Internals**: *Pro Git* (free at git-scm.com), especially the chapter on Git objects, explains why all of the above works the way it does.
