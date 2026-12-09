# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

Personal website: plain static HTML/CSS/JS with no build step, no package manager, no tests, and no linter. To preview, open `index.html` in a browser (or run `python3 -m http.server` from the repo root and visit http://localhost:8000).

Pages: `index.html` (home: bio, projects, experience summary, links), `moat-finder.html` (project write-up), `experience.html` (full experience, education, skills). All share `style.css` and `lang.js`.

## Architecture

### Bilingual content (English/French)

Every page holds its full content twice, in a `<div data-lang="en">` block and a `<div data-lang="fr">` block (small inline strings such as nav labels use `<span data-lang="...">`). How it works:

- `lang.js` is loaded in `<head>` (not deferred) so it sets `<html lang>` before first paint. It chooses the language from `localStorage["lang"]`, falling back to `navigator.language` (French if it starts with `fr`, otherwise English).
- `style.css` hides whichever `[data-lang]` doesn't match `html[lang]`.
- The page title is switched from the `data-title-en` / `data-title-fr` attributes on `<html>`.
- The `.lang-toggle` button in the header starts `hidden` and is shown by `lang.js`, so it never appears without JS.

**Any content change has to be made in both the English and French blocks.** French copy uses French typography: a non-breaking space before `:` (`&nbsp;:`), French date formats (`mai 2024`), and decimal commas (`3,87`). French text about Idris uses masculine forms (`ingénieur`, `animateur`).

### Shared page shell

There are no templates or includes, so the `<head>` (meta, inline SVG favicon, stylesheet, `lang.js`) and the `<header class="site-header">` nav are copied into each page. When you add a page or a nav link, update every HTML file, and set `aria-current="page"` on the current page's nav link.

The `<meta name="theme-color">` tags in each page's `<head>` repeat the light and dark `--bg` values from `style.css` (`#fbf9f4` / `#171614`); keep them in step when the background color changes.

### Styling

`style.css` defines all colors as CSS custom properties on `:root`, with dark-mode overrides under `@media (prefers-color-scheme: dark)`. Use those variables rather than hard-coded colors. Shared building blocks: `.entries` / `.entry-title` / `.entry-meta` / `.entry-desc` / `.tag` for project and experience lists, `.article` / `.article-meta` for write-up pages, and `.role` / `dl.skills` for the experience page. Animations (status dot, typing cursor) respect `prefers-reduced-motion`.

### Home-page status line

`index.html` ends with an inline script that alternates the status text between a French and an English phrase using a typing effect, and updates the element's `lang` attribute as it goes. The `phrases` array in that script must match the initial text in `#status-text`.

## Repo notes

- `*.pdf` is gitignored on purpose: the resume PDF in the working directory contains private contact details and must never be committed.
- Changes go to `main` via pull requests from feature branches. `.github/workflows/claude-code-review.yml` runs an automated Claude review on every PR, and `claude.yml` responds to `@claude` mentions in issues and PRs.
