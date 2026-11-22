---
title: "Git cho DevOps: hoàn tác sai lầm, cứu lại công việc bị mất, rebase an toàn, và tìm commit gây lỗi"
summary: Git lưu lịch sử thế nào, bảng "cần hoàn tác X" với đúng lệnh cho từng trường hợp, cứu commit và branch bằng reflog, revert một merge và cái bẫy theo sau, rebase so với merge và force-push an toàn, xung đột và việc ours/theirs bị đảo nghĩa, bisect, tag và hotfix, chiến lược branch, và những thiết lập nên bật.
---

Mọi tình huống trong bài (cứu lại bằng reflog, revert một merge, ours/theirs, autosquash, bisect, cherry-pick, force-with-lease, worktree) đã được chạy với Git 2.56 trong các repo nháp, và các output trích dẫn lấy từ những lần chạy đó. Lệnh nào cần Git mới hơn khoảng 2.30 đều được ghi rõ.

## Git lưu lịch sử thế nào

- Một **commit** là ảnh chụp toàn bộ cây thư mục cộng metadata và con trỏ tới (các) commit cha. ID của nó (SHA) là hash của tất cả những thứ đó, nên đổi bất cứ gì trong commit, kể cả message, đều tạo ra một commit khác.
- Một **branch** là con trỏ di chuyển được, trỏ tới một commit. Một **tag** là con trỏ cố định. `HEAD` là commit (thường thông qua một branch) mà bạn đang đứng.
- Thay đổi đi qua ba chỗ: **working tree** (file trên đĩa), **index** hay vùng staging (`git add`), và **repository** (`git commit`).
- `origin/main` là bản sao cục bộ của vị trí `main` trên remote ở lần `git fetch` gần nhất. `git pull` là `fetch` rồi `merge` (hoặc `rebase`).
- Commit không còn nằm trên branch nào không bị xoá ngay. **Reflog** nhớ `HEAD` và từng branch đã trỏ tới đâu; các mục không còn tới được sẽ hết hạn sau 30 ngày theo mặc định (`gc.reflogExpireUnreachable`), các mục còn tới được sau 90 ngày.

## Hoàn tác: lệnh nào cho trường hợp nào

| Tình huống | Lệnh | An toàn sau khi đã push? |
|---|---|---|
| Bỏ thay đổi chưa commit của một file | `git restore app.txt` | Có (chưa push gì) |
| Bỏ staging một file, giữ thay đổi | `git restore --staged app.txt` | Có |
| Sửa message của commit cuối hoặc thêm file bị quên | `git commit --amend` | Không: viết lại commit |
| Huỷ commit cuối, giữ thay đổi ở trạng thái staged | `git reset --soft HEAD~1` | Không |
| Bỏ các commit cục bộ và khớp với remote | `git fetch && git reset --hard origin/main` | Xoá công việc cục bộ: kiểm `git status` và `git log` trước |
| Hoàn tác một commit đã push | `git revert <sha>` | Có: thêm một commit mới |
| Hoàn tác một merge đã push | `git revert -m 1 <merge-sha>` | Có, nhưng đọc phần tiếp theo |
| Thôi theo dõi một file, giữ nó trên đĩa | `git rm --cached config.local.yml` rồi thêm vào `.gitignore` | Có |
| Lấy lại commit sau khi reset, rebase hoặc xoá branch nhầm | `git reflog`, rồi `git branch rescue <sha>` | Có |

Quy tắc đằng sau cột "An toàn sau khi đã push?": **không bao giờ viết lại commit mà người khác có thể đã pull về** (amend, reset, rebase trên branch dùng chung). Viết lại công việc chưa push của mình thì thoải mái; trên branch dùng chung, hãy thêm commit mới để hoàn tác commit cũ (`revert`).

## Cứu công việc "bị mất" bằng reflog

```bash
git reset --hard HEAD~1          # lỡ tay: commit đó biến khỏi branch
git reflog                       # mọi vị trí HEAD từng đứng, mới nhất trước
# 3f2a9c1 HEAD@{0}: reset: moving to HEAD~1
# 8be4d07 HEAD@{1}: commit: feature work
git branch rescue 8be4d07        # đặt một branch lên nó; công việc đã trở lại
```

Cách này cũng dùng được cho branch bị xoá (`git branch -D` in ra SHA nó vừa xoá, và reflog cũng có), cho một lần rebase hỏng (`git reset --hard ORIG_HEAD` ngay sau đó, hoặc tìm vị trí trước rebase trong reflog), và cho stash bị drop (`git fsck --unreachable | grep commit`). Thứ reflog không cứu được: những thay đổi chưa từng được commit hay stash. Hãy commit sớm, kể cả commit WIP sẽ gộp lại sau.

## Revert một merge, và cái bẫy theo sau

`git revert -m 1 <merge-sha>` hoàn tác mọi thứ mà một lần merge đã mang vào. `-m 1` nghĩa là "giữ cha thứ nhất", tức branch bạn đã merge vào.

Cái bẫy: Git giờ coi các commit của branch đó là **đã được merge**. Merge lại chính branch đó không mang gì trở lại, và Git trả lời `Already up to date.` Sửa lỗi trên branch rồi merge lại cũng chỉ mang vào bản sửa, không mang công việc ban đầu. Muốn khôi phục tính năng, hãy **revert chính commit revert** (`git revert <sha-của-commit-revert>`; Git đặt tên commit đó là `Reapply "Merge feature/login"`), rồi merge các bản sửa lên trên.

## Rebase, merge, và force-push an toàn

- **Merge** nối hai lịch sử bằng một merge commit; không viết lại gì. **Rebase** phát lại các commit của bạn lên trên một branch khác, sinh ra commit mới với SHA mới và lịch sử thẳng hàng.
- Rebase branch tính năng của mình lên main mới nhất trước khi mở hoặc cập nhật merge request: `git fetch && git rebase origin/main`. Đừng rebase branch mà người khác đang làm việc dựa trên.
- `git pull --rebase` tránh việc sinh merge commit mỗi lần pull branch của chính mình; `git config --global pull.rebase true` biến nó thành mặc định.
- Dọn dẹp branch trước khi review bằng fixup commit và autosquash:

```bash
git commit --fixup <sha>                 # "cái này thuộc về commit trước đó"
git rebase -i --autosquash origin/main   # gộp các fixup vào đúng commit đích
```

- Sau khi viết lại một branch đã push, bạn phải force-push. Hãy dùng **`git push --force-with-lease`**, đừng bao giờ dùng `--force` trần. Nó từ chối nếu branch trên remote đã thay đổi kể từ lần fetch gần nhất của bạn (`! [rejected] … (stale info)`), nên bạn không thể lặng lẽ xoá mất commit của đồng nghiệp. Thêm `--force-if-includes` (Git 2.30+): nó còn từ chối khi một lần fetch chạy ngầm (từ IDE chẳng hạn) đã cập nhật remote-tracking branch mà bạn chưa tích hợp các commit mới.
- `git rebase --onto <base-mới> <base-cũ> <branch>` dời một branch được tạo từ nhầm chỗ.

## Xung đột

```text
<<<<<<< HEAD
phiên bản trên branch bạn đang đứng
||||||| base
tổ tiên chung (hiện khi đặt merge.conflictStyle = zdiff3)
=======
phiên bản đang được merge vào
>>>>>>> feature/login
```

- `git status` liệt kê các file xung đột; sửa, `git add`, rồi `git merge --continue` hoặc `git rebase --continue`. `--abort` đưa bạn về chỗ ban đầu.
- **`--ours` và `--theirs` đổi nghĩa khi rebase.** Khi merge, `ours` là branch bạn đang đứng. Khi rebase, Git đang phát lại commit của bạn lên branch kia, nên `ours` là branch bạn rebase **lên**, còn `theirs` là **commit của chính bạn**. `git checkout --theirs file` trong lúc rebase là giữ phiên bản của bạn. Thử với branch `topic` xung đột với `main`:

```text
merge  --ours   = topic        rebase --ours   = main
merge  --theirs = main         rebase --theirs = topic
```
- `git config --global merge.conflictStyle zdiff3` (Git 2.35+) hiện tổ tiên chung trong mỗi xung đột, khiến phần lớn xung đột dễ giải quyết hơn nhiều.
- `git config --global rerere.enabled true` ghi nhớ cách bạn đã giải một xung đột và tự áp lại khi cùng xung đột đó xuất hiện lần nữa, ví dụ khi rebase nhiều lần.

## Tìm xem cái gì đã đổi, khi nào và vì sao

```bash
git log --oneline --graph --all            # hình dạng của lịch sử
git log -p -- path/to/file                 # mọi thay đổi của một file, kèm diff
git log -S 'max_connections' --oneline     # các commit đã thêm hoặc xoá chuỗi này
git blame -w -C path/to/file               # ai sửa mỗi dòng gần nhất (bỏ qua khoảng trắng và việc di chuyển code)
git show <sha>                             # xem đầy đủ một commit
```

Khi biết một phiên bản tốt và một phiên bản lỗi nhưng không biết commit nào gây lỗi, **bisect** tìm nhị phân trong lịch sử; có lệnh test thì nó tự làm hết:

```bash
git bisect start <sha-lỗi> <sha-tốt>
git bisect run ./scripts/test.sh   # thoát 0 = tốt, 1-127 = lỗi, 125 = bỏ qua commit này
git bisect reset
```

Với một nghìn commit ở giữa, chỉ cần khoảng mười lần chạy test. Trong thử nghiệm, `git bisect run` đi qua 20 commit và dừng đúng ở `change 13`, commit đã gây ra lỗi, và `git log -S 'bug'` cũng chỉ ra đúng commit đó.

## Tag, release và hotfix

```bash
git tag -a v1.4.2 -m "Release 1.4.2"   # annotated: có tác giả, ngày, message
git push origin v1.4.2                  # git push thường không đẩy tag
git describe --tags                     # v1.4.2-3-g8be4d07: 3 commit sau v1.4.2
```

- Dùng **annotated tag** cho release, và đánh phiên bản theo semantic versioning (`MAJOR.MINOR.PATCH`). Deploy từ tag hoặc SHA của commit, đừng bao giờ deploy "main lúc này đang là gì".
- **Hotfix cho một bản release cũ**: tạo branch từ tag của bản release, sửa, tag `v1.4.3`, rồi đưa bản sửa về main bằng `git cherry-pick -x <sha>`. `-x` thêm dòng `(cherry picked from commit …)` vào message, nên ai cũng lần ra được nguồn gốc.
- `git worktree add ../hotfix v1.4.2` checkout thêm một thư mục làm việc từ cùng repo, để sửa production mà không phải stash hay làm xáo trộn branch đang làm.

## Một chiến lược branch hợp với phần lớn các team

- **Trunk-based**: branch sống ngắn (một hai ngày), merge vào `main` được bảo vệ qua merge request có CI và review. Branch sống lâu sẽ lệch dần và biến mỗi lần merge thành một dự án.
- Release lấy từ tag trên `main`; release branch sống lâu chỉ tồn tại cho các phiên bản bạn còn bảo trì.
- Bảo vệ `main` và các release branch: không push thẳng, không force-push, bắt buộc pipeline thành công. Protected branch và protected tag của GitLab cũng quyết định pipeline nào được nhận biến CI protected ([GitLab CI](/vi/knowledge/gitlab-ci-runners/#biến-và-secret)).
- Giữ commit nhỏ và message hữu ích: dòng tiêu đề nói thay đổi gì, phần thân nói vì sao.

## Secret và file lớn

- Đừng bao giờ commit secret, kể cả "tạm thời". Xoá file ở commit sau vẫn để nó lại trong lịch sử. Nếu lỡ xảy ra, hãy xoay vòng secret trước, rồi mới dọn dẹp ([cần làm gì](/vi/knowledge/tls-certificates-secrets/#khi-secret-bị-lộ)).
- `git filter-repo` viết lại lịch sử để gỡ một file ở mọi nơi (thay cho `filter-branch` cũ). Sau đó mọi người phải clone lại hoặc reset, và các bản fork, bản clone vẫn giữ dữ liệu cũ.
- `.gitignore` chỉ áp cho file chưa được theo dõi: file đã commit vẫn được theo dõi cho tới khi `git rm --cached`.
- File nhị phân lớn làm phình mọi bản clone mãi mãi. Hãy lưu chúng ở chỗ khác (artifact registry, S3) hoặc dùng Git LFS.
- `git clean -fdx` xoá mọi file chưa theo dõi và file bị ignore, kể cả cấu hình cục bộ và cache build. Chạy `git clean -ndx` (chạy thử) trước.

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
- **Submodule so với subtree** để chia sẻ code giữa các repo, và vì sao một package registry thường tốt hơn cả hai.
- **Bên trong Git**: *Pro Git* (miễn phí trên git-scm.com), nhất là chương về Git object, giải thích vì sao mọi thứ ở trên hoạt động như vậy.
