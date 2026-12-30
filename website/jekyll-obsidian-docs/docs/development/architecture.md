---
publish: true
title: Architecture
nav_order: 10
permalink: /docs/Architecture/
tags:
  - guide/development
  - guide/architecture
description: How the pure vault compiler and the filesystem-facing Jekyll adapter divide responsibility.
created: 2026-07-31
updated: 2026-08-06
---

# Architecture

The project keeps one public compiler interface, `VaultCompiler.compile(BuildRequest)`. Behind it, the pure vault compiler delegates raw HTML authorization and projection to the internal `HtmlPublication` deep module, delegates presentation to the internal theme seam, and hands immutable output to the Jekyll adapter. That shape keeps publication rules testable without a live site, gives all themes one immutable content model, and keeps Jekyll lifecycle details out of note parsing.

## Reader isolation

The runtime creates an isolated Jekyll source under the host's `.jekyll-obsidian-cache/runtime/` and copies only package-owned templates into it. Content is resolved independently from the host repository root, including `website/docs/`. The installed package is read-only. The adapter runs only for sites created with the internal runtime context; ordinary Jekyll sites are unaffected. A highest-priority generator checks pages, collections, and static files and rejects any content that bypassed the compiler through the Reader or a symlink.

## Compiler boundary

The compiler receives an immutable snapshot of public-source bytes, attachment metadata, normalized paths, configuration, optional Git dates, and an explicit `BuildRequest.reference_time` (`Time`). It does not read the filesystem, ask Jekyll for state, use the network, inspect environment variables, or read the current clock. The adapter samples the reference time once; input preparation, remote Markdown materialization, and every locale compilation preserve that same input. It controls recommendation expiry and the reference year of daily headings, and never supplies missing post dates. Its sorted result contains pages, generated files, projected files, and diagnostics. Localization stays behind this same `VaultCompiler.compile(BuildRequest)` interface: one locale plan creates default-authoritative overlay snapshots and combines their immutable outputs before Jekyll receives them. ^compiler-contract

`HtmlPublication.resolve` validates explicit mappings, expands directory bundles, creates the source-to-route index, and emits the stable raw HTML manifest in one pass. Localized compilation reuses that resolution and merges raw HTML once as a shared projection instead of creating locale copies. The manifest is a publication allowlist, not a MIME policy; the deployment server remains responsible for safe `Content-Type` headers and content-sniffing behavior for uncommon extensions.

The fixed pipeline is:

1. Validate configuration, theme and feature defaults, and the locale plan and manifests.
2. Resolve the publication policy, build translation overlays, and validate paths, identities, frontmatter, and remote-wrapper scope and bodies.
3. Materialize or replay remote Markdown for the physical wrappers that will be published.
4. Scan Obsidian syntax and parse public Markdown once in each language partition.
5. Build anchor indexes and resolve body and frontmatter references, embeds, and attachments.
6. Detect embed cycles with an explicit stack and render authored documents, including code highlighting.
7. Expand embeds within their budgets and check anchors and CSP requirements on the final DOM.
8. Produce themed HTML and deterministic locale-specific JSON or XML files.
9. Combine the immutable partitions, shared attachments, routes, and reciprocal SEO metadata.

Preparation reuses the compiler's publication policy and locale overlays before any remote request. Each language compiles its bodies once after materialization, so imported headings are available to links, embeds, and `related`. Missing translations share the default import; local translated bodies do not inherit it. A build-scoped immutable frontmatter cache keys results by path and complete bytes. Safe YAML loading and one shared source-position AST require two YAML parses per valid frontmatter.

Preparation and final compilation share deterministic diagnostic ordering and deduplicate identical physical-source diagnostics across language fallbacks. Distinct paths, spans, properties, messages, and severities remain distinct.

Prepared compiler instances represent one immutable input set. Loading remote documents requires preparation first; an unprepared call raises instead of silently dropping the documents. Repeated compilation returns the completed result, including failures; changing remote documents or tab memberships after compilation is rejected. Frontmatter caches are cleared when the owning build completes, after all locale partitions have used them. Only fragments selected by actual embeds enter the transclusion cache; ordinary host pages retain one working DOM copy and reuse their serialized HTML when presentation does not change it. Transclusion selections are released on success and failure. Cache size follows the build's input and selected fragments; there is no persistent cache or eviction policy.

Code highlighting uses AST source positions without modifying code text, including nested blocks. Missing or duplicate code positions produce an `ambiguous_code_source` diagnostic instead of silently skipping or rewriting another block; authored HTML must not reuse the renderer's `data-sourcepos` attribute. Reference-binding tokens use a namespace derived from the complete source, so authored URLs and attributes cannot capture a generated occurrence. Generated wikilink tokens are removed after binding.

Cycle detection uses an explicit DFS stack; expansion retains separate depth, instance, and byte budgets. Production compilation stops at the first fatal expansion limit without constructing partial output or expanding other hosts. Development builds retain limited placeholders and warnings. The full 3,000-note chain regression exercises both cycle detection and the expansion limit. Selected transclusion DOM fragments are copied for each host, while CSP and block-anchor validation inspect the final DOM directly.

## Identity and relations

A note ID is its NFC-normalized vault-relative path, including `.md`. Relations record source, target, `link` or `embed`, fragment, and source span before rendering. HTML, backlinks, the relation rail, and graph edges all derive from those occurrences. The published model also records each node's complete-graph degree. The presenter projects a `LocalGraphPayload` only for a note with at least one different one-hop neighbour: the current note, all such neighbours, and every incident typed edge, stably sorted inside the current locale partition. A self-link alone does not create a page-local payload.

Embedded links remain relationships of their authored source note. They do not become new relationships of every host that transcludes them.

Custom frontmatter retains native scalar types through locale overlays. The compiler derives a separate typed property display projection, filtering reserved and configured hidden names before it reaches page data. Resolved Wiki values reuse public link occurrences and locale routes; ordinary HTTP(S) values stay external URLs. All themes consume this projection without merging raw custom fields into Jekyll controls. Display hiding does not change relation discovery.

## Adapter boundary

The adapter takes one filesystem snapshot from the content root, optionally scans Git history from the workspace root, and calls the compiler. Frontend assets are read from the package manifest. Runtime caches, staged builds, and the final site belong to the host application cache. The adapter performs a global preflight before it appends any output to Jekyll. Generated HTML, JSON, and XML use pages without source files. Source-backed attachments and raw HTML bundle files share `ProjectedFile` plus a controlled static-file subclass. The adapter pins inode, modification time, and size while atomically staging each projection, so a source cannot change between compilation and Jekyll's copy.

The adapter also loads only the selected theme and feature closure from the hashed frontend manifest into `site.data`. Layouts pass routes through Jekyll's URL helpers, so JavaScript never assumes a deployment base path.

## Theme presenter seam

`minimal` and `docs` consume the same published model. They select layouts, navigation, and homepage additions; they never parse Markdown, discover attachments, or recalculate relations. Shared note features keep one Liquid and frontend implementation across the themes while inheriting each theme's visual tokens. Theme IDs are closed in v1 rather than exposed through a speculative third-party registry. The compiler-owned `SiteNavigation` module discovers built-ins and authored custom roots, resolves folder, explicit-page, and topic membership, assigns active ownership, and emits one ordered interface to both themes. Liquid only renders that projection and never rediscovers tab rules.

`graph.v1.json` contains up to 250 nodes and 1,000 edges. Its 512 KiB response budget includes localized URLs, the schema version and the trailing newline. The compiler selects a connected subset where possible and reports `status: "partial"` with `total_nodes` and `total_edges` when it trims the graph. An empty graph or one that cannot fit any nodes uses `stats_only`. Embedded `LocalGraphPayload` data is limited to 32 nodes, 64 edges, and 64 KiB, with deterministic selection by degree and note ID. The browser checks the global response size and validates node and edge counts before rendering. Localized URL lengths can change which nodes fit. The KB atlas moves its live graph into the full-screen dialog, preserving the filter and running a single simulation.

Structured comment settings are validated once into an immutable `CommentsConfig`. The shared presenter projects only the small `page.website.comments` interface needed by eligible post pages; Liquid never interprets raw configuration. Giscus is one external implementation owned by the shared frontend, so the project does not expose a hypothetical multi-provider adapter seam. Development output keeps a server-rendered Discussions link without loading the external client, while production pages receive a narrowly scoped CSP profile. Theme defaults are resolved at this boundary: a present i18n mapping defaults on for Docs, and a present comments mapping defaults on for Minimal; explicit YAML booleans override either default for every built-in theme.

## Determinism

Generated data is UTF-8, schema-versioned, and stably sorted. No build timestamp is added. A post's explicit `date` or `created` value wins over its Git first-commit time, and the compiler never falls back to the current time. `updated` is author-optional and is never synthesized from Git history. Atom entries prefer explicit `updated`, then fall back to the publication time for posts; non-post notes without `updated` are omitted, and the feed is skipped only when no timed entries remain.

See [[docs/Syntax|Syntax]] for the authoring contract and [[docs/Deployment|Deployment]] for the hosted pipeline.
