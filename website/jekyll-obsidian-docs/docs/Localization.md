---
publish: true
title: Localization
nav_order: 45
tags:
  - guide/localization
  - i18n
description: Publish locale overlays with localized navigation, search, and SEO metadata.
created: 2026-08-04
updated: 2026-08-22
---

# Localization

Static localization is available in Minimal and Docs. One build publishes every configured locale, so a localized site does not need a second Jekyll invocation, a translation service, or browser language detection.

## Enable localization

Localization is disabled for every theme when `website.i18n` is absent. When the mapping exists and omits `enabled`, the active theme supplies this default:

| Theme | Default with `website.i18n` present |
| --- | --- |
| `minimal` | Disabled |
| `docs` | Enabled |

The top-level `lang` is the default locale and must appear in `locales`. List order controls the language switcher order.

Set `enabled: true` explicitly when switching between themes. With an implicit default, changing from Docs to Minimal disables localization and removes translated URLs from the next build, even though the source notes are unchanged.

```yaml
lang: en

website:
  theme: docs
  i18n:
    locales:
      - en
      - zh-CN
```

Add `enabled: true` under `i18n` for Minimal. Add `enabled: false` to keep a configured Docs locale plan dormant. Locale tags use a BCP 47 style form such as `en`, `zh-CN`, or `ar-EG`; comparisons are case-insensitive, duplicates are rejected, and `assets` is reserved.

## Lay out locale content

The default language stays in the normal content tree. Each other locale mirrors that tree below `_translations/<locale>/`:

```text
content/
├── _locale.yml
├── Start.md
├── guide/
│   └── Advanced.md
└── _translations/
    └── zh-CN/
        ├── _locale.yml
        ├── Start.md
        └── guide/
            └── Advanced.md
```

Relative paths pair translations. In this example, `_translations/zh-CN/guide/Advanced.md` translates `guide/Advanced.md`. A translated note without a default note at the same path is an orphan and fails the build. Locale roots do not require `index.md`. When the default root uses the `README.md` fallback, its translation uses the same `_translations/<locale>/README.md` path. A locale with no public root index redirects to its localized form of the default tree's first ordered page.

The default tree owns site structure. It decides which notes exist, how they are classified, their structural `nav_order`, custom-tab IDs and selectors, and which public routes they use. Translations supply localized content without creating a separate information architecture. A custom tab keeps the default language's member set even when translated tags or categories differ; cards use the current locale's content and may use its rendered titles as an ordering tie-breaker.

## Define a locale manifest

Every configured locale needs `_locale.yml` at its locale root. The default locale manifest belongs at the content root; another locale uses `_translations/<locale>/_locale.yml`.

```yaml
name: 简体中文
hreflang: zh-Hans
dir: ltr
messages:
  search: 搜索
```

`name` is required and appears in the language switcher. `hreflang` defaults to the configured locale tag. `dir` defaults to `ltr` and accepts only `ltr` or `rtl`.

`messages` overrides fixed interface text used by the themes. Values must be strings, and every key must belong to the built-in catalog. Unknown keys and non-string values fail the build. Omitted messages use the built-in English text, so a locale can begin with a small, reviewed set of overrides.

## Write a translation

Every translated note inherits publication from its public default-language counterpart, so the translated frontmatter can omit `publish`:

```yaml
---
title: 快速开始
description: 安装并构建第一个站点。
tags:
  - 指南
---
```

A translation can replace the body and the translatable properties `title`, `subtitle`, `description`, `tags`, `author`, `categories`, `image`, `cssclasses`, and `related`. Custom properties are also inherited when omitted and replaced by property name when present. When the default folder index declares a custom tab, its translation may replace only `tab.label`; omitting that label uses the translated page title. Set the YAML boolean `publish: false` on a translation to disable only that translation and serve the default-language fallback at its localized URL. Property wiki links resolve inside the active locale, including a locale-prefixed fallback URL when the target has no physical translation.

A translated Portfolio wrapper may select its own `github_markdown` file or provide a local body. The remote property does not carry into a physical translation that supplies its own content. When the translated wrapper is absent, the ordinary fallback page uses the default-language project and its imported body. See [[Portfolio#Import a GitHub Markdown file|Portfolio]] for the source contract.

Structural properties belong to the default note. This includes `permalink`, `content_type`, `date`, `published`, `date_basis`, `created`, `updated`, `pinned`, `nav_order`, `nav_exclude`, `aliases`, `comments`, `tabs`, `source_url`, `source`, `source_title`, `lang`, and `corpus_only`. Omit these properties from the translation; if present, they must exactly match the default value. Always omit `tab.id`, `tab.order`, `tab.topics`, and `tab.layout` from a translation because any attempt to set them is rejected. Post dates use `date`, then `published`, then `created`. When all three are absent, the post inherits the default note's Git-derived publication date. `updated` is never derived from Git; omit it unless the default note declares an explicit update date. Committing only a translation therefore changes neither post chronology nor the Blog order.

## Understand localized URLs and resources

The default locale keeps its existing URLs. Other locales use the configured locale tag as the first path segment:

```text
guide/Start.md
→ /guide/Start/

_translations/zh-CN/guide/Start.md
→ /zh-CN/guide/Start/
```

The site's `baseurl` still prefixes both forms. Locale tags are preserved as configured in public paths.

Each locale receives its own instances of the active theme's navigation, previous and next links, tags, note-local graph and relations, search index, feed, and system pages. Its complete graph is a locale-specific resource opened from note pages rather than a generated `/graph/` page. Default-locale resources stay below `/assets/website/`; another locale uses `/assets/website/i18n/<locale>/`. This keeps navigation, previews, search, and graph data from different languages separate.

## Link notes and share attachments

Wikilinks, embeds, backlinks, and source actions resolve in the current locale first. When a translated target is unavailable, the compiler uses the default note. The Edit action points to the source file that supplied the displayed content.

Binary attachments remain shared in the default content tree. Do not put locale-specific images, PDFs, Canvas files, or other binary assets under `_translations/`. A translated note can continue to reference a shared attachment from the default tree.

## Share one body across languages

Use `website.i18n.shared_directories: [clippings]` for content maintained in one language or containing mixed languages. The default is an empty array. Entries are normalized, vault-relative directories; each covers its descendants, including its folder index. `clippings` does not match `clippings-extra`. Absolute paths, traversal segments, trailing separators, and hidden or compiler-owned directories are rejected.

Directory matching is case-sensitive on every platform, including Windows. Match the source directory's exact spelling: use `Clippings` for `Clippings/item.md`. A path outside the configured shared directories follows the ordinary translation and fallback rules.

Keep these notes only in the default content tree. A translation copy under `_translations/<locale>/` is an error, even with `publish: false`. Each locale still gets its own page, navigation, search, archive, and localized internal links. Titles and authored bodies stay the same, source actions point to the single original, and neither the page nor the language menu reports a missing translation.

Shared notes may declare `lang: zh-CN` (a BCP 47-style tag) for the original body. Without it, the body uses `und` and automatic text direction. A configured locale's direction takes precedence; recognized language/script directions are used otherwise, with `auto` for unknown languages. The surrounding interface keeps its selected locale. The `lang` property is metadata and does not appear in the custom-properties block.

Direction recognition is best-effort, not a complete language registry. Four-letter script subtags such as `Latn` can select a direction; variants such as `1901` in `de-1901`, extensions, and private-use subtags do not override it. Outside shared directories (or with multilingual output disabled), `lang` remains validated metadata; the site's locale determines the body language and direction.

All shared copies use the default page as canonical. Non-default copies carry `noindex` and are omitted from the sitemap. Shared pages do not emit translation alternates. This setting does not change ordinary missing-translation behavior.

## Handle missing translations

When a note has no translation, the build still succeeds and the compiler creates its locale-prefixed URL. A missing translation is not a warning or an error. The page briefly shows a localized missing-translation notice and displays the default-language content. The authored content retains the default language and text direction, including when the surrounding locale is right-to-left.

A fallback page has a canonical link to the default page and a `noindex` directive. It is omitted from the sitemap and from reciprocal `hreflang` groups. The language switcher can still link to it, which keeps the localized navigation complete while making the SEO boundary explicit. An inline notice remains above the content to explain that the translation is missing.

Both single-language and multilingual sitemaps exclude all pages with a `noindex` robots token, including Favorites. Matching ignores case and recognizes comma- or whitespace-separated directives such as `noindex, nofollow`.

## Switch languages and publish SEO metadata

The language switcher is server-rendered with ordinary links and follows the configured locale order. It works without JavaScript. JavaScript only adds dismissal and focus behavior; the site never detects a browser language or redirects automatically.

Real translations use self-canonical URLs. Every complete translation group emits reciprocal `hreflang` links plus `x-default` for the default-language page. The page shell receives the current locale's `<html lang dir>` values, while fallback authored content keeps its own language boundary.

Dates use a deterministic ISO representation in every locale. This avoids English month names appearing in otherwise localized navigation and system pages.

## Troubleshoot localization builds

| Build failure | What to check |
| --- | --- |
| Default locale is missing | Add top-level `lang` to `website.i18n.locales`. |
| Locale manifest is missing or invalid | Add `_locale.yml` at every locale root, provide `name`, and check `hreflang`, `dir`, and message values. |
| Translation is orphaned | Create the default note at the same relative path, or remove the translation. |
| Translation overrides structure | Remove structural properties from the translation, or make them exactly match the default note. |
| Localized asset is unsupported | Move the binary asset to the default content tree and reference the shared file. |
| Locale route collides | Rename the conflicting note or permalink. Locale feeds, assets, and system pages reserve their destination paths. |

Keep locale tags and relative note paths stable after publication. Changing either one changes localized public URLs, while moving or renaming a note can also change its comment-thread identity.


## Tag labels and aliases

Locale manifests may provide `tag_labels` and flattened `tag_aliases` keyed by complete
stable tags. Labels can differ across languages; IDs remain shared.

Locale `tag_aliases` may map a bare tag into a namespace, for example `agents: topics/agents`. Existing namespaced tags can only be replaced within the same namespace; alias chains and cycles are rejected.

See [[Archives#Archive visibility|Archives and favorites]] for hidden tags and archive filters.
