---
title: "Docker in practice: images, Compose and what breaks in production"
summary: What you need to run Docker well at work. How images and containers really work, a Dockerfile that builds fast and runs safely, volumes, networking, Compose, logs and exit codes, and a checklist for when something breaks. Advanced topics at the end.
category: containers
tags: [Docker, Docker Compose, Dockerfile, Containers, Troubleshooting]
created: 2026-11-22
---

For developers and ops people who run containers at work; it assumes basic Linux ([Linux for ops work](/knowledge/linux-server-essentials/)). The examples were run on Docker Engine 29.10 with Compose 5.8 on Linux; almost all of it works the same on older versions.

## How it works, in one minute

- An **image** is a stack of read-only layers plus some metadata: the default command, environment variables, the user, exposed ports. Each `RUN`, `COPY` and `ADD` in a Dockerfile adds a layer.
- A **container** is a process started from an image, with a thin writable layer on top. Whatever it writes there is lost when the container is removed. Data that has to survive goes in a volume.
- The isolation comes from the Linux kernel, not from a VM. **Namespaces** give the process its own view of PIDs, network, mounts and hostname, and **cgroups** cap its CPU and memory. Run `ps aux` on the host and you'll see container processes like any others.
- A container runs as long as its main process (PID 1) runs. When that process exits, the container stops.

```plaintext
   container A          container B
┌──────────────────┐ ┌──────────────────┐
│ writable layer   │ │ writable layer   │  lost on docker rm
└────────┬─────────┘ └─────────┬────────┘
┌────────┴─────────────────────┴────────┐
│ COPY dist/           (layer)          │  image myapp:1.4.2
│ COPY node_modules/   (layer)          │  read-only, shared
│ node:24-slim         (base layers)    │  by every container
└───────────────────────────────────────┘
┌───────────────────────────────────────┐
│ volume pgdata, mounted at a path      │  survives docker rm
└───────────────────────────────────────┘
```

## Everyday commands

```bash
docker ps -a                                  # all containers, stopped ones too
docker logs -f --tail 100 app                 # follow the last 100 lines
docker exec -it app sh                        # a shell inside a running container
docker inspect -f '{{.State.Status}} exit={{.State.ExitCode}} oom={{.State.OOMKilled}}' app
docker stats --no-stream                      # CPU, memory and network per container
docker run --rm -it --entrypoint sh myapp:1.4.2   # look inside an image without starting the app
docker cp app:/app/config.yml .               # copy a file out (or in)
docker image history myapp:1.4.2              # layers and their sizes
docker system df                              # space used by images, containers, volumes, build cache
```

Freeing disk space:

```bash
docker container prune      # stopped containers
docker image prune -a       # images that no container uses
docker builder prune        # build cache, often the largest item
docker volume prune -a      # every volume no container refers to, named ones included
```

The last one deletes data. A volume counts as unused as soon as no container refers to it, and that's the state right after `docker compose down` or `docker rm`. On a server that keeps a database in a volume, run `docker volume ls` first and read it.

## A Dockerfile that builds fast and runs safely

A Node app as the example; the same structure works for Python, Go or Java.

```dockerfile
# syntax=docker/dockerfile:1

# 1. Dependencies: this layer is rebuilt only when package*.json changes
FROM node:24-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci

# 2. Build, then drop dev dependencies
FROM deps AS build
COPY . .
RUN npm run build && npm prune --omit=dev

# 3. Runtime: only what the app needs to run
FROM node:24-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json ./
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]
```

```text
# .dockerignore
.git
node_modules
dist
.env
*.log
```

Why it's written this way:

- **Order for the cache.** Docker reuses a layer until its instruction or the files it copies change, and rebuilds every layer after the first change. Copying only `package.json` and the lockfile before `npm ci` means dependencies are reinstalled when they change, not on every code edit. The same idea works with `requirements.txt`, `go.mod` or `pom.xml`.
- **Multi-stage build.** Compilers, dev dependencies and source code stay in the earlier stages. The final image holds only what runs, so it's smaller and has fewer packages to patch.
- **`.dockerignore`.** Without it, `COPY . .` sends `.git`, your local `node_modules` and `.env` into the build. Builds get slower, and secrets can end up inside the image.
- **A pinned base image.** `node:24-slim`, not `latest`. For fully repeatable builds, pin the digest as well (`node:24-slim@sha256:…`) and let Renovate or Dependabot propose updates.
- **A non-root user.** The official Node images include a `node` user (UID 1000). If the app is compromised, the attacker is an ordinary user inside the container instead of root.
- **Exec form for `CMD`.** `CMD ["node", "dist/server.js"]` runs node directly as PID 1. The shell form, `CMD node dist/server.js`, runs it under `/bin/sh -c`, and the shell doesn't always pass signals on. If you need an entrypoint script, end it with `exec "$@"` so the app replaces the shell.
- **One `RUN` for package installs.** `RUN apt-get update && apt-get install -y --no-install-recommends curl && rm -rf /var/lib/apt/lists/*`. If `apt-get update` sits in its own layer, that layer stays cached and later installs use an outdated package list.

Docker's [build best practices](https://docs.docker.com/build/building/best-practices/) covers the rest.

### Keep secrets out of the image

Values set with `ENV` or `ARG`, and every file you `COPY`, stay in the image. Anyone who can pull it can read them, even if a later layer deletes the file. When the build itself needs a token (for a private npm registry, say), use a build secret. It's mounted only while that one `RUN` executes:

```dockerfile
RUN --mount=type=secret,id=npmrc,target=/root/.npmrc npm ci
```

```bash
docker build --secret id=npmrc,src=$HOME/.npmrc -t myapp:1.4.2 .
```

Runtime secrets such as a database password are passed in when the container starts (environment variables, an env file, mounted files) and are never built in. More in [build secrets](https://docs.docker.com/build/building/secrets/).

### PID 1 and graceful shutdown

`docker stop` sends the image's stop signal (SIGTERM unless the Dockerfile sets `STOPSIGNAL`), waits 10 seconds, then sends SIGKILL. Two things go wrong here:

1. **The signal never reaches the app.** Shell-form `CMD`, or an entrypoint script without `exec`.
2. **The app receives it and ignores it.** The kernel doesn't apply default signal actions to PID 1, so a process that doesn't install a SIGTERM handler simply keeps running. Node is the classic case.

Fix it in the app by handling SIGTERM (stop accepting requests, finish the ones in flight, exit), or start the container with `--init` (`init: true` in Compose). That puts a tiny init process in place as PID 1; it forwards signals and reaps zombie processes.

The symptom is easy to spot: `docker stop` always takes 10 seconds and the exit code is 137. Measured with `sleep 300` as the main process, which installs no signal handlers:

| Container | `docker stop` took | Exit code |
|---|---|---|
| `docker run -d nginx:1.30 sleep 300` | 10.3 s | 137: SIGKILL after the timeout |
| the same with `--init` | 0.3 s | 131: the nginx image's stop signal is SIGQUIT (128 + 3) |
| with `--init --stop-signal SIGTERM` | 0.2 s | 143: SIGTERM (128 + 15) |

## Volumes and bind mounts

| Type | Example | Use for |
|---|---|---|
| Named volume | `-v pgdata:/var/lib/postgresql` | Databases and other data that Docker should manage |
| Bind mount | `-v "$PWD/nginx.conf:/etc/nginx/nginx.conf:ro"` | Config files, source code during development |
| tmpfs | `--tmpfs /tmp` | Scratch space in memory, gone when the container stops |

- A mount hides whatever the image had at that path.
- **"Permission denied" on a bind mount** is usually a UID mismatch. The process inside runs as some UID (1000, 999...) and the host directory belongs to another one. Only the numbers matter, not the names. `chown` the host directory to the container's UID, or run the container with `--user "$(id -u):$(id -g)"`.
- **On SELinux hosts** (Fedora, RHEL), add `:Z` (private to this container) or `:z` (shared) so Docker relabels the directory: `-v "$PWD/data:/data:Z"`. Never do this on system directories like `/home` or `/etc`.
- **Check where the image expects its data.** The Postgres 18 images moved the data directory to `/var/lib/postgresql/18/docker` and expect the volume at `/var/lib/postgresql`. Mounted at the old path, `/var/lib/postgresql/data`, the container exits with an error that points to [the change](https://github.com/docker-library/postgres/pull/1259).
- **Back up a database with its own tool**, not by copying volume files while it runs: `docker exec db pg_dump -U app app > app.sql` (more in [PostgreSQL backups](/knowledge/postgresql-operations/#backups-you-can-restore)). For other volumes:

```bash
docker run --rm -v appdata:/data:ro -v "$PWD":/backup alpine \
  tar czf /backup/appdata.tgz -C /data .
```

## Networking

- **`-p 8080:80` publishes on every interface of the host**, and Docker adds its own firewall rules for it, so ufw or firewalld rules on the host don't stop that traffic. For anything that sits behind a reverse proxy on the same host, bind to localhost: `-p 127.0.0.1:8080:80`. Details in [packet filtering and firewalls](https://docs.docker.com/engine/network/packet-filtering-firewalls/).
- **Inside the container, the app must listen on `0.0.0.0`.** An app bound to `127.0.0.1` answers `docker exec app curl localhost:3000` but not requests that come through the published port.
- **Containers find each other by name** on a user-defined network, through Docker's built-in DNS: `postgres://db:5432`. The default `bridge` network doesn't do this. Compose creates a network for each project, so service names work there out of the box.
- **Between containers, use the container port**, not the published one: `db:5432`, even if the host maps it to `15432`.
- **To reach a service on the host** from a container on Linux, add `--add-host=host.docker.internal:host-gateway` (`extra_hosts` in Compose) and connect to `host.docker.internal`. The host service has to listen on an address the container can reach, not only `127.0.0.1`.

To see the network the way a container sees it, without adding tools to its image ([netshoot](https://github.com/nicolaka/netshoot) comes with curl, dig, ss, tcpdump and more):

```bash
docker run --rm -it --network container:app nicolaka/netshoot   # shares app's network namespace
docker network ls
docker network inspect myproject_default      # which containers are attached, with their IPs
```

## Compose for real services

```yaml
# compose.yaml
services:
  app:
    image: registry.example.com/myapp:1.4.2
    environment:
      DATABASE_URL: postgres://app:${DB_PASSWORD}@db:5432/app
    ports:
      - "127.0.0.1:3000:3000"
    depends_on:
      db:
        condition: service_healthy
    restart: unless-stopped
    init: true
    deploy:
      resources:
        limits:
          memory: 512M
          cpus: "1.0"

  db:
    image: postgres:18
    environment:
      POSTGRES_USER: app
      POSTGRES_DB: app
      POSTGRES_PASSWORD: ${DB_PASSWORD}
    volumes:
      - pgdata:/var/lib/postgresql
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U app -d app"]
      interval: 5s
      timeout: 3s
      retries: 10
    restart: unless-stopped

volumes:
  pgdata:
```

`${DB_PASSWORD}` is read from a `.env` file next to `compose.yaml`. Keep that file out of git.

```bash
docker compose up -d                          # create or update whatever changed
docker compose up -d --wait                   # in CI: return only once services are healthy
docker compose ps
docker compose logs -f app
docker compose config                         # the final config, with variables filled in
docker compose pull && docker compose up -d   # deploy a new image tag
docker compose exec db sh
docker compose down                           # remove containers and the network, keep volumes
docker compose down -v                        # also delete the volumes, and the database with them
```

- `depends_on` on its own only waits for the database container to start, not for the database to accept connections. `condition: service_healthy` waits for its healthcheck. The app should still retry its connection, because the database can restart later too.
- When a value isn't what you expect, run `docker compose config` before anything else.
- Deploy a fixed tag (a version number or the git commit SHA), not `latest`. You know exactly what's running, and a rollback is a one-line change.
- `restart: unless-stopped` brings containers back after a crash or a reboot, as long as Docker itself starts at boot (`systemctl enable docker`).
- The top-level `version:` key is obsolete. Current Compose ignores it and prints a warning.

## Logs, limits and exit codes

The default `json-file` log driver doesn't rotate anything, so on a busy server container logs slowly fill `/var/lib/docker`. Turn on rotation once in `/etc/docker/daemon.json`:

```json
{
  "log-driver": "json-file",
  "log-opts": { "max-size": "10m", "max-file": "3" }
}
```

Then run `sudo systemctl restart docker`. Two catches: the setting only applies to containers created after the change (recreate them with `docker compose up -d --force-recreate`), and restarting the daemon also restarts running containers unless `"live-restore": true` is set. See [configure logging drivers](https://docs.docker.com/engine/logging/configure/).

Set memory limits too: `--memory 512m`, or `deploy.resources.limits` in Compose. Without one, a container with a memory leak can push the whole host into the OOM killer, and the kernel picks which process dies. It might not be the leaking one.

Exit codes (`docker inspect -f '{{.State.ExitCode}}' app`):

| Code | Usually means |
|---|---|
| 0 | The main process finished normally. For a service that should keep running, it probably went to the background or had nothing to do |
| 1 | An application error. Read `docker logs` |
| 125 | `docker run` itself failed (an unknown flag, an invalid option) |
| 126 | The command exists but can't be executed (permissions, not a binary) |
| 127 | The command doesn't exist in the image |
| 137 | Killed by SIGKILL (128 + 9): the OOM killer (`OOMKilled=true`) or `docker stop` running out of time |
| 143 | Ended by SIGTERM (128 + 15), the normal result of `docker stop`. Images with another `STOPSIGNAL` give 128 + that signal's number (nginx: 131) |

## When something breaks

- **It exits right after starting.** Check `docker logs app` and the exit code first. Then start the image with a shell and look around: `docker run --rm -it --entrypoint sh myapp:1.4.2`. Common causes are a missing environment variable, a wrong path, or a process that forks into the background so PID 1 exits.
- **`exec format error`.** The image was built for another CPU architecture (an arm64 laptop, an amd64 server), or an entrypoint script has no `#!/bin/sh` line. Check with `docker image inspect -f '{{.Architecture}}' myapp:1.4.2`, and build for the server with `docker buildx build --platform linux/amd64`.
- **The port isn't reachable.** Is the app listening on `0.0.0.0` inside (`ss -tlnp` from netshoot)? Is the port published (`docker port app`)? Then check the host firewall and the cloud security group.
- **"Permission denied" on a volume.** A UID mismatch or an SELinux label, see above.
- **One container can't resolve another.** Are both on the same user-defined network? `docker network inspect` tells you.
- **The disk is full.** `docker system df`, then clear build cache and old images. Each container's log file sits under `/var/lib/docker/containers/`; `docker inspect -f '{{.LogPath}}' app` gives the exact path.
- **It works on my machine but not on the server.** Compare the image digest (`docker image inspect -f '{{index .RepoDigests 0}}' myapp:1.4.2`), the final config (`docker compose config`) and the architecture.
- **`permission denied while trying to connect to the Docker daemon socket`.** The user isn't in the `docker` group, or hasn't logged in again since being added.

## Security basics

- **The `docker` group is root on the host.** Anyone who can talk to the Docker socket can start a container that mounts the host's `/`. Only add users and CI runners that would have root anyway. The same goes for mounting `/var/run/docker.sock` into a container, a common shortcut for CI jobs and dashboards.
- **Run with fewer privileges** whenever the app allows it:

```bash
docker run -d --read-only --tmpfs /tmp \
  --cap-drop ALL --security-opt no-new-privileges \
  --user 1000:1000 myapp:1.4.2
```

- **Keep images small and fresh.** Official or verified base images, `-slim` or distroless variants, regular rebuilds to pick up security patches, and an image scanner in CI (Trivy, Grype or Docker Scout).
- **Don't publish database ports** to the internet. Let only the app reach the database over the Docker network.

Docker's [security overview](https://docs.docker.com/engine/security/) goes deeper.

## Going further

- **What's under the hood.** `docker inspect -f '{{.State.Pid}}' app` gives the container's PID on the host, and `sudo nsenter -t <pid> -n ss -tlnp` runs the host's `ss` inside the container's network namespace. From there: overlay filesystems, cgroups v2 (see [Linux for ops work](/knowledge/linux-server-essentials/)), and the chain Docker → containerd → runc that runs containers according to the OCI spec.
- **BuildKit in CI.** Multi-architecture images (`docker buildx build --platform linux/amd64,linux/arm64`) and build cache shared through a registry (`--cache-to`/`--cache-from` with `type=registry`) usually cut CI build times the most. Rootless BuildKit and Buildah build images without privileged runners or the host's Docker socket.
- **Podman and rootless Docker.** Podman has no daemon, runs rootless by default and mostly matches Docker's CLI (the default on Fedora and RHEL); rootless Docker and `userns-remap` map root in the container to an unprivileged host user.
- **Supply chain.** SBOM and provenance attestations generated at build time, image signing with cosign, pinning images by digest.
- **Kubernetes.** Healthchecks become probes, limits become `resources`, volumes become PersistentVolumes, and a Compose service becomes a Deployment plus a Service: start with [Kubernetes basics](/knowledge/kubernetes-basics/).
