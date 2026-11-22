---
title: Portfolio site
status: done
start: 2026-11-01
end: 2026-11-01
role: Solo
tags: [Astro, TypeScript, Tailwind CSS, Markdown, Cloudflare Pages]
summary: This website. A static, bilingual portfolio where each job and project is a Markdown file.
---

## Why

I wanted one place for my experience and projects, including the ones I haven't started yet, that's as easy to update as a text file.

## How it works

- Astro turns everything into plain HTML at build time, so there's almost no JavaScript on the page.
- Each job and project is a Markdown file checked against a schema. A typo in a date fails the build instead of breaking a page.
- English is the main version. Vietnamese translations sit next to it, and anything not translated falls back to English.
- Pushing to the main branch rebuilds and redeploys the site.
- Security headers and a Content Security Policy that only runs the site's own scripts; inline ones are allowed by hash.
