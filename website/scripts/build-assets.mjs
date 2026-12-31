import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import { stageGeneratedAssets } from "./cache-boundary.mjs";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outputDirectory = path.join(projectRoot, ".jekyll-obsidian-cache", "assets");
const staged = await stageGeneratedAssets(projectRoot, outputDirectory);
const quiet = process.argv.slice(2).includes("--quiet");

try {
const result = await esbuild.build({
  absWorkingDir: projectRoot,
  entryPoints: {
    minimal: "src/frontend/entries/minimal.ts",
    docs: "src/frontend/entries/docs.ts",
    kb: "src/frontend/entries/kb.ts",
    "favicon-minimal": "src/frontend/themes/favicon-minimal.svg",
    "favicon-docs": "src/frontend/themes/favicon-docs.svg",
    "favicon-kb": "src/frontend/themes/favicon-kb.svg",
    "color-scheme-bootstrap": "src/frontend/color-scheme-bootstrap.ts",
    "page-navigation": "src/frontend/page-navigation.ts",
    search: "src/frontend/search.ts",
    "search-worker": "src/frontend/search-worker.ts",
    "archive-worker": "src/frontend/archive-worker.ts",
    "code-block-copy": "src/frontend/code-block-copy.ts",
    "media-viewer": "src/frontend/media-viewer.ts",
    "archive-filters": "src/frontend/archive-filters.ts",
    "favorite-controls": "src/frontend/favorite-controls.ts",
    graph: "src/frontend/graph.ts",
    previews: "src/frontend/preview.ts",
    math: "src/frontend/math.ts",
    mermaid: "src/frontend/mermaid.ts"
  },
  outdir: staged.stagingDirectory,
  bundle: true,
  splitting: true,
  format: "esm",
  platform: "browser",
  target: ["es2022"],
  entryNames: "[name]-[hash]",
  chunkNames: "chunks/[name]-[hash]",
  assetNames: "media/[name]-[hash]",
  loader: {
    ".svg": "copy",
    ".woff": "file",
    ".woff2": "file"
  },
  metafile: true,
  sourcemap: false,
  minify: true,
  legalComments: "none",
  logLevel: quiet ? "warning" : "info"
});

const outputs = Object.entries(result.metafile.outputs)
  .map(([outputPath, metadata]) => ({
    outputPath: path.resolve(projectRoot, outputPath),
    metadata
  }))
  .sort((left, right) => left.outputPath.localeCompare(right.outputPath));

const license = "pretty-aui-LICENSE.txt";
const prettyAuiConfigPath = path.join(projectRoot, "pretty-aui.json");
const prettyAuiConfig = existsSync(prettyAuiConfigPath)
  ? JSON.parse(await readFile(prettyAuiConfigPath, "utf8"))
  : { importMode: "vendor", vendorDir: "src/frontend/vendor/pretty-aui" };
const importMode = prettyAuiConfig.importMode ?? "vendor";
const vendor = prettyAuiConfig.vendorDir ?? "src/frontend/vendor/pretty-aui";
const requireFromProject = createRequire(path.join(projectRoot, "package.json"));
const toProjectRelative = (absPath) => path.relative(projectRoot, absPath).split(path.sep).join("/");

let licenseInputPaths;
if (importMode === "package") {
  const packageRoots = ["@pretty-aui/core", "@pretty-aui/wikilink"].map((pkgName) =>
    path.dirname(realpathSync(requireFromProject.resolve(`${pkgName}/package.json`)))
  );
  const candidateLicenseAbs = [
    path.join(packageRoots[0], "LICENSE"),
    ...packageRoots.map((dir) => path.join(dir, "THIRD_PARTY_NOTICES.md")),
    path.join(projectRoot, prettyAuiConfig.uiDir ?? "src/frontend/ui", "THIRD_PARTY_NOTICES.md")
  ].filter((absPath, idx, arr) => existsSync(absPath) && arr.indexOf(absPath) === idx);
  if (candidateLicenseAbs.length === 0) {
    throw new Error("Could not locate LICENSE / THIRD_PARTY_NOTICES.md for @pretty-aui packages");
  }
  licenseInputPaths = candidateLicenseAbs.map(toProjectRelative);
  const notices = await Promise.all(candidateLicenseAbs.map((file) => readFile(file, "utf8")));
  await writeFile(path.join(staged.stagingDirectory, license), notices.join("\n"));
} else {
  licenseInputPaths = [`${vendor}/LICENSE`, `${vendor}/THIRD_PARTY_LICENSES.txt`];
  const notices = await Promise.all(licenseInputPaths.map((file) =>
    readFile(path.join(projectRoot, file), "utf8")
  ));
  await writeFile(path.join(staged.stagingDirectory, license), notices.join("\n"));
}
const files = outputs
  .map(({ outputPath }) => path.relative(staged.stagingDirectory, outputPath).split(path.sep).join("/"))
  .filter((outputPath) => outputPath !== "manifest.json")
  .concat(license).sort();

const outputByPath = new Map(outputs.map((output) => [output.outputPath, output]));

function outputForEntryPoint(entryPoint) {
  const output = outputs.find(({ metadata }) => metadata.entryPoint === entryPoint);
  if (!output) throw new Error(`esbuild did not produce entry point ${entryPoint}`);
  return output;
}

function assetClosure(initialOutputs, { includeDynamicImports }) {
  const pending = initialOutputs.map((output) => output.outputPath);
  const seen = new Set();
  while (pending.length > 0) {
    const outputPath = pending.pop();
    if (!outputPath || seen.has(outputPath)) continue;
    const output = outputByPath.get(outputPath);
    if (!output) throw new Error(`esbuild referenced an unknown output: ${outputPath}`);
    seen.add(outputPath);

    if (output.metadata.cssBundle) {
      pending.push(path.resolve(projectRoot, output.metadata.cssBundle));
    }
    for (const imported of output.metadata.imports) {
      if (imported.external || (!includeDynamicImports && imported.kind === "dynamic-import")) continue;
      pending.push(path.resolve(projectRoot, imported.path));
    }
  }
  return [...seen]
    .map((outputPath) => path.relative(staged.stagingDirectory, outputPath).split(path.sep).join("/"))
    .sort();
}

const themeSources = {
  minimal: {
    entry: "src/frontend/entries/minimal.ts",
    ownedEntries: ["src/frontend/page-navigation.ts", "src/frontend/archive-worker.ts"]
  },
  docs: {
    entry: "src/frontend/entries/docs.ts",
    ownedEntries: ["src/frontend/page-navigation.ts"]
  },
  kb: {
    entry: "src/frontend/entries/kb.ts",
    ownedEntries: ["src/frontend/page-navigation.ts"]
  }
};
// All themes ship these conditional imports and their static dependencies.
// They are not roots of the synchronous initial-load closure.
const lazySources = ["archive-filters", "favorite-controls", "code-block-copy", "media-viewer"]
  .map(name => `src/frontend/${name}.ts`);
const lazyEntries = lazySources.map(outputForEntryPoint);
const colorSchemeBootstrap = outputForEntryPoint("src/frontend/color-scheme-bootstrap.ts");
const colorSchemeBootstrapPath = path.relative(
  staged.stagingDirectory,
  colorSchemeBootstrap.outputPath
).split(path.sep).join("/");
const featureSources = {
  search: "src/frontend/search.ts",
  graph: "src/frontend/graph.ts",
  previews: "src/frontend/preview.ts",
  math: "src/frontend/math.ts",
  mermaid: "src/frontend/mermaid.ts"
};

// Follow the installed entry points, including their hashed chunks. Shared
// dependencies used by dialogs, scrollbars and the outline may load eagerly.
const metafileInputs = result.metafile.inputs;
const metafileInputKeys = Object.keys(metafileInputs);

function resolvePrettyAuiEntry(entry) {
  if (importMode === "package") {
    const [pkgShort, subpath] = entry.split("/", 2);
    const pkgDir = path.dirname(realpathSync(requireFromProject.resolve(`@pretty-aui/${pkgShort}/package.json`)));
    const distFile = path.join(pkgDir, "dist", `${subpath}.js`);
    const candidates = [toProjectRelative(distFile)];
    try {
      const esmAbs = fileURLToPath(import.meta.resolve(`@pretty-aui/${entry}`));
      candidates.push(toProjectRelative(esmAbs), toProjectRelative(realpathSync(esmAbs)));
    } catch {}
    for (const candidate of candidates) {
      if (Object.hasOwn(metafileInputs, candidate)) return candidate;
    }
    const suffixRe = new RegExp(`(?:^|/)@pretty-aui/${pkgShort}/(?:dist/)?${subpath}\\.js$`);
    const matched = metafileInputKeys.find((key) => suffixRe.test(key));
    if (matched) return matched;
    throw new Error(`Expected @pretty-aui/${entry} in esbuild metafile.inputs (package mode), but no matching module was bundled.`);
  }
  const candidate = `${vendor}/${entry}.js`;
  if (!Object.hasOwn(metafileInputs, candidate)) {
    throw new Error(`Expected ${candidate} in esbuild metafile.inputs (vendor mode), but it was not bundled.`);
  }
  return candidate;
}

function vendorClosure(entries) {
  const modules = new Set(entries.map(resolvePrettyAuiEntry));
  for (const file of modules) {
    for (const dependency of metafileInputs[file]?.imports ?? []) {
      if (!dependency.external && dependency.kind !== "dynamic-import") modules.add(dependency.path);
    }
  }
  return modules;
}
const lazyModules = vendorClosure(["wikilink/graph", "wikilink/preview", "core/focus", "core/search-panel"]);
for (const shared of vendorClosure(["core/dom", "core/native-dialog", "core/scroll", "wikilink/outline"])) {
  lazyModules.delete(shared);
}
for (const source of [
  ...lazySources,
  ...Object.values(featureSources),
  "src/frontend/ui/relationship-graph.ts",
  "src/frontend/ui/search-dialog.ts"
]) {
  lazyModules.add(source);
}

const entries = Object.fromEntries(
  Object.entries(themeSources).map(([theme, sources]) => {
    const entry = outputForEntryPoint(sources.entry);
    const favicon = outputForEntryPoint(`src/frontend/themes/favicon-${theme}.svg`);
    for (const file of assetClosure([entry, colorSchemeBootstrap], { includeDynamicImports: false })) {
      const { inputs } = outputByPath.get(path.join(staged.stagingDirectory, file)).metadata;
      for (const [module, { bytesInOutput }] of Object.entries(inputs)) {
        if (bytesInOutput && lazyModules.has(module)) {
          throw new Error(`${theme} loads lazy module ${module} through ${file}`);
        }
      }
    }
    const ownedEntries = sources.ownedEntries.map(outputForEntryPoint);
    const css = entry.metadata.cssBundle
      ? path.relative(staged.stagingDirectory, path.resolve(projectRoot, entry.metadata.cssBundle)).split(path.sep).join("/")
      : undefined;
    return [
      theme,
      {
        js: path.relative(staged.stagingDirectory, entry.outputPath).split(path.sep).join("/"),
        ...(theme === "minimal" ? { archive_worker: path.relative(staged.stagingDirectory, outputForEntryPoint("src/frontend/archive-worker.ts").outputPath).split(path.sep).join("/") } : {}),
        color_scheme: colorSchemeBootstrapPath,
        favicon: path.basename(favicon.outputPath),
        ...(css ? { css } : {}),
        files: assetClosure([entry, favicon, ...ownedEntries, ...lazyEntries, colorSchemeBootstrap], { includeDynamicImports: false }).concat(license).sort()
      }
    ];
  })
);

const features = Object.fromEntries(
  Object.entries(featureSources).map(([feature, source]) => {
    const entry = outputForEntryPoint(source);
    if (feature === "search") {
      const worker = outputForEntryPoint("src/frontend/search-worker.ts");
      return [feature, {
        files: assetClosure([entry, worker], { includeDynamicImports: true }),
        worker: path.relative(staged.stagingDirectory, worker.outputPath).split(path.sep).join("/")
      }];
    }
    return [feature, { files: assetClosure([entry], { includeDynamicImports: true }) }];
  })
);

const manifest = {
  schema_version: 1,
  entries,
  features,
  files
};

await writeFile(
  path.join(staged.stagingDirectory, "manifest.json"),
  `${JSON.stringify(manifest, null, 2)}\n`,
  "utf8"
);
await staged.commit();

// Verification data belongs to the build cache, never to published assets or
// the gem's manifest contract. Count only statically imported JavaScript.
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const inputPaths = [...new Set([...Object.keys(result.metafile.inputs),
  ...licenseInputPaths,
  ...(existsSync(prettyAuiConfigPath) ? ["pretty-aui.json"] : []),
  "scripts/build-assets.mjs", "scripts/cache-boundary.mjs", "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "tsconfig.json"
])].sort();
const inputs = Object.fromEntries(await Promise.all(inputPaths.map(async file =>
  [file, sha256(await readFile(path.resolve(projectRoot, file)))]
)));
const statistics = {
  inputs,
  manifest_sha256: sha256(await readFile(path.join(outputDirectory, "manifest.json"))),
  themes: {}
};
for (const [theme, sources] of Object.entries(themeSources)) {
  const files = assetClosure([outputForEntryPoint(sources.entry), colorSchemeBootstrap], { includeDynamicImports: false })
    .filter((file) => file.endsWith(".js"));
  const dependencies = await Promise.all(files.map(async (file) => {
    const bytes = await readFile(path.join(outputDirectory, file));
    return { file, sha256: sha256(bytes), bytes: bytes.length, gzip_bytes: gzipSync(bytes).length };
  }));
  statistics.themes[theme] = {
    dependencies,
    bytes: dependencies.reduce((sum, file) => sum + file.bytes, 0),
    gzip_bytes: dependencies.reduce((sum, file) => sum + file.gzip_bytes, 0)
  };
}
await writeFile(path.join(projectRoot, ".jekyll-obsidian-cache", "asset-statistics.json"), `${JSON.stringify(statistics, null, 2)}\n`);

} catch (error) {
  await staged.discard();
  throw error;
}
