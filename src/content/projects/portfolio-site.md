---
title: Portfolio site
status: done
start: 2026-11-01
end: 2026-11-01
role: Solo
tags: [Astro, TypeScript, Tailwind CSS, Markdown, Cloudflare Pages]
summary: This website. A static, bilingual portfolio where each job and project is a Markdown file.
featured: true
order: 4
tagline: "This site: static, bilingual, strict CSP, deployed by GitHub Actions with a smoke test."
cover: ../../assets/projects/portfolio-site-dark.png
coverLight: ../../assets/projects/portfolio-site-light.png
coverAlt: "Screenshots of this site: the home page, half in the dark theme and half in the light one, and the Vietnamese mobile layout."
---

## Context

I wanted one place for my experience, projects and notes that is as easy to update as a text file, and that ships the way I would ship anything at work: through a pipeline, with checks, and with numbers to show it is fast.

## How it ships

```plaintext
git push (main)
  │
  ▼
GitHub Actions
  ├─► npm ci
  ├─► astro check + astro build (types, content schema)
  ├─► wrangler pages deploy ──► Cloudflare Pages
  └─► smoke test: wait until the live site serves this
      commit's <meta name="build-sha">, then check pages
```

Pull requests only build; pushing to `main` builds and deploys.

## Decisions

- **Static HTML.** Astro renders everything at build time; the only JavaScript is small bundled scripts for the theme switch, filters, search, copy buttons and back-to-top.
- **Content as Markdown with a schema.** Each job, project and note is a Markdown file checked against a schema, so a typo in a date fails the build instead of breaking a page. Vietnamese sits next to English and falls back to it.
- **Strict Content Security Policy.** Scripts run only from the site itself or by SHA-256 hash computed at build time; HSTS, frame-ancestors and Permissions-Policy are set in `_headers`.
- **One path to production.** GitHub Actions is pinned to commit SHAs, and Cloudflare's own Git build is turned off, so every live version is a commit that passed the pipeline.
- **Speculate on press, not on hover.** Prefetching pages on hover made scrolling stutter for visitors with ad-blocking extensions: a Chrome trace showed the browser's main thread blocked for ~100 ms each time a link passed under the pointer. Pages now load ahead only when a link is pressed.

## Result

Measured in Chrome with the CPU slowed down 4×:

- Layout shift **0** on the home, experience, projects and note pages, in both languages.
- Scrolling at **16.7 ms per frame** (p95), a steady 60 fps.
- A new page shows **about 0.1 s** after a click.
