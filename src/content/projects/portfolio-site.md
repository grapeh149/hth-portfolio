---
title: Portfolio site
status: done
start: 2026-11-01
end: 2026-11-01
role: Solo
tags: [Astro, TypeScript, Tailwind CSS, Markdown, Cloudflare Pages]
summary: This website. A static, bilingual portfolio where each job and project is a Markdown file.
todo:
  - { text: "Build the static site with Astro content collections", done: true }
  - { text: "English and Vietnamese content", done: true }
  - { text: "Push the repository to GitHub", done: true }
  - { text: "CI/CD: GitHub Actions deploys to Cloudflare Pages on every push", done: true }
  - { text: "Custom domain with Cloudflare DNS and TLS", done: true }
  - { text: "Publish the first note (a runbook or post-mortem)", done: true }
  - { text: "Security headers and a Content Security Policy", done: true }
  - { text: "Social preview image (Open Graph)", done: true }
  - { text: "Lighthouse ≥ 95 on every page", done: true }
  - { text: "Serve www.thaihuyhoang.me as well", done: true }
  - { text: "Publish case studies of my work at PMAX", done: true }
  - { text: "Move to Node 24 and upgrade Astro (security fixes)", done: true }
---

## Why

I wanted one place for my experience and projects, including the ones I haven't started yet, that's as easy to update as a text file.

## How it works

- Astro turns everything into plain HTML at build time, so there's almost no JavaScript on the page.
- Each job and project is a Markdown file checked against a schema. A typo in a date fails the build instead of breaking a page.
- English is the main version. Vietnamese translations sit next to it, and anything not translated falls back to English.
- Pushing to the main branch rebuilds and redeploys the site.
- Security headers and a Content Security Policy that only runs the site's own scripts; inline ones are allowed by hash.
