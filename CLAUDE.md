# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

Personal website: plain static HTML/CSS/JS with no build step, no package manager, no tests, and no linter. To preview, run `python3 -m http.server` from the repo root and visit http://localhost:8000 (the landing page loads ES modules through an import map, so it does not work from `file://`; the other pages can still be opened directly).

Pages: `index.html` (the landing page, see below), `home.html` (about: bio, projects, experience summary, links; also the text version of the landing page), `projects.html` (projects with key figures), `experience.html` (experience timeline, education, skills), `moat-finder.html` (project write-up). The content pages share `style.css` and `latent.js`; every page, the landing page included, uses `lang.js`.

## Architecture

### Bilingual content (English/French)

Every page holds its full content twice, in a `<div data-lang="en">` block and a `<div data-lang="fr">` block (small inline strings such as nav labels use `<span data-lang="...">`). How it works:

- `lang.js` is loaded in `<head>` (not deferred) so it sets `<html lang>` before first paint. It chooses the language from `localStorage["lang"]`, falling back to `navigator.language` (French if it starts with `fr`, otherwise English).
- `style.css` hides whichever `[data-lang]` doesn't match `html[lang]`.
- The page title is switched from the `data-title-en` / `data-title-fr` attributes on `<html>`.
- The `.lang-toggle` button in the header starts `hidden` and is shown by `lang.js`, so it never appears without JS.

**Any content change has to be made in both the English and French blocks.** French copy uses French typography: a non-breaking space before `:` (`&nbsp;:`), French date formats (`mai 2024`), and decimal commas (`3,87`). French text about Idris uses masculine forms (`ingénieur`, `animateur`).

### Shared page shell

There are no templates or includes, so the `<head>` (meta, inline SVG favicon, font preload, stylesheet, `lang.js`, `latent.js`), the `<header class="site-header">` nav (About, Projects, Experience; the name links back to `index.html`) and the footer are copied into each content page. When you add a page or a nav link, update every HTML file, and set `aria-current="page"` on the current page's nav link.

The `<meta name="theme-color">` tag in each content page's `<head>` repeats `--bg` from `style.css` (`#05070c`); keep them in step when the background color changes.

### Styling

The content pages are always dark: text in a single column over a deep-space starfield. `style.css` defines all colors as CSS custom properties on `:root`; use those variables rather than hard-coded colors. `--c1` to `--c5` are the cluster colours of the background, in page order, and match `COLORS` in `latent.js`. Keep the background colour on `html`, not `body`, or it paints over the background canvases. Fonts are self-hosted in `fonts/` (Instrument Sans, JetBrains Mono, Jost; SIL OFL).

Shared building blocks: `.eyebrow` (mono path above an `h1`), `.lede`; `.index` > `.item` for numbered entries divided by hairlines (`.item-head`, `.item-no`, `.item-title`, `.item-status`, `.item-sub`, `.item-lede`, `dl.figures` for key figures, `ul.points`, `.item-meta`, `.item-links`), with `.timeline` and `.when` turning them into the experience timeline; `.entries` / `.entry-title` / `.entry-meta` / `.entry-desc` / `.tag` for the compact lists on `home.html`; `.article` / `.article-meta` for write-up pages; `dl.skills`. Each `.item` takes its accent `--c` from its position. Animations (status dot, typing cursor, the background's drift) respect `prefers-reduced-motion`.

### Content-page background (`latent.js`)

`latent.js` (deferred, plain WebGL2, no libraries) adds two fixed canvases behind the page: a starfield with twinkling field stars and star clusters (each with a faint nebula and constellation lines), and a 2D canvas with tool names floating in each cluster. Scrolling moves the camera through the clusters, so the one beside the current section lights up. `<body data-latent="...">` picks the word set (`about`, `projects`, `experience`, `moat`), one cluster per entry in page order. Without WebGL2 the page keeps its plain background; `?debug` logs shader errors.

### Home-page status line

`home.html` ends with an inline script that alternates the status text between a French and an English phrase using a typing effect, and updates the element's `lang` attribute as it goes. The `phrases` array in that script must match the initial text in `#status-text`.

### Landing page (`index.html` and `landing/`)

`index.html` is a three.js scene in homage to *2001: A Space Odyssey*: a black 1:4:9 monolith on a salt flat under the Milky Way. It opens low on the water as the sun clears the slab beneath a crescent moon, HELLO WORLD types itself on the face, and the face becomes an amber terminal. The face is the `#face` element inside `<canvas id="gl">`, 660 x 1150 page pixels.

- `landing/html-layer.js` is the HTML-in-Canvas bridge. In Chrome and Edge with HTML-in-Canvas the browser paints `#face` into a WebGL texture and hit tests it where it is drawn; everywhere else the same element is laid over the scene with a CSS `matrix3d`, so it works in any WebGL2 browser. Elements that should be hit-tested during calibration carry `data-hit`.
- `landing/landing.js` is the scene, timeline, terminal and input; `landing/landing.css` styles the face and the corner controls. three.js r160 and the addons it uses are vendored in `vendor/three/` and loaded through the import map in `index.html`.
- The face is seen small, so keep its text large, and check that it still fits in both languages after any copy change: `?audit` logs the overflow of the panel and of the face for `en` and `fr` (all must be 0). The `.go` links under the about text lead to the content pages; links with `data-go` play a short push-in and fade before loading the page.
- The typed "who" line is in `WHO` in `landing.js` (English and French); terminal replies take `[English, French]` pairs. Labels in the markup are bilingual with `data-lang`; `landing/landing.css` carries its own copy of the language rule because the landing page does not load `style.css`.
- Without WebGL2 (or if the scripts fail to load, or without JS) the page goes to `home.html`. After the opening has played once in a visit (`sessionStorage`), the page starts at the finished terminal.
- The landing page is always dark, so its `theme-color` is `#000000`.
- Test hooks: `?t=<seconds>` (jump in time, no fade), `?intro` (replay the opening), `?fallback` (force the CSS fallback), `?debug` (log the HTML-in-Canvas mode and show it on screen), `?cmd=<command>`, `?audit`, and `window.__render(seconds)`.

## Repo notes

- `vendor/` (three.js r160) and `fonts/` hold unmodified third-party files with their licences. Don't edit or review them; update them only by replacing them with another release.
- `*.pdf` is gitignored on purpose: the resume PDF in the working directory contains private contact details and must never be committed.
- Changes go to `main` via pull requests from feature branches. `.github/workflows/claude-code-review.yml` runs an automated Claude review on every PR, and `claude.yml` responds to `@claude` mentions in issues and PRs.
