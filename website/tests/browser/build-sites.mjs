import { copyFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const workspaceRoot = path.dirname(projectRoot);
const environment = {
  ...process.env,
  BUNDLE_GEMFILE: path.join(projectRoot, "Gemfile"),
  GITHUB_REPOSITORY: "example/jekyll-obsidian",
  JEKYLL_ENV: "production",
  JEKYLL_OBSIDIAN_GITHUB_MARKDOWN_MANIFEST_IN: ".jekyll-obsidian-cache/github-markdown-browser.json",
  JEKYLL_OBSIDIAN_REFERENCE_TIME: "2026-10-15T12:00:00Z",
};

function build(host, theme, name, config, { url = "http://127.0.0.1:4173", baseurl = `/__site__/${name}` } = {}) {
  const code = `require "jekyll_obsidian/runtime"; runtime = JekyllObsidian::Runtime.new(root: ARGV[0], config_path: ARGV[1], assets_root: ARGV[2], destination_name: ARGV[3]); runtime.build(theme: ARGV[4], url: ARGV[6], baseurl: ARGV[5], quiet: true)`;
  const result = spawnSync("ruby", ["-S", "bundle", "exec", "ruby", "-e", code, host, config,
    path.join(projectRoot, ".jekyll-obsidian-cache/assets"), `site-browser-${name}`, theme, baseurl, url], {
    cwd: projectRoot, env: environment, stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`browser fixture build exited with ${result.status ?? result.signal}`);
}

async function buildFixtureSites(host, suffix, config, themes = ["minimal", "docs"]) {
  for (const theme of themes) {
    const name = `${theme}-${suffix}`;
    build(host, theme, name, config);
    const destination = path.join(workspaceRoot, `.jekyll-obsidian-cache/site-browser-${name}`);
    await rm(destination, { force: true, recursive: true });
    await cp(path.join(host, `.jekyll-obsidian-cache/site-browser-${name}`), destination, { recursive: true });
  }
}

await mkdir(path.join(workspaceRoot, ".jekyll-obsidian-cache"), { recursive: true });
await writeFile(path.join(workspaceRoot, ".jekyll-obsidian-cache/github-markdown-browser.json"),
  JSON.stringify({ version: 1, documents: [] }));
for (const theme of ["minimal", "docs"]) {
  build(workspaceRoot, theme, theme, path.join(projectRoot, "scripts/example-config.yml"));
}
build(workspaceRoot, "minimal", "showcase", path.join(workspaceRoot, ".github/jekyll-obsidian.yml"), {
  url: "https://sinputer.top", baseurl: "/jekyll-obsidian"
});

const fixtureHost = await mkdtemp(path.join(tmpdir(), "jekyll-obsidian-browser-"));
try {
  await mkdir(path.join(fixtureHost, "website"));
  await cp(path.join(projectRoot, "jekyll-obsidian-docs"), path.join(fixtureHost, "website/jekyll-obsidian-docs"), { recursive: true });
  await mkdir(path.join(fixtureHost, ".github"));
  await copyFile(path.join(projectRoot, "tests/browser/fixtures/i18n-host.yml"), path.join(fixtureHost, ".github/jekyll-obsidian.yml"));
  await mkdir(path.join(fixtureHost, ".jekyll-obsidian-cache"));
  await writeFile(path.join(fixtureHost, ".jekyll-obsidian-cache/github-markdown-browser.json"),
    JSON.stringify({ version: 1, documents: [] }));
  await buildFixtureSites(fixtureHost, "i18n", path.join(fixtureHost, ".github/jekyll-obsidian.yml"));
} finally {
  await rm(fixtureHost, { force: true, recursive: true });
}

// Imported README coverage lives outside the published documentation content.
const importedHost = await mkdtemp(path.join(tmpdir(), "jekyll-obsidian-imported-"));
try {
  await cp(path.join(projectRoot, "tests/browser/fixtures/imported-project"), importedHost, { recursive: true });
  await mkdir(path.join(importedHost, ".jekyll-obsidian-cache"));
  await copyFile(path.join(importedHost, "github-markdown-default.json"),
    path.join(importedHost, ".jekyll-obsidian-cache/github-markdown-browser.json"));
  await buildFixtureSites(importedHost, "imported", path.join(importedHost, "host.yml"));
  await copyFile(path.join(projectRoot, "jekyll-obsidian-docs/_locale.yml"),
    path.join(importedHost, "vault/_locale.yml"));
  await copyFile(path.join(projectRoot, "jekyll-obsidian-docs/_translations/zh-CN/_locale.yml"),
    path.join(importedHost, "vault/_translations/zh-CN/_locale.yml"));
  await copyFile(path.join(importedHost, "github-markdown-i18n.json"),
    path.join(importedHost, ".jekyll-obsidian-cache/github-markdown-browser.json"));
  await buildFixtureSites(importedHost, "imported-i18n", path.join(importedHost, "i18n-host.yml"), ["docs"]);
} finally {
  await rm(importedHost, { force: true, recursive: true });
}

const scrollHost = await mkdtemp(path.join(tmpdir(), "jekyll-obsidian-back-to-top-"));
try {
  await mkdir(path.join(scrollHost, ".jekyll-obsidian-cache"));
  await writeFile(path.join(scrollHost, ".jekyll-obsidian-cache/github-markdown-browser.json"),
    JSON.stringify({ version: 1, documents: [] }));
  await writeFile(path.join(scrollHost, "host.yml"),
    "title: Back to top fixture\nwebsite:\n  source: vault\n  repository: example/scroll\n  i18n:\n    enabled: true\n    locales: [en, zh-CN, ar, fa]\n");
  const longBody = Array.from({ length: 60 }, (_, i) => `## Section ${i + 1}\n\nA paragraph to exercise scrolling through a complete page of published content.\n`).join("\n");
  for (const [prefix, locale, title] of [["", "en", "Long page"], ["_translations/zh-CN/", "zh-CN", "长页面"]]) {
    const root = path.join(scrollHost, `vault/${prefix}`);
    await mkdir(path.join(root, "docs"), { recursive: true });
    await mkdir(path.join(root, "posts"), { recursive: true });
    await copyFile(path.join(projectRoot, "jekyll-obsidian-docs",
      locale === "en" ? "_locale.yml" : "_translations/zh-CN/_locale.yml"), path.join(root, "_locale.yml"));
    await writeFile(path.join(root, "index.md"), `---\npublish: true\n---\n# ${title}\n\n${longBody}`);
    await writeFile(path.join(root, "docs/long.md"), `---\npublish: true\ncontent_type: doc\n---\n# ${title}\n\n${longBody}`);
    await writeFile(path.join(root, "docs/short.md"), "---\npublish: true\ncontent_type: doc\n---\n# Short page\n\nShort content.\n");
    await writeFile(path.join(root, "posts/story.md"), `---\npublish: true\ncontent_type: post\ndate: 2026-10-20\n---\n# ${title}\n\n${longBody}`);
  }
  for (const [locale, manifest] of [
    ["ar", "name: العربية\ndir: rtl\nmessages:\n  reading_time: 'حوالي {minutes} دقائق للقراءة'\n"],
    ["fa", "name: فارسی\ndir: rtl\n"]
  ]) {
    const root = path.join(scrollHost, `vault/_translations/${locale}`);
    await mkdir(root, { recursive: true });
    await writeFile(path.join(root, "_locale.yml"), manifest);
  }
  const arabicDocs = path.join(scrollHost, "vault/_translations/ar/docs");
  await mkdir(arabicDocs, { recursive: true });
  await writeFile(path.join(arabicDocs, "long.md"), `---\npublish: true\ncontent_type: doc\n---\n# صفحة طويلة\n\n${"كلمة ".repeat(900)}`);
  await buildFixtureSites(scrollHost, "back-to-top", path.join(scrollHost, "host.yml"));
} finally {
  await rm(scrollHost, { force: true, recursive: true });
}

const propertiesHost = await mkdtemp(path.join(tmpdir(), "jekyll-obsidian-properties-"));
try {
  await cp(path.join(projectRoot, "tests/browser/fixtures/note-properties"), propertiesHost, { recursive: true });
  await mkdir(path.join(propertiesHost, ".jekyll-obsidian-cache"));
  await writeFile(path.join(propertiesHost, ".jekyll-obsidian-cache/github-markdown-browser.json"),
    JSON.stringify({ version: 1, documents: [] }));
  await buildFixtureSites(propertiesHost, "properties", path.join(propertiesHost, "host.yml"));
} finally {
  await rm(propertiesHost, { force: true, recursive: true });
}

const mediaHost = await mkdtemp(path.join(tmpdir(), "jekyll-obsidian-media-"));
try {
  await mkdir(path.join(mediaHost, "vault/_translations/zh-CN"), { recursive: true });
  await mkdir(path.join(mediaHost, ".jekyll-obsidian-cache"));
  await writeFile(path.join(mediaHost, ".jekyll-obsidian-cache/github-markdown-browser.json"), JSON.stringify({ version: 1, documents: [] }));
  await writeFile(path.join(mediaHost, "host.yml"), "title: Media fixture with a long site name\nwebsite:\n  source: vault\n  repository: example/media\n  contacts: []\n  features:\n    search: true\n  i18n:\n    enabled: true\n    locales: [en, zh-CN]\n");
  await writeFile(path.join(mediaHost, "vault/_locale.yml"), "name: English\n");
  await copyFile(path.join(projectRoot, "jekyll-obsidian-docs/_translations/zh-CN/_locale.yml"), path.join(mediaHost, "vault/_translations/zh-CN/_locale.yml"));
  const body = "![Figure](https://media.example/figure.svg)\n\n![Interview](https://media.example/interview.wav)\n\n![Demo](https://media.example/demo.mp4)\n\n![Paper](https://papers.example/paper.pdf#page=3&height=560)\n\n![Video](https://youtu.be/NnTvZWp5Q7o)\n";
  for (const [prefix, title] of [["", "Media"], ["_translations/zh-CN/", "媒体"]]) {
    await writeFile(path.join(mediaHost, `vault/${prefix}index.md`), `---\npublish: true\n---\n# ${title}\n` + body);
  }
  await buildFixtureSites(mediaHost, "media", path.join(mediaHost, "host.yml"));
} finally {
  await rm(mediaHost, { force: true, recursive: true });
}

const archiveHost = await mkdtemp(path.join(tmpdir(), "jekyll-obsidian-archive-"));
try {
  await mkdir(path.join(archiveHost, "vault/items"), { recursive: true });
  await mkdir(path.join(archiveHost, "vault/_translations/zh-CN"), { recursive: true });
  await mkdir(path.join(archiveHost, ".jekyll-obsidian-cache"));
  await writeFile(path.join(archiveHost, ".jekyll-obsidian-cache/github-markdown-browser.json"),
    JSON.stringify({ version: 1, documents: [] }));
  const archiveConfig = { title: "Archive fixture", website: {
    source: "vault", theme: "minimal", repository: "example/archive", contacts: [],
    home: { layout: "archive" },
    blog: { page_size: 2, utc_offset: "+08:00", timeline_granularity: "day", ledger_group_by: "day" },
    features: { favorites: true }, i18n: { enabled: true, locales: ["en", "zh-CN"] }
  } };
  await writeFile(path.join(archiveHost, "host.yml"), JSON.stringify(archiveConfig));
  await writeFile(path.join(archiveHost, "vault/_locale.yml"), "name: English\n");
  await copyFile(path.join(projectRoot, "jekyll-obsidian-docs/_translations/zh-CN/_locale.yml"), path.join(archiveHost, "vault/_translations/zh-CN/_locale.yml"));
  await writeFile(path.join(archiveHost, "vault/index.md"), "---\npublish: true\n---\n# Archive\n");
  for (const [id, introduction] of [["plain", ""], ["plain-intro", "An authored introduction."]]) {
    await mkdir(path.join(archiveHost, `vault/${id}`), { recursive: true });
    await writeFile(path.join(archiveHost, `vault/${id}/index.md`),
      `---\npublish: true\ncontent_type: page\ntitle: Collection${introduction ? " with introduction" : ""}\ntab:\n  id: ${id}\n---\n# **Collect**ion${introduction ? " with introduction" : ""}\n\n${introduction}\n`);
    await writeFile(path.join(archiveHost, `vault/${id}/member.md`),
      "---\npublish: true\ncontent_type: page\n---\n# A deliberately long collection title that must wrap before the copy actions\n");
  }
  for (const [id, title, label, source] of [["news", "News", "新闻", "hn"], ["tools", "Tools", "工具", "dsh"]]) {
    await mkdir(path.join(archiveHost, `vault/${id}`), { recursive: true });
    await mkdir(path.join(archiveHost, `vault/_translations/zh-CN/${id}`), { recursive: true });
    await writeFile(path.join(archiveHost, `vault/${id}/index.md`),
      `---\npublish: true\ncontent_type: page\ntab:\n  id: ${id}\n  layout: archive\n  topics: [source/${source}]\n---\n# ${title}\n`);
    await writeFile(path.join(archiveHost, `vault/_translations/zh-CN/${id}/index.md`),
      `---\npublish: true\ntab:\n  label: ${label}\n---\n# ${label}\n`);
  }
  for (const [id, title, date, source, topic] of [
    ["a", "Newest", "2026-10-10", "hn", "agents"],
    ["b", "Middle", "2026-10-09", "dsh", "tools"],
    ["c", "Oldest", "2025-12-31", "hn", "agents"]
  ]) {
    const sourceTitle = id === "a" ? `source_title: " Source [A] <em>original</em> "\n` : "";
    await writeFile(path.join(archiveHost, `vault/items/${id}.md`),
      `---\npublish: true\ncontent_type: post\ntitle: ${title}\ndescription: Description of ${title}\nsource_url: https://example.com/${id}\n${sourceTitle}date: ${date}\ntags: [source/${source}, topics/${topic}]\n---\nFirst paragraph of ${title}.\n\nSecond paragraph with a [link](https://example.com/${id}).\n`);
  }
  build(archiveHost, "minimal", "minimal-archive", path.join(archiveHost, "host.yml"));
  const destination = path.join(workspaceRoot, ".jekyll-obsidian-cache/site-browser-minimal-archive");
  await rm(destination, { force: true, recursive: true });
  await cp(path.join(archiveHost, ".jekyll-obsidian-cache/site-browser-minimal-archive"), destination, { recursive: true });
  await writeFile(path.join(archiveHost, "sidebar.yml"), JSON.stringify({ ...archiveConfig,
    website: { ...archiveConfig.website, navigation: { layout: "sidebar" } }
  }));
  await buildFixtureSites(archiveHost, "sidebar-archive", path.join(archiveHost, "sidebar.yml"), ["minimal"]);
  // A separate collection crosses the page-size boundary without changing the
  // compact fixture used for pagination and reading assertions.
  await mkdir(path.join(archiveHost, "vault/_translations/zh-CN/items"), { recursive: true });
  for (let i = 0; i < 57; i++) {
    const id = `bulk-${String(i).padStart(2, "0")}`;
    const metadata = `---\npublish: true\ncontent_type: post\ntitle: Export ${id}\ndescription: Short description\ndate: 2026-10-09T${String(i % 16).padStart(2, "0")}:00:00Z\nsource_url: https://example.com/${id}\ntags: [source/hn, topics/agents, topics/topic-${i % 20}]\n---\n`;
    const body = `## Article\n\nComplete body of ${id}.\n\n- A list item\n\n> Source quote\n\n\`\`\`md\n# Code heading\n---\n\`\`\`\n\n## HN discussion\n\nDiscussion of ${id}.\n\n[Comments](https://news.ycombinator.com/item?id=123)\n\n![Image](https://example.com/image.png)\n`;
    await writeFile(path.join(archiveHost, `vault/items/${id}.md`), metadata + body);
    await writeFile(path.join(archiveHost, `vault/_translations/zh-CN/items/${id}.md`), metadata + `中文完整正文 ${id}。\n\n` + body);
  }
  build(archiveHost, "minimal", "minimal-export", path.join(archiveHost, "host.yml"));
  const exportDestination = path.join(workspaceRoot, ".jekyll-obsidian-cache/site-browser-minimal-export");
  await rm(exportDestination, { force: true, recursive: true });
  await cp(path.join(archiveHost, ".jekyll-obsidian-cache/site-browser-minimal-export"), exportDestination, { recursive: true });
} finally {
  await rm(archiveHost, { force: true, recursive: true });
}

// Independent of the pagination/export vault and its bulk item count.
const governanceHost = await mkdtemp(path.join(tmpdir(), "jekyll-obsidian-governance-"));
try {
  const fixture = JSON.parse(await readFile(new URL("./fixtures/archive-governance.json", import.meta.url), "utf8"));
  await mkdir(path.join(governanceHost, "vault/items"), { recursive: true });
  await mkdir(path.join(governanceHost, "vault/_translations/zh-CN"), { recursive: true });
  await mkdir(path.join(governanceHost, ".jekyll-obsidian-cache"));
  await writeFile(path.join(governanceHost, ".jekyll-obsidian-cache/github-markdown-browser.json"), JSON.stringify({ version: 1, documents: [] }));
  const configFile = path.join(governanceHost, "host.yml");
  await writeFile(configFile, JSON.stringify({ title: "Governance fixture", website: {
    source: "vault", repository: "example/governance", contacts: [],
    home: { layout: "archive", hide_tab_sources: true },
    blog: { page_size: fixture.pageSize, utc_offset: "+08:00", timeline_granularity: "day", ledger_group_by: "day" },
    features: { favorites: true }, i18n: { enabled: true, locales: ["en", "zh-CN"] }
  } }));
  await writeFile(path.join(governanceHost, "vault/_locale.yml"), "name: English\n");
  await copyFile(path.join(projectRoot, "jekyll-obsidian-docs/_translations/zh-CN/_locale.yml"), path.join(governanceHost, "vault/_translations/zh-CN/_locale.yml"));
  await writeFile(path.join(governanceHost, "vault/index.md"), "---\npublish: true\n---\n# Archive\n");
  for (const prefix of ["", "_translations/zh-CN/"]) {
    const localeFile = path.join(governanceHost, `vault/${prefix}_locale.yml`);
    // Different spellings deliberately exercise cross-locale alias canonicalization.
    await writeFile(localeFile, (await readFile(localeFile, "utf8")) +
      `\ntag_aliases: {topics/old-agents: topics/agents}\nhidden_tags: [topics/${prefix ? "agents" : "old-agents"}, source/regular]\n`);
  }
  for (const [id, source] of [["news", "hn"], ["tools", "dsh"], ["arxiv", "arxiv"]]) {
    await mkdir(path.join(governanceHost, `vault/${id}`));
    await writeFile(path.join(governanceHost, `vault/${id}/index.md`), `---\npublish: true\ntab:\n  id: ${id}\n  layout: archive\n  topics: [source/${source}]\n---\n# ${id}\n`);
  }
  for (const { id, source, topic, date } of fixture.posts) {
    await writeFile(path.join(governanceHost, `vault/items/${id}.md`), `---\npublish: true\ncontent_type: post\ntitle: ${id}\ndate: ${date}\ntags: [source/${source}, topics/${topic}]\n---\nArticle body ${id}.\n`);
  }
  build(governanceHost, "minimal", "minimal-governance", configFile);
  const governanceDestination = path.join(workspaceRoot, ".jekyll-obsidian-cache/site-browser-minimal-governance");
  await rm(governanceDestination, { force: true, recursive: true });
  await cp(path.join(governanceHost, ".jekyll-obsidian-cache/site-browser-minimal-governance"), governanceDestination, { recursive: true });
} finally {
  await rm(governanceHost, { force: true, recursive: true });
}

// Compile navigation through the same frontmatter and theme contracts as a host.
const navigationHost = await mkdtemp(path.join(tmpdir(), "jekyll-obsidian-navigation-"));
try {
  await mkdir(path.join(navigationHost, "vault/docs"), { recursive: true });
  await mkdir(path.join(navigationHost, ".jekyll-obsidian-cache"));
  await writeFile(path.join(navigationHost, ".jekyll-obsidian-cache/github-markdown-browser.json"), JSON.stringify({ version: 1, documents: [] }));
  const config = path.join(navigationHost, "host.yml");
  await writeFile(config, JSON.stringify({ title: "Navigation fixture", website: {
    source: "vault", repository: "example/navigation", contacts: [], i18n: { enabled: false }
  } }));
  await writeFile(path.join(navigationHost, "vault/index.md"), "---\npublish: true\n---\n# Home\n");
  for (const [index, id] of ["about", "projects", "team", "contact", "examples", "community", ...Array.from({ length: 14 }, (_, i) => `resource-${i + 1}`)].entries()) {
    const title = id === "community" ? "Community discussions and practical examples for readers and contributors" : id[0].toUpperCase() + id.slice(1);
    await mkdir(path.join(navigationHost, `vault/${id}`));
    await writeFile(path.join(navigationHost, `vault/${id}/index.md`), `---\npublish: true\ncontent_type: page\ntab:\n  id: ${id}\n  label: ${title}\n  order: ${30 + index}\n---\n# ${title}\n`);
  }
  for (const id of ["one", "two", "three"]) {
    await writeFile(path.join(navigationHost, `vault/docs/${id}.md`), `---\npublish: true\ncontent_type: doc\n---\n# ${id}\n\n[[docs/one]] [[docs/two]] [[docs/three]]\n\n` + "Paragraph for history and anchor scrolling.\n\n".repeat(45) + "## Details\nTarget section.\n");
  }
  await buildFixtureSites(navigationHost, "navigation", config);
  const sidebarConfig = JSON.parse(await readFile(config, "utf8"));
  sidebarConfig.website.navigation = { layout: "sidebar" };
  sidebarConfig.website.i18n = { enabled: true, locales: ["en", "ar"] };
  await mkdir(path.join(navigationHost, "vault/_translations/ar"), { recursive: true });
  await writeFile(path.join(navigationHost, "vault/_locale.yml"), "name: English\n");
  await writeFile(path.join(navigationHost, "vault/_translations/ar/_locale.yml"), "name: العربية\ndir: rtl\n");
  await writeFile(path.join(navigationHost, "vault/_translations/ar/index.md"), "---\npublish: true\n---\n# الرئيسية\n");
  await writeFile(config, JSON.stringify(sidebarConfig));
  await buildFixtureSites(navigationHost, "sidebar", config);
} finally {
  await rm(navigationHost, { force: true, recursive: true });
}

const kbHost = await mkdtemp(path.join(tmpdir(), "jekyll-obsidian-kb-"));
try {
  await mkdir(path.join(kbHost, "docs"), { recursive: true });
  await mkdir(path.join(kbHost, ".agents/config/cognexus"), { recursive: true });
  await mkdir(path.join(kbHost, ".jekyll-obsidian-cache"), { recursive: true });
  await writeFile(
    path.join(kbHost, ".jekyll-obsidian-cache/github-markdown-browser.json"),
    JSON.stringify({ version: 1, documents: [] })
  );
  await writeFile(
    path.join(kbHost, ".agents/config/cognexus/config.toml"),
    'schema_version = 1\nvisibility = "public"\nindex_roots = ["docs"]\ncorpus_only_globs = ["docs/Synthetic Clippings.md"]\n'
  );
  const kbConfig = path.join(kbHost, "host.yml");
  await writeFile(
    kbConfig,
    JSON.stringify({
      title: "CogNexus Atlas",
      description: "Concept and terminology knowledge base",
      website: {
        source: "docs",
        theme: "kb",
        repository: "wowfun/jekyll-obsidian",
        content: { publish_by_default: ["."] }
      }
    })
  );
  await writeFile(
    path.join(kbHost, "docs/Core Concept.md"),
    '---\ndescription: Foundational cognitive primitive in the lexicon.\n---\nCore concept prose.\n'
  );
  await writeFile(
    path.join(kbHost, "docs/Auto Link.md"),
    '---\naliases:\n  - Virtual Link\ndescription: Deterministic first-mention concept linker.\ncategories:\n  - "[[Core Concept]]"\n---\nConnects prose references to [[Core Concept]].\n'
  );
  await writeFile(
    path.join(kbHost, "docs/Synthetic Clippings.md"),
    '---\ndescription: Corpus stream of reading excerpts.\n---\nExcerpt discussing Virtual Link recall without explicit brackets.\n'
  );
  build(kbHost, "kb", "kb", kbConfig);
  const kbDestination = path.join(workspaceRoot, ".jekyll-obsidian-cache/site-browser-kb");
  await rm(kbDestination, { force: true, recursive: true });
  await cp(path.join(kbHost, ".jekyll-obsidian-cache/site-browser-kb"), kbDestination, { recursive: true });
} finally {
  await rm(kbHost, { force: true, recursive: true });
}
