---
publish: true
title: Developer Guide
nav_order: 70
aliases:
  - Development
tags:
  - guide/development
description: Set up the toolchain, run the test suites, and work within the website module boundaries.
created: 2026-08-02
updated: 2026-08-02
---

# Developer Guide

This page is for contributors changing the implementation. To use the published gem or Action in another repository, follow [[docs/Integration|Host Integration]].

## Workspace boundary

`website/` contains the compiler, templates, frontend sources, dependencies, and tests. Project documentation lives in `website/jekyll-obsidian-docs/`. The gem includes runtime files and compiled assets only. Host content and configuration remain independent of the installation directory.

Runtime output is under the host root's `.jekyll-obsidian-cache/`. Frontend development assets are under `website/.jekyll-obsidian-cache/assets/`; packaging copies the selected build into `website/assets/`, which is ignored by Git.

## Set up the toolchain

Install Ruby 4.0.x, Node.js 26.x, pnpm 11.18.0, and Git on macOS, Linux, or WSL. The pnpm version is pinned in `website/package.json`; install it if needed with `npm install --global pnpm@11.18.0`. From the repository root:

```sh
website/bin/setup
website/bin/dev
```

Setup checks the pnpm version against `packageManager` before installing locked Ruby and Node dependencies and building the gem. `website/pnpm-lock.yaml` is the sole frontend lockfile; use pnpm to update dependencies. `pnpm-workspace.yaml` approves the pinned esbuild build script, disables optional fsevents builds and rejects unreviewed dependency builds. After editing frontend sources, rerun the package command before previewing. Restart the preview after changing Ruby implementation files.

On native Windows, install RubyInstaller Ruby+Devkit 4.0.6, Bundler 4.0.16, Node 26, pnpm 11.18.0 and Git globally, then open a fresh PowerShell. Use the underlying commands instead of the Unix shell wrappers:

```powershell
cd website
gem install bundler -v 4.0.16 --no-document
bundle install
pnpm install --frozen-lockfile
pnpm run build
bundle exec ruby scripts/package.rb --skip-assets
bundle exec rake test
pnpm run test:prepared
pnpm run build:browser-sites
pnpm exec playwright install chromium
pnpm exec playwright test
```

Gems use the shared Ruby installation. The lockfile includes `x64-mingw-ucrt`; pnpm links dependencies under `website/node_modules`. Directory-link tests use junctions when symbolic-link privileges are unavailable. File-link tests require Windows Developer Mode or symbolic-link privileges and otherwise skip with a reason; Windows cannot create the control-character filenames covered by the POSIX audit test. Audit tests invoke Ruby directly, and preview tests terminate only their isolated child process.

## Run the tests

```sh
website/bin/test
```

This builds assets and the gem, runs compiler and runtime tests, installs the actual gem in an isolated host, then runs TypeScript and Node tests. The package smoke test makes package files read-only and rejects Node and package-manager execution during the host build.

For browser coverage:

```sh
(cd website && pnpm exec playwright install --with-deps chromium)
RUN_BROWSER_TESTS=1 website/bin/test
```

Do not bypass package tests when running Ruby checks separately: rebuild assets and run `bundle exec ruby scripts/package.rb --skip-assets` first. The installed-gem test builds both themes in English and Simplified Chinese, checks their lazy entries and workers, and verifies that packaged files remain unchanged.

The build manifest records each theme's and feature's deployable files. Each theme ships its own SVG favicon matching the site mark. The shared head resolves its URL against the deployment base path. Graph, previews, math, Mermaid, and search load independently of both theme entries. Both themes load archive controls, favorites, the media viewer and source copying only on pages with the corresponding content. Each theme’s synchronous JavaScript is limited to 45,000 bytes and 18,000 bytes gzipped. Run `--skip-assets` only after a fresh asset build.

The website checks in the browser modules it uses under `src/frontend/vendor/pretty-aui`. The CLI generates the graph recipe and token stylesheet from pretty-aui. Keep the module maps and declarations with the checked-in runtime for verification. Published assets include its license and omit source maps. The build checks lazy dependencies using esbuild imports and keeps file hashes and initial script sizes in the private build cache. To refresh the modules, run the following commands in `website/` with the CLI built from the same pretty-aui revision as the recipes. Review local edits before replacing generated files.

```sh
entries=@pretty-aui/core/dom,@pretty-aui/core/focus,@pretty-aui/core/native-dialog,@pretty-aui/core/scroll,@pretty-aui/wikilink/graph,@pretty-aui/wikilink/outline,@pretty-aui/wikilink/preview
pretty-aui vendor src/frontend/vendor/pretty-aui --entries "$entries"
pretty-aui add relationship-graph
pretty-aui vendor src/frontend/vendor/pretty-aui --entries "$entries" --check
pretty-aui diff relationship-graph --check
```

Copy `styles/hover-preview.css` from the same web-dom registry to `src/frontend/styles/aui/`. Keep theme overrides in `styles.css`. The website owns the color scheme, server-rendered dialog and navigation markup, and the preview card’s keyboard access and localized text.

The native dialog binding shares theme synchronization with previews. Graph rendering, preview loading and floating positioning stay outside the initial theme scripts. The compiler supplies published links, graph data and the preview catalog. The Jekyll adapter exposes the compiler’s default messages to templates so graph and preview labels also work when localization is disabled. Browser recipes in `src/frontend/ui` present those records using the exported pretty-aui modules. The Canvas graph retains its linked-note fallback and keyboard-accessible links; previews expand up to four levels using only catalog-verified links.

The project workflow runs this full suite. Downstream workflows build and verify only their host content.

Visual snapshots are separate for each operating system because native font rendering differs. After an intentional UI change, review and update the Windows and Linux baselines with `pnpm exec playwright test site-visual.spec.ts theme-visual.spec.ts --update-snapshots`, then rerun without that flag. Linux baselines must also pass the Ubuntu CI browser run.

## Build a production fixture

```sh
website/bin/build --example --theme minimal \
  --url https://example.test --baseurl /jekyll-obsidian \
  --destination site-fixture
```

The output is `.jekyll-obsidian-cache/site-fixture/`. The contributor wrapper builds frontend assets and then calls the same runtime as the installed gem. `--skip-assets` reuses an existing frontend build.

## Build and release a gem

```sh
(cd website && bundle exec ruby scripts/package.rb)
```

The gem is written to `pkg/`. The package task requires a complete asset manifest and excludes project documentation, tests, Node dependencies, and caches. See [[docs/development/releasing|Releasing]] for the first publication and the versioned Action.

## Authored content trust

Raw HTML in public notes is trusted author input. The compiler removes HTML and Obsidian comments, rejects dangerous Markdown URL schemes, and does not publish local attachments referenced only by raw HTML attributes.

Production pages include a meta Content Security Policy. Review authored HTML and linked HTTPS media before publishing.

Continue with [[docs/development/architecture|Architecture]], [[docs/development/ofm-conformance|OFM v1 Conformance]], or [[docs/Deployment|Deployment]].
