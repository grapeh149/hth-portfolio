---
title: "GitLab CI/CD and self-hosted runners: pipelines that are fast, safe and easy to debug"
summary: How GitLab runs a job, a pipeline that covers the essentials (rules, needs, cache, artifacts, environments), variables and OIDC instead of stored cloud keys, building images in CI, running your own runners, and a checklist for when a pipeline misbehaves.
category: cicd
tags: [GitLab CI, GitLab Runner, CI/CD, Docker, OIDC]
created: 2026-11-22
---

For anyone who writes `.gitlab-ci.yml` files or runs GitLab runners; it assumes Git and Docker basics ([Docker in practice](/knowledge/docker-essentials/)). The YAML in this note was validated against GitLab's official CI schema, and the facts were checked against the GitLab documentation (GitLab 18/19, GitLab Runner 19). Keywords marked as newer won't exist on old self-managed instances.

## How GitLab runs a job

```plaintext
                HTTPS, always opened by the runner
┌────────────┐                          ┌──────────────────┐
│ GitLab     │◄── 1. any job for me? ───│ gitlab-runner    │
│ pipeline,  │── 2. job, variables ────►│ (private subnet) │
│ variables, │                          │                  │
│ artifacts, │◄── 4. log, artifacts ────│  ┌────────────┐  │
│ job logs   │                          │  │ 3. job     │  │
└────────────┘                          │  │  container │  │
                                        │  └────────────┘  │
                                        └──────────────────┘
```

- **GitLab** stores the pipeline: which jobs exist, in which order, with which variables. It never connects to your runners.
- **The runner** polls GitLab over HTTPS, asks for a job, runs it, and streams the log back. Because the runner opens the connection, it needs outbound HTTPS to GitLab and no inbound port at all, which is why a runner can sit in a private subnet.
- **The executor** decides where the job runs. With the `docker` executor every job gets a fresh container from the job's `image:`, the repository is cloned into `$CI_PROJECT_DIR`, and nothing survives the job unless you save it as cache or artifacts.
- **Stages** run one after another; jobs in the same stage run in parallel. `needs:` overrides that: a job starts as soon as the jobs it needs have finished, whatever their stage.

Most "it works on my machine but not in CI" problems come from that fresh environment: a different image, no files from earlier jobs, no interactive terminal, and only the variables GitLab passes in.

## A pipeline that covers the basics

```yaml
stages: [test, build, deploy]

# Merge request pipelines for MRs, branch pipelines otherwise, never both for the same push
workflow:
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
    - if: $CI_COMMIT_BRANCH && $CI_OPEN_MERGE_REQUESTS
      when: never
    - if: $CI_COMMIT_BRANCH
    - if: $CI_COMMIT_TAG

default:
  image: node:24-slim
  interruptible: true # a newer pipeline on the same branch cancels this one

test:
  stage: test
  cache:
    key:
      files: [package-lock.json] # new cache only when dependencies change
    paths: [.npm/]
  script:
    - npm ci --cache .npm --prefer-offline
    - npm test
  artifacts:
    when: always
    reports:
      junit: junit.xml # test results show up in the merge request
    expire_in: 1 week

build-image:
  stage: build
  image: docker:29-cli
  services:
    - docker:29-dind
  variables:
    DOCKER_TLS_CERTDIR: "/certs"
  before_script:
    - echo "$CI_REGISTRY_PASSWORD" | docker login -u "$CI_REGISTRY_USER" --password-stdin "$CI_REGISTRY"
  script:
    - docker build -t "$CI_REGISTRY_IMAGE:$CI_COMMIT_SHORT_SHA" .
    - docker push "$CI_REGISTRY_IMAGE:$CI_COMMIT_SHORT_SHA"
  rules:
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH

deploy-production:
  stage: deploy
  image: alpine:3
  needs: [build-image]
  environment:
    name: production
    url: https://app.example.com
  resource_group: production # one deployment at a time
  interruptible: false # never cancel a deployment halfway
  rules:
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH
      when: manual
  script:
    - ./deploy.sh "$CI_REGISTRY_IMAGE:$CI_COMMIT_SHORT_SHA"
```

### workflow: which pipelines run at all

Without `workflow:rules`, a push to a branch that has an open merge request can start two pipelines: a branch pipeline and a merge request pipeline. The four rules above are GitLab's documented pattern: run a merge request pipeline when there is an MR, skip the branch pipeline in that case, and run branch and tag pipelines otherwise.

### rules: whether a job is added, and how

- Rules are checked from top to bottom, and the **first one that matches decides**. If none matches, the job isn't added to the pipeline.
- `when: never` excludes the job; `when: manual` adds it as a button; `when: on_success` is the default.
- A manual job defined in `rules` doesn't let the pipeline finish until someone runs it; the pipeline shows **blocked**. That's what you want before a production deploy. Add `allow_failure: true` if the manual job is optional.
- `rules: changes` compares the files changed by the push. For a **new branch**, and for pipelines without a push (tags, schedules, manual runs), it is always true, so the job runs anyway. `changes: compare_to: refs/heads/main` makes the comparison explicit.
- `only:` and `except:` are the older syntax. Don't mix them with `rules:` in the same job.

### needs: run as soon as possible

`needs: [build-image]` starts the deploy right after that job instead of waiting for the whole `build` stage. `needs: []` starts a job immediately when the pipeline is created, which is handy for linters. Two catches: a job with `needs` only downloads artifacts from the jobs it lists, and if `rules` remove a needed job from the pipeline, the pipeline fails to be created. Use `needs: [{ job: build-image, optional: true }]` when the needed job is sometimes absent.

### cache or artifacts?

| | Cache | Artifacts |
|---|---|---|
| Purpose | Speed: dependencies downloaded from the internet | Results: build output, reports, files later jobs need |
| Stored | On the runner host, or in S3/GCS with a distributed cache | In GitLab |
| Guaranteed? | No. A different runner, a cleared disk or a new key means a miss | Yes, until `expire_in` |
| Next jobs | Any job with the same key, if it lands on a runner that has it | Jobs in later stages, or the jobs that `needs` them |

Never rely on cache for correctness. If a later job must have a file, pass it as an artifact. And with more than one runner, configure a distributed cache (below), or each runner keeps its own cache and you get misses that look random.

## Variables and secrets

Predefined variables you'll use all the time: `CI_COMMIT_SHA` and `CI_COMMIT_SHORT_SHA`, `CI_COMMIT_REF_SLUG` (branch name made safe for URLs and tags), `CI_DEFAULT_BRANCH`, `CI_PIPELINE_SOURCE`, `CI_REGISTRY_IMAGE`, `CI_PROJECT_DIR`, `CI_ENVIRONMENT_NAME`, `CI_JOB_TOKEN`.

Variables you define under **Settings → CI/CD → Variables** have options that matter:

- **Protected**: the variable exists only in pipelines for protected branches and tags. The classic surprise: production credentials are protected, so the same job on a feature branch sees an empty value. That's the point; don't "fix" it by unprotecting them.
- **Masked** (the default for new variables) hides the value in job logs. The value must be one line, without spaces, and at least 8 characters. Masking only covers the log: a script can still send the value anywhere, and a slightly altered form (base64, escaped) isn't masked. **Masked and hidden** also stops anyone from reading the value back in the UI after saving.
- **File** type writes the value to a temporary file and puts the file's path in the variable. Use it for kubeconfigs, certificates and service account JSON, so tools get a path, as they expect.
- **Environment scope** limits a variable to `production`, `staging/*` and so on, matched against the job's `environment:`.

`CI_DEBUG_TRACE: "true"` prints every command and every variable, secrets included. Use it on a branch you control and delete the job log afterwards.

### OIDC instead of stored cloud keys

Instead of keeping an AWS access key in a CI variable, let the job prove who it is with a short-lived token signed by GitLab, and let AWS exchange it for temporary credentials:

```yaml
deploy-static:
  stage: deploy
  image:
    name: amazon/aws-cli:2.42.1
    entrypoint: [""]
  id_tokens:
    AWS_ID_TOKEN:
      aud: https://gitlab.example.com
  variables:
    AWS_ROLE_ARN: arn:aws:iam::123456789012:role/gitlab-deploy
    AWS_WEB_IDENTITY_TOKEN_FILE: /tmp/web-identity-token
  script:
    - echo "$AWS_ID_TOKEN" > "$AWS_WEB_IDENTITY_TOKEN_FILE"
    - aws sts get-caller-identity # proves which role the job is using
    - aws s3 sync dist/ s3://my-site-bucket/ --delete
  rules:
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH
```

The AWS CLI and SDKs read `AWS_ROLE_ARN` and `AWS_WEB_IDENTITY_TOKEN_FILE` and assume the role on their own. On the AWS side, register GitLab as an IAM OIDC identity provider (the provider URL is your GitLab URL, the audience is the `aud` above) and give the role a trust policy that only accepts tokens from the right project and branch:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": { "Federated": "arn:aws:iam::123456789012:oidc-provider/gitlab.example.com" },
      "Action": "sts:AssumeRoleWithWebIdentity",
      "Condition": {
        "StringEquals": {
          "gitlab.example.com:aud": "https://gitlab.example.com",
          "gitlab.example.com:sub": "project_path:mygroup/myapp:ref_type:branch:ref:main"
        }
      }
    }
  ]
}
```

- The `sub` claim has the form `project_path:{group}/{project}:ref_type:{branch|tag}:ref:{name}`. Without a `sub` condition, any project on that GitLab instance could assume the role.
- AWS downloads GitLab's signing keys from the provider URL, so **the GitLab instance must be reachable from the internet**. A GitLab that only lives inside a VPN needs its OIDC discovery documents published somewhere public first (GitLab's docs describe the setup).
- On GitLab Self-Managed and Dedicated, only `sub` and `aud` can be used as condition keys. On GitLab.com, AWS also accepts `project_id` and `namespace_id`; prefer them, because unlike `project_path` they don't change when a group or project is renamed.

## Building images in CI

| Approach | How | Watch out for |
|---|---|---|
| Docker-in-Docker | A `docker:dind` service runs a separate daemon for each job | The runner must be `privileged`. Each job starts with an empty layer cache |
| Host socket | Mount `/var/run/docker.sock` into the job | Every job controls the host's Docker daemon, which is root on the runner host. Jobs can see and break each other's containers |
| Rootless builders | Rootless BuildKit or Buildah | No privileged mode, no daemon. A little more setup |

For Docker-in-Docker with TLS (the pipeline above), the runner needs `privileged = true` and a shared `/certs/client` volume (see the config below). Without them you get `Cannot connect to the Docker daemon at tcp://docker:2375`: since Docker 19.03 the dind service starts on TLS (port 2376), and the client can't find the certificates.

Because each dind job starts with an empty cache, every layer gets rebuilt. Keep a build cache in the registry:

```bash
docker buildx create --use --driver docker-container
docker buildx build \
  --cache-from type=registry,ref=$CI_REGISTRY_IMAGE:buildcache \
  --cache-to type=registry,ref=$CI_REGISTRY_IMAGE:buildcache,mode=max \
  -t "$CI_REGISTRY_IMAGE:$CI_COMMIT_SHORT_SHA" --push .
```

The `docker-container` driver is there because the default `docker` driver only exports a registry cache when the containerd image store is enabled.

Docker Hub limits anonymous pulls, and a busy runner hits that limit. Pull base images through GitLab's Dependency Proxy, `image: ${CI_DEPENDENCY_PROXY_GROUP_IMAGE_PREFIX}/node:24-slim`, or through a registry mirror.

## Running your own runners

Create the runner in the UI (project, group or admin area: **CI/CD → Runners → New runner**). Tags, description and "run untagged jobs" are set there. GitLab gives you a runner authentication token starting with `glrt-`; register the machine with it:

```bash
sudo gitlab-runner register --non-interactive \
  --url https://gitlab.example.com \
  --token "$RUNNER_TOKEN" \
  --executor docker \
  --docker-image alpine:3
```

The old registration tokens (`--registration-token`) are deprecated; use the runner creation workflow above. Registration writes `/etc/gitlab-runner/config.toml`, which you then tune:

```toml
concurrent = 8 # total jobs at once, across every [[runners]] below

[[runners]]
  name = "docker-1"
  url = "https://gitlab.example.com"
  token = "glrt-..." # written by gitlab-runner register
  executor = "docker"
  limit = 8
  [runners.docker]
    image = "alpine:3"
    privileged = true # only for runners that must run Docker-in-Docker
    volumes = ["/certs/client", "/cache"]
    pull_policy = ["if-not-present"]
    memory = "4g"
  [runners.cache]
    Type = "s3"
    Shared = true
    [runners.cache.s3]
      ServerAddress = "s3.amazonaws.com"
      BucketName = "my-runner-cache"
      BucketLocation = "ap-southeast-1"
      AuthenticationType = "iam" # use the instance profile, no keys in the file
```

- `concurrent` caps jobs across the whole process; `limit` caps one `[[runners]]` entry. If `concurrent` stays at 1, jobs queue up no matter how many runners you register.
- `memory` caps each job container. Without it, one job can push the host into the OOM killer.
- `pull_policy = if-not-present` saves pulls, but cached private images can then be used by other projects on the same runner without credentials. Use it only on runners dedicated to your own projects.
- `[runners.cache]` with S3 gives every runner the same cache. `AuthenticationType = "iam"` uses the EC2 instance profile instead of keys in the file.
- **Executors**: `shell` runs jobs directly on the host as the `gitlab-runner` user, so jobs share state and tools; `docker` isolates each job in a container (the usual choice); `kubernetes` runs each job as a pod; `docker-autoscaler` adds and removes cloud VMs for bursts of jobs.
- **Protect deployment runners.** A runner that holds production access should only run jobs from protected branches and tags (a setting on the runner), and jobs reach it through a dedicated tag.

## When a pipeline misbehaves

- **A job doesn't appear.** Its `rules` didn't match, or `workflow:rules` dropped the whole pipeline. Open **Build → Pipeline editor**: the **Validate** tab simulates a pipeline for a branch, and **Full configuration** shows the YAML after every `include` and `extends` has been merged.
- **"This job is stuck because…" or pending forever.** No online runner has all of the job's tags; the runner is protected and the branch isn't; the runner is paused; or `concurrent`/`limit` are full. On the runner host: `sudo gitlab-runner status`, `sudo gitlab-runner list`, `sudo gitlab-runner verify`, and `sudo journalctl -u gitlab-runner -f`.
- **A variable is empty.** It's protected and the branch isn't, its environment scope doesn't match the job's `environment:`, or it was defined in a different project or group.
- **The cache never hits.** The key changes on every run, the paths are outside the project directory (only paths inside `$CI_PROJECT_DIR` can be cached), or jobs land on different runners without a distributed cache.
- **`Cannot connect to the Docker daemon at tcp://docker:2375`.** Docker-in-Docker without matching TLS settings. See "Building images in CI".
- **`exit code 137`.** The job container was killed with SIGKILL, almost always by the OOM killer. Raise `memory` for the runner, or cut what the job loads into memory (test parallelism, bundler workers).
- **The runner host runs out of disk.** Images, stopped containers and cache volumes pile up. GitLab ships a `clear-docker-cache` script for this; run it from cron, or prune with `docker system prune` while no jobs are running.
- **It works locally but not in CI.** Run the job's image locally with your code mounted, `docker run --rm -it -v "$PWD":/app -w /app node:24-slim bash`, and run the script lines one by one. Common differences: a missing tool in the image, a file that only exists on your laptop (often gitignored), no TTY, and different environment variables.
- **Two pipelines for every push.** Branch and merge request pipelines are both running. Use the `workflow:rules` above.

## Deployments and rollback

- Give deploy jobs an `environment:`. GitLab then records what was deployed where, shows it under **Operate → Environments**, and links the URL.
- `resource_group` makes deployments to the same target run one at a time, even across pipelines.
- **Protected environments** restrict who can run the deploy job and can require approvals.
- Deploy an immutable tag (the commit SHA), not `latest`. Rolling back is then **Operate → Environments → Rollback environment** next to an earlier successful deployment, which re-runs that deploy job with its own image tag. This only works if the deploy job is self-contained; if plan and apply are split across jobs (Terraform, for instance), you have to run those jobs by hand.
- Keep `interruptible: false` on deploy jobs, so auto-cancel never stops a deployment halfway.

## Making pipelines faster

- Use `needs:` so jobs don't wait for whole stages.
- Cache dependencies keyed on the lockfile, and keep the cache small.
- Enable **auto-cancel redundant pipelines** and mark jobs `interruptible: true`, so a new push cancels the old pipeline.
- Skip work with `rules: changes`, and split long test suites with `parallel:` or `parallel: matrix`.
- Use small images, pull them through the Dependency Proxy, and avoid uploading huge artifacts you never download.

## Going further

- **Reuse**: `include` (local files, other projects, templates), `extends`, `!reference`, and CI/CD components published in the CI/CD Catalog.
- **Pipeline types and review apps**: parent-child pipelines for monorepos, multi-project pipelines, merge trains for busy main branches, and a temporary environment per merge request removed by `environment:on_stop`.
- **GitOps**: the GitLab agent for Kubernetes, or Flux and Argo CD, so the cluster pulls its desired state instead of CI pushing to it.
- **Security scanning**: GitLab's SAST, secret detection, dependency and container scanning templates. **Scaling runners**: the `docker-autoscaler` executor with the AWS fleeting plugin, or the Kubernetes executor.
