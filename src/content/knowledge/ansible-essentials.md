---
title: "Ansible in practice: inventories, idempotent playbooks, safe rollouts, vault, and roles"
summary: How Ansible works over SSH, an inventory and variable layout that scales, a playbook that's safe to run twice and safe to run on production one host at a time, previewing changes with check and diff, validating config before it goes live, secrets with ansible-vault, roles, the mistakes that make playbooks lie, and a table of the errors you'll meet.
category: iac
tags: [Ansible, IaC, Configuration management, Linux, Automation]
created: 2026-11-22
---

For anyone who configures more than a couple of Linux servers and is tired of doing it by hand over SSH; it assumes basic Linux and YAML ([Linux for ops work](/knowledge/linux-server-essentials/)). Everything here was re-run on 2026-11-23 with ansible-core 2.20.11 against two Debian 13 containers driven through the `community.docker` connection instead of SSH, and the outputs quoted are from those runs. The SSH-specific parts (`pipelining`, `ProxyJump`) follow the documentation. Terraform creates the infrastructure; Ansible configures what runs on it ([Terraform in practice](/knowledge/terraform-essentials/)).

## How Ansible works

```plaintext
 control node (your laptop or a CI job)
 ansible-playbook site.yml
   │ 1. read the inventory and group_vars, decrypt vault
   │ 2. for each task, on up to `forks` hosts at once:
   │    SSH in, copy the module, run it with Python,
   │    read back a JSON result
   ▼
┌──────────────┐   ┌──────────────┐   ┌──────────────┐
│ web1         │   │ web2         │   │ db1          │
│ sshd, python │   │ sshd, python │   │ sshd, python │
│ no agent     │   │              │   │              │
└──────────────┘   └──────────────┘   └──────────────┘
 each task reports: ok (already right), changed, failed
```

- **Agentless**: hosts need SSH and Python, nothing else.
- **Push model**: changes happen when you run a playbook, not continuously. Running it on a schedule or from CI keeps hosts from drifting.
- **Modules are idempotent**: they describe a state ("nginx installed", "this file has this content") and change something only when the host isn't in that state yet. A good playbook run twice changes nothing the second time, which is what makes Ansible safe to rerun. Think of a checklist that says "the door is locked", not "turn the key twice".
- **Parallelism**: Ansible works on 5 hosts at a time by default (`forks`).

## Inventory and variables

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
  all.yml              # defaults for every host
  web/
    vars.yml           # plain variables for the web group
    vault.yml          # encrypted with ansible-vault
host_vars/
  web1.yml             # only when one host really differs
```

- One inventory file per environment, so `-i inventory/staging.yml` can never touch production by accident.
- Put variables in `group_vars/` rather than in playbooks. Precedence, in short: role defaults are the weakest, then inventory and group variables, then play and task variables, and **extra vars (`-e`) always win**. Values from `-e key=value` are strings: in the test, `-e worker_connections=9` made the variable `"9"`, not `9`. Pass `-e '{"worker_connections": 9}'` when the type matters.
- For cloud hosts that come and go, use a dynamic inventory plugin (for example `amazon.aws.aws_ec2`, grouping instances by tags) instead of a static list.

`ansible.cfg` in the project directory keeps everyone's settings the same:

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

- Ansible reads the first config it finds: `$ANSIBLE_CONFIG`, then `./ansible.cfg`, `~/.ansible.cfg`, `/etc/ansible/ansible.cfg`. It **ignores** `ansible.cfg` in a world-writable directory: after `chmod 777` on the project, it printed `Ansible is being run in a world writable directory (…), ignoring it as an ansible.cfg source` and fell back to `/etc/ansible/ansible.cfg`.
- `pipelining = True` (off by default) cuts the number of SSH operations per task and speeds things up a lot; it needs `requiretty` to be disabled in sudoers, the default on current distributions.

## A playbook that's safe to run twice

```yaml
# site.yml
- name: Web servers
  hosts: web
  become: true
  serial: 1 # one host at a time: a broken change stops after the first server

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
        validate: nginx -t -c %s # a broken config never replaces the working one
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
# templates/nginx.conf.j2 (excerpt)
# Managed by Ansible: local edits will be overwritten
events {
    worker_connections {{ worker_connections }};
}
...
        location / {
            proxy_pass http://127.0.0.1:{{ app_port }};
        }
```

What the test runs showed:

- **First run**: with `serial: 1`, web1 went through every task and its handler before web2 started; each host ended with `ok=5 changed=4`.
- **Second run**: `ok=4 changed=0` on both hosts (the handler didn't run). Nothing was reinstalled, rewritten or reloaded. If a rerun reports changes, something in the playbook isn't idempotent.
- **Handlers** run once, at the end of the play, and only if a task that notifies them reported a change. Use `ansible.builtin.meta: flush_handlers` when a later task needs the reload to have happened already.
- **`validate`** runs a command against the new file before it replaces the old one. With a deliberately broken template, the task failed and the file on the host was left untouched:

```text
fatal: [web1]: FAILED! => {"changed": false, ... "msg": "failed to validate",
  "stderr": "... [emerg] ... unknown directive \"wrong_directive\" in /root/.ansible/tmp/..."
```

  Use it for nginx, sshd (`/usr/sbin/sshd -t -f %s`), sudoers (`visudo -cf %s`) and anything else with a config checker. Because of `serial: 1`, web2 was never touched: when every host in a batch fails, the play stops.
- Use **fully qualified module names** (`ansible.builtin.template`, not `template`): it's unambiguous which collection a module comes from.

## See the change before you make it

```bash
ansible-playbook site.yml --syntax-check
ansible-playbook site.yml --list-hosts --list-tasks   # which hosts and tasks a run would touch
ansible-playbook site.yml --check --diff --limit web1 -e worker_connections=2048
```

`--check` runs every module in "what would you do?" mode, and `--diff` shows the file changes:

```text
-    worker_connections 1024;
+    worker_connections 2048;
changed: [web1]
...
web1 : ok=5    changed=2    unreachable=0    failed=0
```

- The file on web1 still contained `1024` afterwards. `changed=2` counts the template and the handler it would have triggered.
- Tasks that depend on an earlier task's real result (installing a package, then configuring it) may fail or mislead in check mode, and `command`/`shell` tasks are skipped in check mode (an ad-hoc `command` with `--check` printed `web1 | SKIPPED`).
- `--limit` narrows a run to some hosts, `--tags` to some tasks, and `--start-at-task "Deploy nginx.conf"` resumes a failed run.

## command and shell: where idempotency breaks

`command` and `shell` can't know whether their work is already done, so they report `changed` every time, which makes reports meaningless and fires handlers for nothing. Tell them how to decide:

```yaml
- name: Create a swap file only once
  ansible.builtin.command: fallocate -l 64M /swapfile-test
  args:
    creates: /swapfile-test # skipped when the file already exists

- name: Read the nginx version without reporting a change
  ansible.builtin.command: nginx -v
  register: nginx_version
  changed_when: false
```

On the second run, the first task reported `ok` instead of `changed`, the second never reports a change, and a copy of the second task without `changed_when` still said `changed`. Better still, look for a module first (`ansible.builtin.user`, `ansible.posix.sysctl`, `community.general.timezone`…); there's one for most things people write shell commands for. Prefer `command` over `shell` unless you need pipes or redirection, because `shell` also interprets the string with `/bin/sh`.

## Secrets with ansible-vault

```bash
ansible-vault encrypt group_vars/web/vault.yml --vault-password-file ~/.vault-pass
ansible-vault edit group_vars/web/vault.yml --vault-password-file ~/.vault-pass
ansible-playbook site.yml --vault-password-file ~/.vault-pass
```

```yaml
# group_vars/web/vault.yml (encrypted on disk; shown decrypted)
vault_db_password: "..."

# group_vars/web/vars.yml (plain, so you can still grep for the variable name)
db_password: "{{ vault_db_password }}"
```

- The encrypted file starts with `$ANSIBLE_VAULT;1.1;AES256` and is safe to commit. Without the password, any run that loads it fails with `Attempting to decrypt but no vault secrets found.`
- The `vault_` prefix plus a plain alias is Ansible's recommended pattern: reviewers see which variables exist without decrypting anything.
- Keep the password file outside the repository (mode `600`), or provide it in CI as a protected file variable. A script that prints the password from a secret manager also works as `--vault-password-file`.
- Add `no_log: true` to tasks that handle secrets; otherwise values can appear in output and logs, especially with `-v` or `--diff`. `ansible-inventory --host web1` with the vault password prints decrypted values in plain text, so don't paste its output into tickets.
- If secrets already live in AWS Secrets Manager or Vault, look them up at runtime (the `amazon.aws.secretsmanager_secret` lookup, `community.hashi_vault`) instead of copying them into vault files ([secrets](/knowledge/tls-certificates-secrets/)).

## Roles

A role packages tasks, handlers, templates and defaults for one purpose:

```text
roles/nginx/
  defaults/main.yml    # variables users are expected to override (lowest precedence)
  vars/main.yml        # internal constants (high precedence)
  tasks/main.yml
  handlers/main.yml
  templates/
  files/
  meta/main.yml        # dependencies, supported platforms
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

`ansible-galaxy role init roles/nginx` creates the skeleton. Pin external roles and collections in `requirements.yml` with exact versions and install them with `ansible-galaxy install -r requirements.yml`, the same way you'd pin Terraform providers.

## Rolling changes on production

1. **Batches**: `serial: 1`, `serial: 2` or `serial: "25%"`. With batches larger than one, add `max_fail_percentage: 0` (or `any_errors_fatal: true`) so the run stops at the first failed host instead of carrying on with the rest of the batch.
2. **Out of the load balancer first**: in `pre_tasks`, take the host out (`delegate_to: localhost` calling the load balancer's module or API).
3. **Change it**: the tasks above.
4. **Health check before going back**: `ansible.builtin.uri` with `until`/`retries` against the host's health endpoint, then put it back in `post_tasks`.
5. Run the same playbook on staging first, from CI, with the same inventory structure.

## Errors you'll meet

| Message | Cause | Fix |
|---|---|---|
| `UNREACHABLE!` with `Failed to connect to the host via ssh: ... Connection refused` (or `timed out`) | SSH itself failed | `ssh deploy@10.20.32.11` by hand; check the user, key, bastion (`ansible_ssh_common_args: '-o ProxyJump=bastion'`) and host key |
| `Module result deserialization failed: No start of json char found` | The module never ran; `-v` shows why in `module_stderr` | See the next two rows |
| `"module_stderr": "sudo: a password is required"` | The remote user needs a password for sudo | Passwordless sudo for the automation user, or `--ask-become-pass` |
| `"module_stderr": "/bin/sh: 1: sudo: not found"` | `become: true` on a host without sudo (minimal images) | Install sudo, or connect as root without `become` |
| `Attempting to decrypt but no vault secrets found.` | A vault file is loaded and no password was given | `--vault-password-file`, or `ANSIBLE_VAULT_PASSWORD_FILE` in CI |
| `failed to validate` | The `validate` command rejected the new file | Read its `stderr` in the result; the old file is still in place |
| A rerun reports `changed` every time | A `command`/`shell` task without `creates` or `changed_when` | Add them, or use a module |
| A variable has the "wrong" value | Precedence, or an `-e` value that became a string | `ansible-inventory --host web1` lists the inventory and group variables; `ansible web1 -m ansible.builtin.debug -a "var=worker_connections"` shows the final value |
| `ansible.cfg` settings seem ignored | A world-writable project directory, or another config found first | `ansible --version` shows `config file = …`; `ansible-config dump --only-changed` shows every changed setting and its source |

- **More detail**: `-v` shows task results, `-vvv` the connection commands and module paths, `-vvvv` connection debugging.
- **Ad-hoc commands**: `ansible web -m ansible.builtin.command -a "nginx -v"` runs one module on a group (`web1 | CHANGED | rc=0 >> nginx version: nginx/1.26.3`). The `-o` one-line flag prints a deprecation warning in ansible-core 2.20 and goes away in 2.23.

## Going further

- **ansible-lint** in CI catches non-idempotent tasks, missing FQCNs, and risky patterns.
- **Molecule** tests a role in containers or VMs: converge, run again to check idempotency, verify, destroy.
- **Execution environments** (container images with ansible-core, collections and Python dependencies) and **ansible-navigator** give every developer and CI the same toolchain.
- **AWX / Ansible Automation Platform** for a web UI, RBAC, schedules and audit logs around playbook runs.
- **Pull mode** (`ansible-pull`) for hosts that should configure themselves from git on boot or on a timer.
