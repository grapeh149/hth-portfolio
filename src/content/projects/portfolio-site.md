---
title: Portfolio site
status: in-progress
start: 2026-11-01
role: Solo
tags: [Astro, TypeScript, Tailwind CSS, Markdown, Cloudflare Pages]
summary: This website. A static, bilingual portfolio where each job and project is a Markdown file.
todo:
  - { text: "Build the static site with Astro content collections", done: true }
  - { text: "English and Vietnamese content", done: true }
  - { text: "Push the repository to GitHub", done: false }
  - { text: "Deploy to Cloudflare Pages with SITE_URL set", done: false }
  - { text: "Custom domain with Cloudflare DNS and TLS", done: false }
  - { text: "Lighthouse ≥ 95 on every page", done: false }
  - { text: "Publish the first note (a runbook or post-mortem)", done: false }
---

## Why

I wanted one place for my experience and projects, including the ones I haven't started yet, that's as easy to update as a text file.

## How it works

- Astro turns everything into plain HTML at build time, so there's almost no JavaScript on the page.
- Each job and project is a Markdown file checked against a schema. A typo in a date fails the build instead of breaking a page.
- English is the main version. Vietnamese translations sit next to it, and anything not translated falls back to English.
- Pushing to the main branch rebuilds and redeploys the site.
