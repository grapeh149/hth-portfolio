---
title: "Ansible thực chiến: inventory, playbook idempotent, rollout an toàn, vault và role"
summary: Ansible làm việc qua SSH ra sao, cách sắp inventory và biến để mở rộng được, một playbook chạy hai lần vẫn an toàn và chạy trên production từng máy một, xem trước thay đổi bằng check và diff, kiểm cấu hình trước khi áp dụng, secret với ansible-vault, role, và những lỗi khiến playbook báo cáo sai.
---

Mọi thứ trong bài đã được chạy với ansible-core 2.20 trên hai máy Debian 13 (container điều khiển qua connection `community.docker`). Các output trích dẫn bên dưới lấy từ những lần chạy đó. Terraform tạo hạ tầng; Ansible cấu hình những gì chạy trên đó. Phần Terraform xem ở [Terraform thực chiến](/vi/knowledge/terraform-essentials/).

## Ansible hoạt động thế nào

- **Không cần agent**: máy điều khiển (laptop hoặc job CI) kết nối tới từng máy qua SSH, chép một module Python nhỏ lên, chạy nó, và đọc lại kết quả dạng JSON. Máy đích chỉ cần SSH và Python.
- **Mô hình đẩy (push)**: thay đổi chỉ xảy ra khi bạn chạy playbook, không diễn ra liên tục. Chạy theo lịch hoặc từ CI là cách giữ các máy không bị lệch cấu hình.
- **Module có tính idempotent**: chúng mô tả một trạng thái ("đã cài nginx", "file này có nội dung này") và chỉ thay đổi khi máy chưa ở trạng thái đó. Chạy một playbook tốt hai lần thì lần thứ hai không đổi gì. Chính tính chất này làm Ansible an toàn khi chạy lại.
- **Chạy song song**: mặc định Ansible làm việc với 5 máy cùng lúc (`forks`).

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
  all.yml              # mặc định cho mọi máy
  web/
    vars.yml           # biến thường cho nhóm web
    vault.yml          # mã hoá bằng ansible-vault
host_vars/
  web1.yml             # chỉ khi một máy thật sự khác biệt
```

- Mỗi môi trường một file inventory, để `-i inventory/staging.yml` không bao giờ vô tình đụng tới production.
- Đặt biến trong `group_vars/` thay vì trong playbook. Quy tắc nhớ nhanh về độ ưu tiên: default của role yếu nhất, rồi tới biến inventory và group, rồi biến của play và task, và **extra vars (`-e`) luôn thắng**.
- Với máy trên cloud lúc có lúc không, dùng plugin dynamic inventory (ví dụ `amazon.aws.aws_ec2`, nhóm instance theo tag) thay cho danh sách tĩnh.

`ansible.cfg` trong thư mục project giữ cho mọi người dùng chung một thiết lập:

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

Ansible đọc file cấu hình đầu tiên nó tìm thấy: `$ANSIBLE_CONFIG`, rồi `./ansible.cfg`, `~/.ansible.cfg`, `/etc/ansible/ansible.cfg`. Nó từ chối nạp `ansible.cfg` trong thư mục mà ai cũng ghi được, một bất ngờ hay gặp trên máy dùng chung. `pipelining = True` (mặc định tắt) giảm số thao tác SSH cho mỗi task và tăng tốc đáng kể; nó cần tắt `requiretty` trong sudoers, vốn là mặc định trên các bản phân phối hiện nay.

## Một playbook chạy hai lần vẫn an toàn

```yaml
# site.yml
- name: Web servers
  hosts: web
  become: true
  serial: 1 # từng máy một: thay đổi hỏng sẽ dừng ngay sau máy đầu tiên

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

Những lần chạy thử cho thấy:

- **Lần chạy đầu**: với `serial: 1`, web1 đi hết mọi task và handler rồi web2 mới bắt đầu.
- **Lần chạy thứ hai**: `ok=4 changed=0` trên cả hai máy. Không gì bị cài lại, ghi lại hay reload. Nếu chạy lại mà vẫn báo thay đổi, có chỗ trong playbook không idempotent.
- **Handler** chạy một lần, ở cuối play, và chỉ khi một task gọi tới nó báo có thay đổi. nginx được reload khi cấu hình đổi, ngoài ra thì không. Dùng `ansible.builtin.meta: flush_handlers` khi một task phía sau cần việc reload đã xảy ra rồi.
- **`validate`** chạy một lệnh kiểm tra file mới trước khi nó thay file cũ. Với một template cố tình viết sai, task thất bại với `failed to validate` kèm lỗi `unknown directive` của nginx, và file trên máy không bị đụng tới. Dùng cho nginx, sshd (`/usr/sbin/sshd -t -f %s`), sudoers (`visudo -cf %s`) và mọi thứ có công cụ kiểm cấu hình.
- Dùng **tên module đầy đủ** (`ansible.builtin.template`, không phải `template`): rõ ràng module thuộc collection nào.

## Xem thay đổi trước khi làm

```bash
ansible-playbook site.yml --syntax-check
ansible-playbook site.yml --list-hosts --list-tasks   # lần chạy sẽ đụng tới máy nào, task nào
ansible-playbook site.yml --check --diff --limit web1 -e worker_connections=2048
```

`--check` chạy mọi module ở chế độ "bạn sẽ làm gì?", còn `--diff` hiện thay đổi của file:

```text
-    worker_connections 1024;
+    worker_connections 2048;
changed: [web1]
```

File trên web1 sau đó vẫn là `1024`. Hai điểm cần nhớ: task phụ thuộc vào kết quả thật của task trước (cài gói rồi cấu hình nó) có thể lỗi hoặc gây hiểu nhầm ở chế độ check, và các task `command`/`shell` bị bỏ qua trừ khi khai báo cách kiểm.

`--limit` thu hẹp lần chạy về một số máy, `--tags` về một số task, còn `--start-at-task "Deploy nginx.conf"` chạy tiếp một lần chạy bị lỗi.

## command và shell: nơi idempotency bị phá

`command` và `shell` không thể biết việc của chúng đã làm xong chưa, nên lần nào cũng báo `changed`, khiến báo cáo vô nghĩa và handler chạy vô cớ. Hãy chỉ cho chúng cách quyết định:

```yaml
- name: Create a swap file only once
  ansible.builtin.command: fallocate -l 64M /swapfile-test
  args:
    creates: /swapfile-test # bỏ qua khi file đã tồn tại

- name: Read the app version without reporting a change
  ansible.builtin.command: nginx -v
  register: nginx_version
  changed_when: false
```

Task đầu báo `changed` ở lần chạy đầu và `ok` ở lần thứ hai; task thứ hai không bao giờ báo thay đổi. Tốt hơn nữa là tìm module trước (`ansible.builtin.user`, `ansible.posix.sysctl`, `community.general.timezone`…); hầu hết những việc người ta hay viết lệnh shell đều đã có module. Ưu tiên `command` hơn `shell` trừ khi cần pipe hay chuyển hướng, vì `shell` còn diễn giải chuỗi lệnh qua `/bin/sh`.

## Secret với ansible-vault

```bash
ansible-vault encrypt group_vars/web/vault.yml --vault-password-file ~/.vault-pass
ansible-vault edit group_vars/web/vault.yml --vault-password-file ~/.vault-pass
ansible-playbook site.yml --vault-password-file ~/.vault-pass
```

```yaml
# group_vars/web/vault.yml (mã hoá trên đĩa; ở đây là nội dung đã giải mã)
vault_db_password: "..."

# group_vars/web/vars.yml (văn bản thường, để vẫn grep được tên biến)
db_password: "{{ vault_db_password }}"
```

- File đã mã hoá bắt đầu bằng `$ANSIBLE_VAULT;1.1;AES256` và commit được an toàn. Thiếu mật khẩu, lần chạy sẽ báo `Attempting to decrypt but no vault secrets found`.
- Tiền tố `vault_` cộng với một biến thường làm bí danh là mẫu được Ansible khuyến nghị: người review thấy được những biến nào tồn tại mà không cần giải mã.
- Giữ file mật khẩu ngoài repo (quyền `600`), hoặc cấp trong CI dưới dạng biến file có protected. Một script in mật khẩu ra từ secret manager cũng dùng được làm `--vault-password-file`.
- Thêm `no_log: true` cho các task xử lý secret; không thì giá trị có thể hiện trong output và log, nhất là khi dùng `-v` hay `--diff`.
- Nếu secret đã nằm trong AWS Secrets Manager hoặc Vault, hãy tra lúc chạy (lookup `amazon.aws.secretsmanager_secret`, `community.hashi_vault`) thay vì chép chúng sang file vault.

## Role

Một role đóng gói task, handler, template và giá trị mặc định cho một mục đích:

```text
roles/nginx/
  defaults/main.yml    # biến mà người dùng role được mong đợi sẽ ghi đè (ưu tiên thấp nhất)
  vars/main.yml        # hằng số nội bộ (ưu tiên cao)
  tasks/main.yml
  handlers/main.yml
  templates/
  files/
  meta/main.yml        # phụ thuộc, nền tảng được hỗ trợ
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

`ansible-galaxy role init roles/nginx` tạo sẵn khung thư mục. Ghim role và collection bên ngoài trong `requirements.yml` với phiên bản chính xác và cài bằng `ansible-galaxy install -r requirements.yml`, giống như ghim provider của Terraform.

## Thay đổi cuốn chiếu trên production

- `serial: 1`, `serial: 2` hoặc `serial: "25%"` cập nhật máy theo từng đợt. Kết hợp với `max_fail_percentage: 0` (hoặc `any_errors_fatal: true`) để cả lần chạy dừng ngay ở đợt đầu tiên bị lỗi thay vì chạy tiếp.
- Với máy đứng sau load balancer, gỡ từng máy ra trước khi đổi và gắn lại sau đó: `pre_tasks` và `post_tasks` với `delegate_to: localhost` gọi module hoặc API của load balancer, kèm một bước kiểm health (`ansible.builtin.uri` với `until`/`retries`) trước khi gắn lại.
- Chạy cùng playbook trên staging trước, từ CI, với cùng cấu trúc inventory.

## Xử lý sự cố

- **`UNREACHABLE`**: chính SSH đã thất bại. Thử `ssh deploy@10.20.32.11` bằng tay; kiểm user, key, bastion (`ansible_ssh_common_args: '-o ProxyJump=bastion'`) và host key.
- **`sudo: a password is required`** / **`Missing sudo password`**: user trên máy đích cần sudo không mật khẩu để tự động hoá, hoặc truyền `--ask-become-pass`. Máy hoàn toàn không có sudo (container tối giản) sẽ báo `sudo: not found`.
- **Module lỗi Python trên máy đích**: Python trên máy thiếu hoặc quá cũ so với module; đặt `ansible_python_interpreter` cho nhóm máy đó.
- **Biến có giá trị "sai"**: `ansible-inventory --host web1` liệt kê các biến inventory và group mà máy nhận được, còn `ansible web1 -m ansible.builtin.debug -a "var=worker_connections"` cho thấy giá trị cuối cùng sau khi tính độ ưu tiên. Cả hai đều cần mật khẩu vault nếu biến có lấy từ file vault.
- **Thêm chi tiết**: `-v` hiện kết quả task, `-vvv` hiện lệnh SSH và đường dẫn module, `-vvvv` để debug kết nối.
- **`ansible web -m ansible.builtin.command -a "nginx -v"`** chạy nhanh một lệnh ad-hoc trên một nhóm máy. Lưu ý cờ `-o` (output một dòng) đã bị deprecated từ ansible-core 2.20.
- **`ansible-config dump --only-changed`** cho biết thiết lập nào khác mặc định và lấy từ file nào.

## Đi xa hơn

- **ansible-lint** trong CI bắt các task không idempotent, thiếu tên module đầy đủ, và các mẫu viết rủi ro.
- **Molecule** test một role trong container hoặc VM: converge, chạy lại để kiểm idempotency, verify, destroy.
- **Execution environment** (image container chứa ansible-core, collection và thư viện Python) cùng **ansible-navigator** cho mọi lập trình viên và CI dùng cùng một bộ công cụ.
- **AWX / Ansible Automation Platform** cho giao diện web, RBAC, lịch chạy và audit log quanh các lần chạy playbook.
- **Chế độ kéo** (`ansible-pull`) cho các máy tự cấu hình từ git khi khởi động hoặc theo bộ hẹn giờ.
