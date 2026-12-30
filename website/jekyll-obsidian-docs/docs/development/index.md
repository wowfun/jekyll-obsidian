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

The build manifest records each theme's and feature's deployable files. Each theme ships its own SVG favicon matching the site mark. The shared head resolves its URL against the deployment base path. Graph, previews, math, Mermaid, and search load independently of the theme entries. Themes load archive controls, favorites, the media viewer and source copying only on pages with the corresponding content. Each theme’s synchronous JavaScript is limited to 45,000 bytes and 18,000 bytes gzipped. Run `--skip-assets` only after a fresh asset build.

The website checks in the pretty-aui browser modules, declarations and source maps under `src/frontend/vendor/pretty-aui`. Published assets include the licenses and omit source maps. The build checks lazy dependencies using esbuild imports and keeps file hashes and initial script sizes in the private build cache.

Set `PRETTY_AUI_ROOT` to a local checkout of [pretty-aui](https://github.com/wowfun/pretty-aui). The current files were generated from a working tree based on `2d7e246a0f1816b2c38dc4dc437879b8dba72913` with local changes to the shared UI and preview sanitizer. That commit alone cannot reproduce this snapshot. Verify the generated files against the source checkout before release.

To refresh the runtime, graph and search recipes, and styles from one checkout, run these commands in `website/`. Review local changes in the vendor, UI and stylesheet directories first. The vendor command removes obsolete files from its destination.

```sh
upstream="${PRETTY_AUI_ROOT:?Set PRETTY_AUI_ROOT to your pretty-aui checkout}"
git -C "$upstream" rev-parse HEAD
git -C "$upstream" status --short
(cd "$upstream" && pnpm install --frozen-lockfile && pnpm run build)
cli="$upstream/packages/cli/bin/pretty-aui.mjs"
styles="$upstream/packages/cli/dist/registry/targets/web-dom/styles"
entries=@pretty-aui/core/dom,@pretty-aui/core/focus,@pretty-aui/core/native-dialog,@pretty-aui/core/scroll,@pretty-aui/core/search-panel,@pretty-aui/wikilink/graph,@pretty-aui/wikilink/outline,@pretty-aui/wikilink/preview
node "$cli" vendor src/frontend/vendor/pretty-aui --entries "$entries" --overwrite
node "$cli" add relationship-graph search-dialog --overwrite
cp "$styles/hover-preview.css" src/frontend/styles/aui/
node "$cli" vendor src/frontend/vendor/pretty-aui --entries "$entries" --check
node "$cli" diff relationship-graph search-dialog --check
cmp "$styles/hover-preview.css" src/frontend/styles/aui/hover-preview.css
```

Keep theme overrides in `styles.css`. The website owns the color scheme, server-rendered dialog and navigation markup, search worker, and the preview card’s keyboard access and localized text. The search recipe renders results, validates links and handles keyboard navigation and input composition.

The native dialog binding shares theme synchronization with previews. Graph rendering, preview loading and floating positioning stay outside the initial theme scripts. The compiler supplies published links, graph data and the preview catalog. The Jekyll adapter exposes the compiler’s default messages to templates so graph and preview labels also work when localization is disabled. Browser recipes in `src/frontend/ui` present those records using the exported pretty-aui modules. The canvas graph provides keyboard-accessible links. With relations enabled, separate lists of backlinks and direct links remain available without the graph. Previews expand up to four levels using only catalog-verified links.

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
