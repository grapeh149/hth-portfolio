---
title: "Git cho DevOps: hoàn tác sai lầm, cứu lại công việc bị mất, rebase an toàn, và tìm commit gây lỗi"
summary: Git lưu lịch sử thế nào (kèm sơ đồ bốn nơi chứa thay đổi và merge so với rebase), bảng "cần hoàn tác X" với đúng lệnh cho từng trường hợp, cứu commit, branch và stash bằng reflog, revert một merge và cái bẫy theo sau, force-push an toàn, xung đột và việc ours/theirs bị đảo nghĩa, bisect, tag và hotfix, các thông báo lỗi hay gặp và ý nghĩa của chúng, chiến lược branch, và những thiết lập nên bật.
---

Dành cho người đã commit, tạo branch và push hằng ngày và muốn sửa sai mà không sợ; không cần biết gì thêm. Mọi tình huống và thông báo trích trong bài được chạy lại ngày 2026-11-23 với Git 2.56.1 trong các repo nháp, tắt cấu hình global để giá trị mặc định đúng là của Git. Lệnh nào cần Git mới hơn khoảng 2.30 đều được ghi rõ.

## Git lưu lịch sử thế nào

- Một **commit** là ảnh chụp toàn bộ cây thư mục cộng metadata và con trỏ tới (các) commit cha. ID của nó (SHA) là hash của tất cả những thứ đó, nên đổi bất cứ gì trong commit, kể cả message, đều tạo ra một commit khác.
- Một **branch** là con trỏ di chuyển được, trỏ tới một commit. Một **tag** là con trỏ cố định. `HEAD` là commit bạn đang đứng, thường thông qua một branch; đứng trên một commit không có branch thì gọi là **detached HEAD**.
- `origin/main` là một **remote-tracking branch**: bản sao cục bộ của vị trí `main` trên remote ở lần `git fetch` gần nhất. Branch mà branch của bạn theo dõi gọi là **upstream**. `git pull` là `fetch` rồi `merge` hoặc `rebase`.
- **Fast-forward** là khi branch đích không có commit riêng, nên Git chỉ dời con trỏ lên trước mà không tạo merge commit.
- Commit không còn nằm trên branch nào không bị xoá ngay. **Reflog** nhớ `HEAD` và từng branch đã trỏ tới đâu; các mục không còn tới được hết hạn sau 30 ngày theo mặc định (`gc.reflogExpireUnreachable`), các mục còn tới được sau 90 ngày (`gc.reflogExpire`).

Thay đổi đi qua bốn nơi:

```plaintext
 working tree     index            repo cục bộ      remote
 (file)           (staging)        (.git)           (origin)
     │                │                │                │
     ├─── git add ───▶│                │                │
     │                ├── git commit ─▶│                │
     │                │                ├─── git push ──▶│
     │                │                │◀── git fetch ──┤
     │◀─ git restore ─┤                │                │
     │◀── git switch / merge / reset ──┤                │
```

## Hoàn tác: lệnh nào cho trường hợp nào

| Tình huống | Lệnh | An toàn sau khi đã push? |
|---|---|---|
| Bỏ thay đổi chưa commit của một file | `git restore app.txt` | Có (chưa push gì) |
| Bỏ staging một file, giữ thay đổi | `git restore --staged app.txt` | Có |
| Lấy lại một file như ở commit cũ hơn | `git restore --source=HEAD~1 app.txt` | Có: chỉ đổi working tree |
| Sửa message của commit cuối hoặc thêm file bị quên | `git commit --amend` | Không: viết lại commit |
| Huỷ commit cuối, giữ thay đổi ở trạng thái staged | `git reset --soft HEAD~1` | Không |
| Bỏ các commit cục bộ và khớp với remote | `git fetch && git reset --hard origin/main` | Xoá công việc cục bộ: kiểm `git status` và `git log` trước |
| Hoàn tác một commit đã push | `git revert <sha>` | Có: thêm một commit mới |
| Hoàn tác một merge đã push | `git revert -m 1 <merge-sha>` | Có, nhưng đọc phần sau phần kế tiếp |
| Thôi theo dõi một file, giữ nó trên đĩa | `git rm --cached config.local.yml`, thêm vào `.gitignore`, commit | Có |
| Lấy lại commit sau khi reset, rebase hoặc xoá branch nhầm | `git reflog`, rồi `git branch rescue <sha>` | Có |

Quy tắc đằng sau cột cuối: **không bao giờ viết lại commit mà người khác có thể đã pull về** (amend, reset, rebase trên branch dùng chung). Viết lại công việc chưa push của mình thì thoải mái; trên branch dùng chung, hãy thêm commit mới để hoàn tác commit cũ (`revert`).

## Cứu công việc "bị mất" bằng reflog

```text
$ git reset --hard HEAD~1
HEAD is now at 66992ef base
$ git reflog
66992ef HEAD@{0}: reset: moving to HEAD~1
df7c614 HEAD@{1}: commit: feature work
66992ef HEAD@{2}: commit (initial): base
$ git branch rescue df7c614        # commit "bị mất" lại nằm trên một branch
```

- **Branch bị xoá**: `git branch -D` in ra SHA nó vừa xoá (`Deleted branch tmp (was 24376aa).`); `git branch tmp 24376aa` đưa nó trở lại.
- **Rebase hỏng**: `git reset --hard ORIG_HEAD` ngay sau đó, hoặc tìm vị trí trước rebase trong reflog.
- **Stash bị drop**: `git stash drop` in ra SHA (`Dropped refs/stash@{0} (c9410f7…)`), và `git stash apply c9410f7` khôi phục nó. Nếu output đó đã trôi mất, `git fsck --unreachable | grep commit` liệt kê các ứng viên.
- Thứ reflog không cứu được: những thay đổi chưa từng được commit hay stash. Hãy commit sớm, kể cả commit WIP sẽ gộp lại sau.

## Merge và rebase

```plaintext
 trước:           A───B───C      main
                       \
                        D───E    feature

 git merge:       A───B───C───M  main (M có hai cha)
                       \     /
                        D───E

 git rebase:      A───B───C───D'──E'   feature; main vẫn ở C
                                       (commit mới, SHA mới)
```

- **Merge** nối hai lịch sử bằng một merge commit; không viết lại gì. **Rebase** phát lại các commit của bạn lên trên một branch khác, sinh ra commit mới và lịch sử thẳng hàng.
- Rebase branch tính năng của mình lên main mới nhất trước khi mở hoặc cập nhật merge request: `git fetch && git rebase origin/main`. Đừng rebase branch mà người khác đang làm việc dựa trên.
- `git pull --rebase` tránh việc sinh merge commit mỗi lần pull branch của chính mình; `git config --global pull.rebase true` biến nó thành mặc định.
- Dọn dẹp branch trước khi review bằng fixup commit và autosquash. Trong lần thử, `git commit --fixup <sha>` tạo ra `fixup! add login`, và lần rebase gộp nó vào `add login`:

```bash
git commit --fixup <sha>                 # "cái này thuộc về commit trước đó"
git rebase -i --autosquash origin/main   # gộp các fixup vào đúng commit đích
```

- `git rebase --onto <base-mới> <base-cũ> <branch>` dời một branch được tạo từ nhầm chỗ.

## Revert một merge, và cái bẫy theo sau

`git revert -m 1 <merge-sha>` hoàn tác mọi thứ mà một lần merge đã mang vào. `-m 1` nghĩa là "so với cha thứ nhất", tức branch bạn đã merge vào.

```plaintext
 main     A───────M───R───M2
           \     /       /
 feature    D───E───────F
```

Cái bẫy: sau `R` (revert của merge `M`), Git vẫn coi `D` và `E` là **đã được merge**. Merge lại branch khi chưa có commit mới, Git trả lời `Already up to date.` Merge sau khi có bản sửa `F` thì chỉ mang vào `F`; trong lần thử, `F` sửa đúng file mà lần revert đã xoá, nên merge dừng lại với `CONFLICT (modify/delete): login.txt deleted in HEAD and modified in feature/login`.

Muốn khôi phục tính năng, hãy **revert chính commit revert trước** (`git revert <sha-của-R>`), việc này đưa `D` và `E` trở lại, rồi mới merge các bản sửa lên trên.

## Force-push an toàn

Sau khi viết lại một branch đã push, bạn phải force-push. Lần thử cho Alice amend một commit trong khi Bob đã push lên trên commit cũ:

```text
$ git push origin main
 ! [rejected]        main -> main (fetch first)
$ git push --force-with-lease origin main
 ! [rejected]        main -> main (stale info)
$ git fetch
$ git push --force-with-lease --force-if-includes origin main
 ! [rejected]        main -> main (remote ref updated since checkout)
$ git push --force-with-lease origin main
 + 179b09d...8be2b6b main -> main (forced update)      # commit của Bob đã mất
```

- **`--force-with-lease`** từ chối nếu remote đã thay đổi kể từ lần fetch gần nhất, nên nó chỉ bảo vệ bạn cho tới khi bạn fetch. Sau lệnh `git fetch` ở trên, nó cho qua và lặng lẽ xoá commit của Bob. IDE tự fetch chạy ngầm gây ra đúng tình huống này.
- **`--force-if-includes`** (Git 2.30+) kiểm thêm rằng các commit vừa fetch đã nằm trong thứ bạn đang push, và nó bắt được trường hợp trên. Dùng cả hai: `git config --global alias.pushf 'push --force-with-lease --force-if-includes'`.
- Đừng bao giờ dùng `--force` trần trên branch dùng chung.

## Xung đột

Với `merge.conflictStyle zdiff3` (Git 2.35+), mỗi xung đột hiện thêm tổ tiên chung. Marker thật của cùng một xung đột (dòng `shared` bị đổi thành `main` ở branch này và `topic` ở branch kia), lần đầu khi merge, lần sau khi rebase:

```text
$ git merge topic                   # đang ở main
<<<<<<< HEAD
main
||||||| 15483ec
shared
=======
topic
>>>>>>> topic

$ git rebase main                   # đang ở topic
<<<<<<< HEAD
main
||||||| parent of 8baf5ea (topic change)
shared
=======
topic
>>>>>>> 8baf5ea (topic change)
```

- `git status` liệt kê các file xung đột; sửa, `git add`, rồi `git merge --continue` hoặc `git rebase --continue`. `--abort` đưa bạn về chỗ ban đầu.
- **`--ours` và `--theirs` đổi nghĩa khi rebase.** Rebase phát lại commit của bạn lên branch kia, nên `HEAD` là branch kia. Thử với xung đột ở trên:

| Lệnh đã chạy | `git checkout --ours f.txt` giữ | `git checkout --theirs f.txt` giữ |
|---|---|---|
| Đang ở `main`: `git merge topic` | `main` (nơi bạn đang đứng) | `topic` |
| Đang ở `topic`: `git rebase main` | `main` (**không phải** nơi bạn bắt đầu) | `topic` (commit của chính bạn) |

- `git config --global rerere.enabled true` ghi nhớ cách bạn đã giải một xung đột và tự áp lại khi cùng xung đột đó xuất hiện lần nữa, ví dụ khi rebase nhiều lần.

## Tìm xem cái gì đã đổi, khi nào và vì sao

```bash
git log --oneline --graph --all            # hình dạng của lịch sử
git log -p -- path/to/file                 # mọi thay đổi của một file, kèm diff
git log -S 'max_connections' --oneline     # các commit đã thêm hoặc xoá chuỗi này
git blame -w -C path/to/file               # lần sửa gần nhất của từng dòng; -w bỏ qua khoảng trắng, -C lần theo dòng chép từ file khác
git show <sha>                             # xem đầy đủ một commit
```

Khi biết một phiên bản tốt và một phiên bản lỗi nhưng không biết commit nào gây lỗi, **bisect** tìm nhị phân trong lịch sử; có lệnh test thì nó tự làm hết:

```bash
git bisect start <sha-lỗi> <sha-tốt>
git bisect run ./scripts/test.sh   # thoát 0 = tốt, 1-127 = lỗi, 125 = bỏ qua commit này
git bisect reset
```

Trong lần thử, 20 commit với lỗi xuất hiện ở `change 13`, bisect chạy test năm lần:

```text
Bisecting: 9 revisions left to test after this (roughly 3 steps)
...
d43117655c9c01c13d7d529f4d1cd191c67f0330 is the first 'bad' commit
    change 13
bisect found first 'bad' commit
```

Mỗi lần chạy chia đôi khoảng tìm, nên một nghìn commit cần khoảng mười lần. `git log -S 'bug'` cũng chỉ ra đúng commit đó.

## Tag, release và hotfix

```bash
git tag -a v1.4.2 -m "Release 1.4.2"   # annotated: có tác giả, ngày, message
git push origin main                    # đẩy branch, không đẩy tag
git push --follow-tags origin main      # đẩy thêm các annotated tag nằm trên các commit được push
git describe --tags                     # v1.4.2-3-g35883c4: 3 commit sau v1.4.2
```

- Dùng **annotated tag** cho release, và đánh phiên bản theo semantic versioning (`MAJOR.MINOR.PATCH`). Deploy từ tag hoặc SHA của commit, đừng bao giờ deploy "main lúc này đang là gì".
- **Hotfix cho một bản release cũ** mà không đụng tới việc đang làm: `git worktree add -b hotfix/1.4.3 ../hotfix v1.4.2` checkout thêm một thư mục làm việc trên branch mới tạo từ tag (`Preparing worktree (new branch 'hotfix/1.4.3')`). Sửa ở đó, tag `v1.4.3`, rồi đưa bản sửa về main bằng `git cherry-pick -x <sha>`; `-x` thêm dòng `(cherry picked from commit 268116c…)` vào message để ai cũng lần ra nguồn gốc. `git worktree remove ../hotfix` để dọn.

## Các thông báo lỗi và ý nghĩa

| Thông báo | Nguyên nhân | Cách xử lý |
|---|---|---|
| `! [rejected] main -> main (fetch first)` | Có người đã push kể từ lần pull gần nhất của bạn | `git pull --rebase`, rồi push |
| `Your branch and 'origin/main' have diverged` | Hai bên đều có commit mà bên kia không có (`git status -sb`: `[ahead 1, behind 1]`) | `git pull --rebase`, hoặc merge |
| `fatal: Need to specify how to reconcile divergent branches.` | `git pull` trên hai branch đã phân kỳ mà chưa đặt `pull.rebase` hay `pull.ff` | Đặt `pull.rebase true` một lần, hoặc truyền `--rebase` |
| `fatal: Not possible to fast-forward, aborting.` | Dùng `--ff-only` (hoặc `pull.ff only`) khi hai branch đã phân kỳ | Rebase hoặc merge một cách tường minh |
| `error: cannot pull with rebase: You have unstaged changes.` | Working tree còn thay đổi chưa commit | Commit hoặc `git stash` trước |
| `fatal: a branch is expected, got tag 'v1.0.0'` | `git switch` chỉ chuyển sang branch | `git switch --detach v1.0.0` để xem, `git switch -c fix-1 v1.0.0` để làm việc |
| `HEAD detached at v1.0.0` | Bạn đang đứng trên một commit, không phải branch; commit mới ở đây không thuộc branch nào | `git switch -c <branch-mới>` trước khi commit, hoặc cứu chúng từ reflog |
| `fatal: refusing to merge unrelated histories` | Hai branch không có commit chung, thường do remote được tạo kèm README riêng | Chỉ khi thật sự muốn nối chúng: `git merge --allow-unrelated-histories` |
| `fatal: pathspec 'x' did not match any files` | Gõ sai, hoặc đường dẫn tính từ nhầm thư mục | `git status` từ thư mục gốc của repo |

## Secret, file lớn và dọn dẹp

- Đừng bao giờ commit secret, kể cả "tạm thời". Xoá file ở commit sau vẫn để nó lại trong lịch sử. Nếu lỡ xảy ra, hãy xoay vòng secret trước, rồi mới dọn dẹp ([cần làm gì](/vi/knowledge/tls-certificates-secrets/#khi-secret-bị-lộ)).
- `git filter-repo` (công cụ riêng: gói `git-filter-repo`) viết lại lịch sử để gỡ một file ở mọi nơi; nó thay cho `filter-branch`. Sau đó mọi người phải clone lại hoặc reset, và các bản fork, bản clone đã có vẫn giữ dữ liệu cũ.
- `.gitignore` chỉ áp cho file chưa được theo dõi: file đã commit vẫn được theo dõi cho tới khi `git rm --cached` (lần thử cho thấy `D  config.local.yml` đã được stage trong khi file vẫn nằm trên đĩa).
- File nhị phân lớn làm phình mọi bản clone mãi mãi. Hãy lưu chúng ở chỗ khác (artifact registry, S3) hoặc dùng Git LFS.
- `git clean -fdx` xoá mọi file chưa theo dõi **và cả file bị ignore**, kể cả cấu hình cục bộ và cache build. Luôn chạy `git clean -ndx` trước: trong lần thử nó báo `Would remove config.local.yml`, chính file vừa bỏ theo dõi để giữ lại.

## Một chiến lược branch hợp với phần lớn các team

- **Trunk-based**: branch sống ngắn (một hai ngày), merge vào `main` được bảo vệ qua merge request có CI và review. Branch sống lâu sẽ lệch dần và biến mỗi lần merge thành một dự án.
- Release lấy từ tag trên `main`; release branch sống lâu chỉ tồn tại cho các phiên bản bạn còn bảo trì.
- Bảo vệ `main` và các release branch: không push thẳng, không force-push, bắt buộc pipeline thành công. Protected branch và protected tag của GitLab cũng quyết định pipeline nào được nhận biến CI protected ([GitLab CI](/vi/knowledge/gitlab-ci-runners/#biến-và-secret)).
- Giữ commit nhỏ và message hữu ích: dòng tiêu đề nói thay đổi gì, phần thân nói vì sao.

## Những thiết lập nên bật

```bash
git config --global init.defaultBranch main
git config --global pull.rebase true
git config --global push.autoSetupRemote true     # lần push đầu của branch mới tự đặt upstream (2.37+)
git config --global fetch.prune true              # quên các branch remote đã bị xoá
git config --global merge.conflictStyle zdiff3
git config --global rerere.enabled true
# Ký commit bằng SSH key (2.34+), để GitLab hiện commit là đã xác minh
git config --global gpg.format ssh
git config --global user.signingKey ~/.ssh/id_ed25519.pub
git config --global commit.gpgSign true
```

## Đi xa hơn

- **Hook**: framework pre-commit cho linter, formatter và quét secret trước khi bất cứ thứ gì được commit.
- **Repo lớn**: partial clone (`--filter=blob:none`), sparse checkout, và `git maintenance start` để dọn dẹp chạy ngầm.
- **Bỏ qua các commit format hàng loạt khi blame**: liệt kê chúng trong một file và đặt `blame.ignoreRevsFile`.
- **Submodule so với subtree** để chia sẻ code giữa các repo, và vì sao một package registry thường tốt hơn cả hai.
- **Bên trong Git**: *Pro Git* (miễn phí trên git-scm.com), nhất là chương về Git object, giải thích vì sao mọi thứ ở trên hoạt động như vậy.
