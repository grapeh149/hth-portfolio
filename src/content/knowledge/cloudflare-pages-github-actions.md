---
title: "Deploying to Cloudflare Pages from GitHub Actions: the pipeline, production vs preview branches, and a smoke test that checks the commit"
summary: The pipeline behind this site end to end, why a deploy can "succeed" into Preview while the live site doesn't change, the token permission that deploying really needs, a smoke test that waits for the live site to serve the commit just built, and a table of the failures it went through.
category: cicd
tags: [GitHub Actions, Cloudflare Pages, Wrangler, CI/CD]
created: 2026-11-21
updated: 2026-11-23
---

For anyone deploying a static site (Astro, Vite, Hugo…) to Cloudflare Pages from CI; it assumes you know what a GitHub Actions workflow and a repository secret are. The workflow below is the one this site runs (`.github/workflows/deploy.yml`, trimmed, with its messages translated), and the outputs are from Wrangler 4.166 and this project's real deployments on 2026-11-23. General CI practices (runners, caching, OIDC) are in [GitLab CI runners](/knowledge/gitlab-ci-runners/).

## The pipeline

The Pages project uses **Direct Upload**: Cloudflare builds nothing. GitHub Actions builds the site and uploads `dist/` with Wrangler, Cloudflare's CLI.

```plaintext
 push to main ──▶ GitHub Actions job "deploy"
                   1. fail fast if a secret is missing
                   2. npm ci, npm run build
                      (commit SHA → <meta name="build-sha">)
                   3. wrangler pages deploy dist --branch main
                          │
                          ▼
           ┌──────────────────────────────┐
           │ Pages project hth-portfolio  │
           │ --branch main  → Production  │ ← thaihuyhoang.me
           │ any other      → Preview     │ ← <branch>.<project>
           └──────────────┬───────────────┘   .pages.dev
                          ▼
                   4. smoke test: live build-sha = this
                      commit, then /, /vi/ and the CV → 200

 pull request ──▶ job "check": npm ci, npm run build only
```

```yaml
on:
  push:
    branches: [main]
  pull_request:
    branches: [main]
  schedule:
    - cron: "17 0 1 * *" # monthly rebuild: "3 mos" on the CV is computed at build time

concurrency:
  group: ${{ github.workflow }}-${{ github.ref }}
  cancel-in-progress: ${{ github.event_name == 'pull_request' }} # never cancel a production deploy halfway

jobs:
  deploy:
    if: github.event_name != 'pull_request'
    runs-on: ubuntu-latest
    env:
      CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
      CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
    steps:
      - name: Check Cloudflare secrets
        run: |
          if [ -z "$CLOUDFLARE_API_TOKEN" ] || [ -z "$CLOUDFLARE_ACCOUNT_ID" ]; then
            echo "::error::Missing CLOUDFLARE_API_TOKEN or CLOUDFLARE_ACCOUNT_ID"; exit 1
          fi
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
        with: { node-version-file: .nvmrc, cache: npm }
      - run: npm ci
      - run: npm run build
        env:
          PUBLIC_COMMIT_SHA: ${{ github.sha }} # written into <meta name="build-sha">
      - run: npm run deploy:upload # = wrangler pages deploy dist --project-name hth-portfolio --branch main
```

- Actions are **pinned to a commit SHA** with the version in a comment: a tag can be moved to malicious code, a SHA can't. Upgrading means changing both.
- The deploy command lives in `package.json` (`deploy:upload`), so a deploy from a laptop and from CI run the same thing and can't drift apart.

## The token permission that deploying needs

The first deploy failed with:

```text
A request to the Cloudflare API (/accounts/***/pages/projects/hth-portfolio/upload-token) failed.
Authentication error [code: 10000]
```

The token had **Cloudflare Pages: Read**, plus two unrelated permissions (*Account Custom Pages* and *Access: Custom Pages*): typing "Pages" in the permission picker shows all three, and the last dropdown defaults to `Read`. Deploying needs exactly one line: **Account → Cloudflare Pages → Edit**, scoped to the account that owns the project.

- Wrangler printed *Super Administrator - All Privileges*. That's your role on the account, not what the token may do.
- Cloudflare returns code `10000` both for an invalid token and for a valid token without permission. The token's summary page tells you which.

## Production or Preview: the branch decides

A Pages project has one **production branch**. A deploy with `--branch <production branch>` goes to Production; any other branch name becomes a Preview at `<branch>.<project>.pages.dev`, and **the live site doesn't change**. Without `--branch`, Wrangler uses the current git branch.

What happened here: the project was created with the production branch `production`, as Wrangler suggested, while the repository was on `main`. Every deploy became a Preview at `main.hth-portfolio.pages.dev` and CI stayed green. Later, connecting the project to GitHub changed the production branch to `main` and also made Cloudflare build every push itself; its first build returned 404 for every page. Two deploy paths for one site is one too many: Cloudflare's builds were disconnected, and the deploy now passes `--branch main` explicitly.

Check where deploys went:

```text
$ npx wrangler pages deployment list --project-name hth-portfolio
 Environment  Branch   Source    Status            (other columns trimmed)
 Production   main     996000a   5 minutes ago
 Preview      preview  5c731cd   7 minutes ago
 Production   main     5c731cd   1 hour ago
```

Previews are useful on purpose too: `wrangler pages deploy dist --project-name hth-portfolio --branch preview` publishes a build to `preview.hth-portfolio.pages.dev` for review without touching production.

## A smoke test that checks the commit, not just the status code

The first smoke test only checked that the live site returned `200`. When a deploy lands in Preview, the old site still returns `200`. Now every page carries the commit it was built from, and the smoke test waits until the live site serves it:

```bash
for i in $(seq 1 12); do
  live=$(curl -sS --max-time 15 "https://thaihuyhoang.me/" \
    | grep -o 'name="build-sha" content="[^"]*"' | cut -d'"' -f4 || true)
  [ "$live" = "$GITHUB_SHA" ] && break
  echo "live site is on ${live:-?}, waiting for ${GITHUB_SHA}..."; sleep 5
done
[ "$live" = "$GITHUB_SHA" ] || { echo "::error::live site is not on $GITHUB_SHA"; exit 1; }
```

The loop allows a minute for the new deployment to reach the edge. Right after this note's batch was pushed, the live site reported `content="996000a8ceff…"`, the commit in the deployment list above.

## When the deploy goes wrong

| Symptom | Cause | Fix |
|---|---|---|
| `Authentication error [code: 10000]` on `upload-token` | The token is invalid or lacks **Cloudflare Pages → Edit** | Check the token's summary page; add the permission on the right account |
| Deploy succeeded, live site unchanged | `--branch` isn't the project's production branch, so it went to Preview | `wrangler pages deployment list`: the Environment column must say `Production` |
| CI green, old site still live | The smoke test only checked for `200` | Compare the live build SHA with `$GITHUB_SHA` |
| Every push deploys twice, or a broken deployment appears that CI didn't make | Pages' own Git integration is building too | Disconnect it in the project settings; keep one deploy path |
| The deploy job fails at "Check Cloudflare secrets" | The secrets aren't set for this repository or environment | Settings → Secrets and variables → Actions |
| Two pushes in quick succession, the older one ends up live | Deploys ran in parallel | `concurrency` with one group per branch, and no cancelling of production deploys |
| A bad release is live | Anything | Pages dashboard → Deployments → roll back to the previous production deployment, then fix forward |

## Going further

- **Preview deployments per pull request**, with the URL posted as a comment, so reviewers see the change running.
- **`_headers` and `_redirects`** in the output directory for security headers, cache rules and redirects (this site keeps HSTS and cache headers there); test them with `wrangler pages dev dist`, since a plain static preview server doesn't apply them.
- **Pages Functions** for small server-side pieces (forms, redirects with logic) without a separate backend.
- **Cloudflare features in front of the site** (caching, SSL modes, rules): [Cloudflare for operations](/knowledge/cloudflare-operations/); the DNS side of attaching a custom domain: [DNS debugging](/knowledge/dns-debugging-cloudflare/).
