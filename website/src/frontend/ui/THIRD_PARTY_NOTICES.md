# Third-Party Notices

## Donor Code Attribution

### `jekyll-obsidian`

Portions of `@pretty-aui/wikilink` (OFM syntax rules, preview allowlist sanitization, relationship graph interaction rules, and heading outline tracking) and the corresponding `pretty-aui` knowledge and SSR search dialog (`search-dialog`) registry recipes are adapted from `jekyll-obsidian`:

```text
MIT License

Copyright (c) 2026 jekyll-obsidian contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### DeepSeek Harness

The new-chat and thinking icon artwork in the web DOM `icons` recipe, the searchable inline shortcut reference and keybinding recorder layout in `shortcut-settings`, and the right-sidebar dock, workspace file browser/navigator, and document preview interaction flows in `companion-dock`, `file-tree`, and `file-viewer` are adapted from DeepSeek Harness. The MIT license above applies to this code and artwork with the following copyright notice.

Copyright (c) 2026 DeepSeek

### `psycheval`

The session organizer modal dialog, inline session title editor, and archive/pin/rename row interaction flow in the web DOM `session-organizer` recipe are adapted from `psycheval` (`acp-organizer.js`). The MIT license above applies to this code with the following copyright notice.

Copyright (c) 2026 Psycheval contributors

## Runtime Package Dependencies

- `@pretty-aui/design`, `@pretty-aui/core`, `@pretty-aui/wikilink`, `@pretty-aui/session`, and `@pretty-aui/cli` ship zero external runtime dependencies.
- `@pretty-aui/acp` depends on `@agentclientprotocol/sdk` (Apache-2.0 / MIT) and `zod` (MIT).
- Every published package includes `THIRD_PARTY_NOTICES.md`; `pretty-aui vendor` writes `LICENSE` and `THIRD_PARTY_LICENSES.txt` into the target vendor directory; and `pretty-aui add` writes `THIRD_PARTY_NOTICES.md` into the target `uiDir` whenever donor-attributed recipes are installed.
