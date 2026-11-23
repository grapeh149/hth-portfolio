---
title: "Ansible thực chiến: inventory, playbook idempotent, rollout an toàn, vault và role"
summary: Ansible làm việc qua SSH ra sao, cách sắp inventory và biến để mở rộng được, một playbook chạy hai lần vẫn an toàn và chạy trên production từng máy một, xem trước thay đổi bằng check và diff, kiểm cấu hình trước khi áp dụng, secret với ansible-vault, role, những lỗi khiến playbook báo cáo sai, và bảng các thông báo lỗi hay gặp.
---

Dành cho người cấu hình từ vài server Linux trở lên và đã chán làm tay qua SSH; cần biết Linux và YAML cơ bản ([Linux cho công việc vận hành](/vi/knowledge/linux-server-essentials/)). Mọi thứ trong bài được chạy lại ngày 2026-11-23 với ansible-core 2.20.11 trên hai container Debian 13, kết nối qua `community.docker` thay cho SSH, và output trích dẫn lấy từ các lần chạy đó. Phần riêng của SSH (`pipelining`, `ProxyJump`) theo tài liệu. Terraform tạo hạ tầng; Ansible cấu hình những gì chạy trên đó ([Terraform thực chiến](/vi/knowledge/terraform-essentials/)).

## Ansible hoạt động thế nào

```plaintext
 máy điều khiển (laptop hoặc job CI)
 ansible-playbook site.yml
   │ 1. đọc inventory và group_vars, giải mã vault
   │ 2. với mỗi task, chạy trên tối đa `forks` host một lúc:
   │    SSH vào, chép module, chạy bằng Python,
   │    đọc lại kết quả JSON
   ▼
┌──────────────┐   ┌──────────────┐   ┌──────────────┐
│ web1         │   │ web2         │   │ db1          │
│ sshd, python │   │ sshd, python │   │ sshd, python │
│ không agent  │   │              │   │              │
└──────────────┘   └──────────────┘   └──────────────┘
 mỗi task báo: ok (đã đúng sẵn), changed, failed
```

- **Không cần agent**: host chỉ cần SSH và Python.
- **Mô hình đẩy (push)**: thay đổi chỉ xảy ra khi bạn chạy playbook, không chạy liên tục. Chạy theo lịch hoặc từ CI giúp host không bị lệch (drift).
- **Module có tính idempotent**: chúng mô tả một trạng thái ("nginx đã cài", "file này có nội dung này") và chỉ thay đổi khi host chưa ở trạng thái đó. Playbook tốt chạy hai lần thì lần hai không đổi gì, và nhờ vậy Ansible chạy lại an toàn. Giống một checklist ghi "cửa đã khoá", chứ không ghi "vặn chìa hai vòng".
- **Song song**: mặc định Ansible làm việc với 5 host một lúc (`forks`).

## Inventory và biến

```yaml
# inventory/prod.yml
all:
  children:
    web:
      hosts:
        web1: { ansible_host: 10.20.32.11 }
        web2: { ansible_host: 10.20.32.12 }
    db:
      hosts:
        db1: { ansible_host: 10.20.16.21 }
  vars:
    ansible_user: deploy
```

```text
inventory/
  prod.yml
  staging.yml
group_vars/
  all.yml              # giá trị mặc định cho mọi host
  web/
    vars.yml           # biến thường của nhóm web
    vault.yml          # mã hoá bằng ansible-vault
host_vars/
  web1.yml             # chỉ khi một host thật sự khác biệt
```

- Mỗi môi trường một file inventory, để `-i inventory/staging.yml` không bao giờ lỡ tay đụng tới production.
- Đặt biến trong `group_vars/` thay vì trong playbook. Thứ tự ưu tiên, nói gọn: default của role yếu nhất, rồi tới biến inventory và group, rồi biến của play và task, và **extra vars (`-e`) luôn thắng**. Giá trị từ `-e key=value` là chuỗi: trong lần thử, `-e worker_connections=9` cho ra `"9"`, không phải `9`. Khi kiểu dữ liệu quan trọng, truyền `-e '{"worker_connections": 9}'`.
- Với host trên cloud lúc có lúc không, dùng plugin dynamic inventory (ví dụ `amazon.aws.aws_ec2`, gom instance theo tag) thay vì danh sách tĩnh.

`ansible.cfg` trong thư mục project giữ cho thiết lập của mọi người giống nhau:

```ini
[defaults]
inventory = inventory/prod.yml
forks = 20
interpreter_python = auto_silent
result_format = yaml

[ssh_connection]
pipelining = True
ssh_args = -o ControlMaster=auto -o ControlPersist=60s
```

- Ansible đọc file cấu hình đầu tiên nó tìm thấy: `$ANSIBLE_CONFIG`, rồi `./ansible.cfg`, `~/.ansible.cfg`, `/etc/ansible/ansible.cfg`. Nó **bỏ qua** `ansible.cfg` trong thư mục mà ai cũng ghi được: sau `chmod 777` thư mục project, nó in `Ansible is being run in a world writable directory (…), ignoring it as an ansible.cfg source` và quay về `/etc/ansible/ansible.cfg`.
- `pipelining = True` (mặc định tắt) giảm số thao tác SSH cho mỗi task và tăng tốc đáng kể; nó cần tắt `requiretty` trong sudoers, vốn là mặc định trên các bản phân phối hiện nay.

## Một playbook chạy hai lần vẫn an toàn

```yaml
# site.yml
- name: Web servers
  hosts: web
  become: true
  serial: 1 # mỗi lần một host: thay đổi lỗi sẽ dừng sau server đầu tiên

  tasks:
    - name: Install nginx
      ansible.builtin.apt:
        name: nginx
        state: present
        update_cache: true
        cache_valid_time: 3600

    - name: Deploy nginx.conf
      ansible.builtin.template:
        src: nginx.conf.j2
        dest: /etc/nginx/nginx.conf
        owner: root
        group: root
        mode: "0644"
        validate: nginx -t -c %s # cấu hình hỏng không bao giờ thay được cấu hình đang chạy
      notify: Reload nginx

    - name: Make sure nginx is running and starts at boot
      ansible.builtin.service:
        name: nginx
        state: started
        enabled: true

  handlers:
    - name: Reload nginx
      ansible.builtin.service:
        name: nginx
        state: reloaded
```

```text
# templates/nginx.conf.j2 (trích)
# Managed by Ansible: local edits will be overwritten
events {
    worker_connections {{ worker_connections }};
}
...
        location / {
            proxy_pass http://127.0.0.1:{{ app_port }};
        }
```

Các lần chạy thử cho thấy:

- **Lần đầu**: với `serial: 1`, web1 chạy hết mọi task và handler rồi web2 mới bắt đầu; mỗi host kết thúc với `ok=5 changed=4`.
- **Lần hai**: `ok=4 changed=0` trên cả hai host (handler không chạy). Không có gì được cài lại, ghi lại hay reload. Nếu chạy lại mà vẫn báo thay đổi, có gì đó trong playbook không idempotent.
- **Handler** chạy một lần, ở cuối play, và chỉ khi một task gọi tới nó báo có thay đổi. Dùng `ansible.builtin.meta: flush_handlers` khi một task phía sau cần việc reload đã xảy ra.
- **`validate`** chạy một lệnh với file mới trước khi nó thay file cũ. Với một template cố tình viết sai, task thất bại và file trên host được giữ nguyên:

```text
fatal: [web1]: FAILED! => {"changed": false, ... "msg": "failed to validate",
  "stderr": "... [emerg] ... unknown directive \"wrong_directive\" in /root/.ansible/tmp/..."
```

  Dùng nó cho nginx, sshd (`/usr/sbin/sshd -t -f %s`), sudoers (`visudo -cf %s`) và mọi thứ có công cụ kiểm cấu hình. Nhờ `serial: 1`, web2 không hề bị đụng tới: khi mọi host trong một đợt đều lỗi, play dừng lại.
- Dùng **tên module đầy đủ** (`ansible.builtin.template`, không phải `template`): không thể nhầm module thuộc collection nào.

## Xem thay đổi trước khi làm

```bash
ansible-playbook site.yml --syntax-check
ansible-playbook site.yml --list-hosts --list-tasks   # một lần chạy sẽ đụng tới host và task nào
ansible-playbook site.yml --check --diff --limit web1 -e worker_connections=2048
```

`--check` chạy mọi module ở chế độ "bạn sẽ làm gì?", còn `--diff` cho thấy file thay đổi ra sao:

```text
-    worker_connections 1024;
+    worker_connections 2048;
changed: [web1]
...
web1 : ok=5    changed=2    unreachable=0    failed=0
```

- File trên web1 sau đó vẫn là `1024`. `changed=2` tính cả template lẫn handler mà nó lẽ ra sẽ gọi.
- Task phụ thuộc vào kết quả thật của task trước (cài package rồi cấu hình nó) có thể lỗi hoặc gây hiểu nhầm ở check mode, và task `command`/`shell` bị bỏ qua ở check mode (một lệnh ad-hoc `command` với `--check` in ra `web1 | SKIPPED`).
- `--limit` thu hẹp lần chạy vào vài host, `--tags` vào vài task, và `--start-at-task "Deploy nginx.conf"` chạy tiếp một lần chạy bị lỗi.

## command và shell: nơi idempotency bị phá

`command` và `shell` không biết việc của mình đã xong hay chưa, nên lần nào cũng báo `changed`, làm báo cáo mất ý nghĩa và handler chạy vô cớ. Hãy chỉ cho chúng cách quyết định:

```yaml
- name: Create a swap file only once
  ansible.builtin.command: fallocate -l 64M /swapfile-test
  args:
    creates: /swapfile-test # bỏ qua khi file đã tồn tại

- name: Read the nginx version without reporting a change
  ansible.builtin.command: nginx -v
  register: nginx_version
  changed_when: false
```

Ở lần chạy thứ hai, task đầu báo `ok` thay vì `changed`, task thứ hai không bao giờ báo thay đổi, còn một bản sao của task thứ hai không có `changed_when` vẫn báo `changed`. Tốt hơn nữa là tìm module trước (`ansible.builtin.user`, `ansible.posix.sysctl`, `community.general.timezone`…); hầu hết những gì người ta viết bằng lệnh shell đều đã có module. Ưu tiên `command` hơn `shell` trừ khi cần pipe hay redirect, vì `shell` còn diễn giải chuỗi lệnh bằng `/bin/sh`.

## Secret với ansible-vault

```bash
ansible-vault encrypt group_vars/web/vault.yml --vault-password-file ~/.vault-pass
ansible-vault edit group_vars/web/vault.yml --vault-password-file ~/.vault-pass
ansible-playbook site.yml --vault-password-file ~/.vault-pass
```

```yaml
# group_vars/web/vault.yml (mã hoá trên đĩa; ở đây hiển thị bản đã giải mã)
vault_db_password: "..."

# group_vars/web/vars.yml (để trần, nên vẫn grep được tên biến)
db_password: "{{ vault_db_password }}"
```

- File đã mã hoá bắt đầu bằng `$ANSIBLE_VAULT;1.1;AES256` và commit được an toàn. Không có mật khẩu, lần chạy nào nạp file đó cũng lỗi với `Attempting to decrypt but no vault secrets found.`
- Tiền tố `vault_` cộng một biến trần làm bí danh là mẫu Ansible khuyến nghị: người review thấy có những biến nào mà không cần giải mã gì.
- Giữ file mật khẩu ngoài repo (quyền `600`), hoặc cấp nó trong CI dưới dạng protected file variable. Một script in ra mật khẩu lấy từ secret manager cũng dùng được làm `--vault-password-file`.
- Thêm `no_log: true` cho task xử lý secret; nếu không, giá trị có thể hiện trong output và log, nhất là với `-v` hay `--diff`. `ansible-inventory --host web1` kèm mật khẩu vault in giá trị đã giải mã ra dạng chữ thường, nên đừng dán output của nó vào ticket.
- Nếu secret đã nằm trong AWS Secrets Manager hay Vault, tra cứu chúng lúc chạy (lookup `amazon.aws.secretsmanager_secret`, `community.hashi_vault`) thay vì chép vào file vault ([secret](/vi/knowledge/tls-certificates-secrets/)).

## Role

Một role đóng gói task, handler, template và default cho một mục đích:

```text
roles/nginx/
  defaults/main.yml    # biến người dùng được kỳ vọng ghi đè (ưu tiên thấp nhất)
  vars/main.yml        # hằng số nội bộ (ưu tiên cao)
  tasks/main.yml
  handlers/main.yml
  templates/
  files/
  meta/main.yml        # phụ thuộc, nền tảng hỗ trợ
```

```yaml
- name: Web servers
  hosts: web
  become: true
  roles:
    - role: nginx
      vars:
        worker_connections: 2048
```

`ansible-galaxy role init roles/nginx` tạo khung. Ghim các role và collection bên ngoài trong `requirements.yml` với phiên bản chính xác và cài bằng `ansible-galaxy install -r requirements.yml`, giống như ghim provider của Terraform.

## Đưa thay đổi lên production từng đợt

1. **Chia đợt**: `serial: 1`, `serial: 2` hoặc `serial: "25%"`. Với đợt lớn hơn một host, thêm `max_fail_percentage: 0` (hoặc `any_errors_fatal: true`) để lần chạy dừng ngay ở host lỗi đầu tiên thay vì tiếp tục với phần còn lại của đợt.
2. **Rút khỏi load balancer trước**: trong `pre_tasks`, đưa host ra (`delegate_to: localhost` gọi module hoặc API của load balancer).
3. **Thay đổi**: các task ở trên.
4. **Health check trước khi đưa vào lại**: `ansible.builtin.uri` với `until`/`retries` gọi endpoint health của host, rồi đưa nó trở lại trong `post_tasks`.
5. Chạy cùng playbook đó trên staging trước, từ CI, với cùng cấu trúc inventory.

## Các thông báo lỗi hay gặp

| Thông báo | Nguyên nhân | Cách xử lý |
|---|---|---|
| `UNREACHABLE!` kèm `Failed to connect to the host via ssh: ... Connection refused` (hoặc `timed out`) | Chính SSH thất bại | Thử `ssh deploy@10.20.32.11` bằng tay; kiểm user, key, bastion (`ansible_ssh_common_args: '-o ProxyJump=bastion'`) và host key |
| `Module result deserialization failed: No start of json char found` | Module chưa hề chạy; `-v` cho biết lý do trong `module_stderr` | Xem hai dòng tiếp theo |
| `"module_stderr": "sudo: a password is required"` | User từ xa cần mật khẩu cho sudo | Cho user tự động hoá dùng sudo không mật khẩu, hoặc `--ask-become-pass` |
| `"module_stderr": "/bin/sh: 1: sudo: not found"` | `become: true` trên host không có sudo (image tối giản) | Cài sudo, hoặc kết nối bằng root và bỏ `become` |
| `Attempting to decrypt but no vault secrets found.` | Có file vault được nạp mà không có mật khẩu | `--vault-password-file`, hoặc `ANSIBLE_VAULT_PASSWORD_FILE` trong CI |
| `failed to validate` | Lệnh `validate` từ chối file mới | Đọc `stderr` trong kết quả; file cũ vẫn còn nguyên |
| Chạy lại lần nào cũng báo `changed` | Task `command`/`shell` thiếu `creates` hoặc `changed_when` | Thêm vào, hoặc dùng module |
| Một biến có giá trị "sai" | Thứ tự ưu tiên, hoặc giá trị `-e` đã thành chuỗi | `ansible-inventory --host web1` liệt kê biến inventory và group; `ansible web1 -m ansible.builtin.debug -a "var=worker_connections"` cho giá trị cuối cùng |
| Thiết lập trong `ansible.cfg` như bị bỏ qua | Thư mục project ai cũng ghi được, hoặc một file cấu hình khác được tìm thấy trước | `ansible --version` hiện `config file = …`; `ansible-config dump --only-changed` liệt kê mọi thiết lập đã đổi và nguồn của nó |

- **Thêm chi tiết**: `-v` hiện kết quả task, `-vvv` các lệnh kết nối và đường dẫn module, `-vvvv` debug kết nối.
- **Lệnh ad-hoc**: `ansible web -m ansible.builtin.command -a "nginx -v"` chạy một module trên cả nhóm (`web1 | CHANGED | rc=0 >> nginx version: nginx/1.26.3`). Cờ một-dòng `-o` in cảnh báo deprecated ở ansible-core 2.20 và sẽ bị bỏ ở 2.23.

## Đi xa hơn

- **ansible-lint** trong CI bắt được task không idempotent, thiếu FQCN, và các mẫu rủi ro.
- **Molecule** test một role trong container hoặc VM: converge, chạy lại để kiểm idempotency, verify, destroy.
- **Execution environment** (image container có sẵn ansible-core, collection và phụ thuộc Python) cùng **ansible-navigator** cho mọi lập trình viên và CI dùng chung một bộ công cụ.
- **AWX / Ansible Automation Platform** cho giao diện web, RBAC, lịch chạy và audit log quanh các lần chạy playbook.
- **Chế độ pull** (`ansible-pull`) cho các host tự cấu hình mình từ git lúc khởi động hoặc theo timer.
