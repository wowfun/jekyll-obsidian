---
publish: true
title: Releasing
nav_order: 73
tags:
  - guide/development
description: Configure RubyGems publishing and release the gem with its matching GitHub Action.
---

# Releasing

The RubyGems package is `jekyll-obsidian-site`. Its executable is `jekyll-obsidian`. Each GitHub Action tag installs that exact gem version, so the gem must be available before downstream repositories can use the tag.

## First publication

Sign in to RubyGems.org and create a [pending trusted publisher](https://rubygems.org/profile/oidc/pending_trusted_publishers) with these values:

| Field | Value |
| --- | --- |
| Gem name | `jekyll-obsidian-site` |
| Repository owner | `wowfun` |
| Repository name | `jekyll-obsidian` |
| Workflow filename | `release.yml` |
| Environment | `rubygems` |

Leave the optional Workflow Repository fields empty. The release workflow runs in this repository. On GitHub, create the `rubygems` environment under **Settings → Environments** and set any desired reviewer restrictions.

RubyGems converts the pending publisher after the first successful publication. No long-lived API key is needed. See the [RubyGems Trusted Publishing guide](https://guides.rubygems.org/trusted-publishing/) for account setup.

## Reader changes in 0.4.0

All three themes share a simpler search dialog. It opens directly in the search field, with a highlighted magnifier to show focus. Press Escape or tap outside the dialog to dismiss it. The site navigation stays in the header and Browse panel.

Links in Backlinks, Direct links and Embedded by now support note previews. The context panel uses tighter spacing and highlights focused disclosures. The local graph no longer repeats a Linked notes list. When JavaScript is unavailable or the graph fails to load, readers can still use the separate link lists if `website.features.relations` is enabled.

## Prepare a version

Keep the version in `website/lib/jekyll_obsidian/version.rb` and `website/package.json` aligned. The pnpm lockfile contains dependency resolutions, not the project release version; update it when dependencies change and verify it with `pnpm install --frozen-lockfile`. Update the pinned Action reference in `examples/pages.yml` and the installation examples in the documentation. The initializer uses the Ruby version constant to render its workflow.

Run the full suite before tagging:

```sh
(cd website && pnpm exec playwright install --with-deps chromium)
RUN_BROWSER_TESTS=1 website/bin/test
```

Commit the release changes and push an immutable tag matching the version, such as `v0.4.0`. The release workflow must also be present on the default branch so GitHub can display its manual trigger.

## Publish and verify

In GitHub Actions, open **Publish Ruby gem**, choose **Run workflow**, and enter the existing tag. The workflow checks that the tag and gem version agree, builds and tests the package, then publishes the tested artifact with Trusted Publishing. The final job matrix uses that tag's Action and the public gem to build two independent hosts: one without a Gemfile and one with a committed bundle. The bundled host must keep both dependency files unchanged.

Wait for publication to finish before announcing the Action tag. In a fresh directory with Ruby 4.0.x and Git installed, verify the public package:

```sh
gem install jekyll-obsidian-site --version 0.4.0
jekyll-obsidian _0.4.0_ init
jekyll-obsidian _0.4.0_ build --url https://example.test
```

Check a downstream Pages run using `wowfun/jekyll-obsidian@v0.4.0`. The downstream build must succeed without a checked-in `website/` implementation or frontend dependencies.

If publication fails, fix the cause before retrying. If only the installation check fails after publication, rerun that failed job without repeating the successful publish job. Never replace an already published gem version or move a released Action tag; prepare a new version instead.
