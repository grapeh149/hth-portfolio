---
title: "Ansible in practice: inventories, idempotent playbooks, safe rollouts, vault, and roles"
summary: How Ansible works over SSH, an inventory and variable layout that scales, a playbook that's safe to run twice and safe to run on production one host at a time, previewing changes with check and diff, validating config before it goes live, secrets with ansible-vault, roles, and the mistakes that make playbooks lie.
category: iac
tags: [Ansible, IaC, Configuration management, Linux, Automation]
created: 2026-11-22
---

Everything here was run with ansible-core 2.20 against two Debian 13 hosts (containers driven through the `community.docker` connection). The outputs quoted below are from those runs. Terraform creates the infrastructure; Ansible configures what runs on it. For the Terraform side, see [Terraform in practice](/knowledge/terraform-essentials/).

## How Ansible works

- **Agentless**: the control machine (your laptop or a CI job) connects to each host over SSH, copies a small Python module, runs it, and reads back a JSON result. Hosts need SSH and Python, nothing else.
- **Push model**: changes happen when you run a playbook, not continuously. Running it on a schedule or from CI is how you keep hosts from drifting.
- **Modules are idempotent**: they describe a state ("nginx installed", "this file has this content") and change something only when the host isn't in that state yet. Running a good playbook twice changes nothing the second time. That property is what makes Ansible safe to rerun.
- **Parallelism**: by default Ansible works on 5 hosts at a time (`forks`).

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
- Put variables in `group_vars/` rather than in playbooks. The rule of thumb for precedence: role defaults are the weakest, then inventory and group variables, then play and task variables, and **extra vars (`-e`) always win**.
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

Ansible reads the first config it finds: `$ANSIBLE_CONFIG`, then `./ansible.cfg`, `~/.ansible.cfg`, `/etc/ansible/ansible.cfg`. It refuses to load `ansible.cfg` from a world-writable directory, a common surprise on shared machines. `pipelining = True` (off by default) cuts the number of SSH operations per task and speeds things up a lot; it needs `requiretty` to be disabled in sudoers, which is the default on current distributions.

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

- **First run**: with `serial: 1`, web1 went through every task and its handler before web2 started.
- **Second run**: `ok=4 changed=0` on both hosts. Nothing was reinstalled, rewritten or reloaded. If a rerun reports changes, something in the playbook isn't idempotent.
- **Handlers** run once, at the end of the play, and only if a task that notifies them reported a change. nginx is reloaded when the config changes, and not otherwise. Use `ansible.builtin.meta: flush_handlers` when a later task needs the reload to have happened already.
- **`validate`** runs a command against the new file before it replaces the old one. With a deliberately broken template, the task failed with `failed to validate` and nginx's `unknown directive` error, and the file on the host was left untouched. Use it for nginx, sshd (`/usr/sbin/sshd -t -f %s`), sudoers (`visudo -cf %s`) and anything else with a config checker.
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
```

The file on web1 still contained `1024` afterwards. Two caveats: tasks that depend on an earlier task's real result (installing a package, then configuring it) may fail or mislead in check mode, and `command`/`shell` tasks are skipped unless they declare how to check.

`--limit` narrows a run to some hosts, `--tags` to some tasks, and `--start-at-task "Deploy nginx.conf"` resumes a failed run.

## command and shell: where idempotency breaks

`command` and `shell` can't know whether their work is already done, so they report `changed` every time, which makes reports meaningless and handlers fire for nothing. Tell them how to decide:

```yaml
- name: Create a swap file only once
  ansible.builtin.command: fallocate -l 64M /swapfile-test
  args:
    creates: /swapfile-test # skipped when the file already exists

- name: Read the app version without reporting a change
  ansible.builtin.command: nginx -v
  register: nginx_version
  changed_when: false
```

The first task reported `changed` on the first run and `ok` on the second; the second task never reports a change. Better still, look for a module first (`ansible.builtin.user`, `ansible.posix.sysctl`, `community.general.timezone`…); there's one for most things people write shell commands for. Prefer `command` over `shell` unless you need pipes or redirection, because `shell` also interprets the string with `/bin/sh`.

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

- The encrypted file starts with `$ANSIBLE_VAULT;1.1;AES256` and is safe to commit. Without the password, a run fails with `Attempting to decrypt but no vault secrets found`.
- The `vault_` prefix plus a plain alias is Ansible's recommended pattern: reviewers can see which variables exist without decrypting anything.
- Keep the password file outside the repository (mode `600`), or provide it in CI as a protected file variable. A script that prints the password from a secret manager also works as `--vault-password-file`.
- Add `no_log: true` to tasks that handle secrets; otherwise values can appear in output and logs, especially with `-v` or `--diff`.
- If secrets already live in AWS Secrets Manager or Vault, look them up at runtime (the `amazon.aws.secretsmanager_secret` lookup, `community.hashi_vault`) instead of copying them into vault files.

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

- `serial: 1`, `serial: 2` or `serial: "25%"` updates hosts in batches. Combine with `max_fail_percentage: 0` (or `any_errors_fatal: true`) so the whole run stops at the first failed batch instead of carrying on.
- For hosts behind a load balancer, take each host out before changing it and put it back after: `pre_tasks` and `post_tasks` with `delegate_to: localhost` calling the load balancer's module or API, and a health check (`ansible.builtin.uri` with `until`/`retries`) before re-adding it.
- Run the same playbook on staging first, from CI, with the same inventory structure.

## Troubleshooting

- **`UNREACHABLE`**: SSH itself failed. Try `ssh deploy@10.20.32.11` by hand; check the user, key, bastion (`ansible_ssh_common_args: '-o ProxyJump=bastion'`) and host key.
- **`sudo: a password is required`** / **`Missing sudo password`**: the remote user needs passwordless sudo for automation, or pass `--ask-become-pass`. A host without sudo at all (minimal containers) fails with `sudo: not found`.
- **Module failed with a Python error on the host**: the host's Python is missing or too old for the module; set `ansible_python_interpreter` for that group.
- **A variable has the "wrong" value**: `ansible-inventory --host web1` lists the inventory and group variables a host gets, and `ansible web1 -m ansible.builtin.debug -a "var=worker_connections"` shows the final value after precedence. Both need the vault password if the variables include vault files.
- **More detail**: `-v` shows task results, `-vvv` the SSH commands and module paths, `-vvvv` the connection debugging.
- **`ansible web -m ansible.builtin.command -a "nginx -v"`** runs a quick ad-hoc command on a group. Note that the `-o` (one-line output) flag is deprecated in ansible-core 2.20.
- **`ansible-config dump --only-changed`** shows which settings differ from the defaults and which file they came from.

## Going further

- **ansible-lint** in CI catches non-idempotent tasks, missing FQCNs, and risky patterns.
- **Molecule** tests a role in containers or VMs: converge, run again to check idempotency, verify, destroy.
- **Execution environments** (container images with ansible-core, collections and Python dependencies) and **ansible-navigator** give every developer and CI the same toolchain.
- **AWX / Ansible Automation Platform** for a web UI, RBAC, schedules and audit logs around playbook runs.
- **Pull mode** (`ansible-pull`) for hosts that should configure themselves from git on boot or on a timer.
