---
publish: true
title: Reading and Navigation
nav_order: 25
tags:
  - guide/reading
description: Use page navigation, search, reading-time hints, graphs, and wiki-link previews.
created: 2026-10-30
updated: 2026-10-30
---

# Reading and Navigation

This guide covers navigation, search, graphs, and reading controls. See [[Customization|Customization]] for theme and feature switches, and [[Archives|Archives and favorites]] for article filters, inline reading, exports, and saving favorites.

## Header and page navigation

All three themes use icon-only header actions for search, language selection and color scheme. Accessible names and hover hints identify each action; search keeps its Ctrl/⌘ K shortcut. Repeated collection headings and descriptions are omitted automatically, and language menus fit their option labels.

Tabs that do not fit the desktop header move into an accessible More menu. The mobile Browse sheet follows the same tab order and marks the active tab. Search lists matching notes. Without JavaScript, the header links remain visible and wrap naturally. Opening Docs from Minimal keeps the Minimal site shell while adding the handbook tree, page outline, and previous or next links.

Switching tabs in the header or mobile Browse sheet keeps the header in place and updates the content, active tab, page controls, and browser history. Minimal sites with archive pages reserve space for reading and export controls on every page, so their availability does not move the navigation. Sites without archive pages need no reservation. Document links in the sidebar also preserve the documentation tree. Navigation uses a full page load when the destination changes the language, header controls, theme assets, or Content Security Policy, or when loading fails. Without JavaScript, links use normal browser navigation.

Every Docs page server-renders the complete documentation tree; JavaScript navigation preserves the shared shell while replacing only page-specific content and context.

With [[Customization#Navigation layout|sidebar navigation]], language, color scheme and repository controls stay in the left column; Search remains visible in the topbar. On small screens, Browse opens a left drawer with the same controls and document tree. Escape or the backdrop closes it and returns focus to the menu button; selecting a page closes it and focuses the content. Opening Search closes the drawer first. Without JavaScript, navigation remains visible in the page. The sidebar keeps its scroll position during page navigation, while the active links and document tree update.

The KB sidebar opens in **Categories** mode. Select **A–Z** to list each note once under its initial letter. Accented letters group with their base letter. Greek and Cyrillic initials keep their own headings. Decimal digits group under **0–9**, and Han characters and symbols under **#**. The switch appears when there are at least two groups and at most half of the notes fall under **#**. The browser remembers the mode for this site. On mobile, the same switch is available in **Browse**.

## Search

Search builds its index in a Web Worker. By default it searches titles, aliases, tags, and note summaries; [[Customization#Output limits|search settings]] can enable authored full text. Queries accept up to 256 characters and wait briefly for typing to pause. Only one worker query runs at a time. The dialog shows up to 12 matches, the total matching count, and a short text excerpt.

Press `Ctrl/⌘ K` to open search. The input receives focus immediately, even while the Worker loads. Press `Esc` or click or tap outside the dialog to close it.

Worker initialization times out after 15 seconds, and Worker failures show an unavailable message. After a Worker failure, edit the query to retry in the open dialog, or close and reopen search. Document navigation disposes the previous search Worker, including unfinished initialization. A failed search-module download retries on the next open; a failed graph-module download retries on the next document navigation.

## Back to top

All three themes provide a **Back to top** arrow on index, article, documentation, archive, and favorites pages. It appears in the lower-right corner only after scrolling more than one viewport height, hides again within the first screen, and sits above the mobile toolbar without covering translation notices. When visible, it follows the skip link in keyboard navigation order. Activating it moves focus to the main content and scrolls smoothly to the top, or immediately when reduced motion is preferred, without changing the URL. This default needs no configuration and stays hidden without JavaScript and when printing. Translate its accessible name and hover hint with the `back_to_top` locale message.

The early keyboard position makes the control quick to reach when restoring a scrolled page; pressing Tab again continues into the header. The control and its main-content focus target remain outlined in forced-colors mode.

## Reading time

Minimal and Docs show an estimated reading time in the metadata at the top of independent posts, documentation pages, and ordinary pages when the estimate exceeds two minutes. Exactly two minutes stays hidden; 2.1 minutes displays **About 3 min read**. Home pages, directory indexes, system pages, and article lists do not show this hint. It is built into the HTML and works without JavaScript.

The estimate uses 400 Chinese or other CJK characters per minute and 200 words per minute for other text, adding the two before rounding up. Other words are continuous Unicode letter/number sequences, including combining marks. Headings, lists, tables, quotations, inline code, and ordinary code blocks count. Expanded note embeds and imported GitHub Markdown count as part of the displayed body; frontmatter and generated controls or source labels do not. Images, formulas, Mermaid diagrams, media, and embedded attachments add no time; authored captions count as text. Hidden markup is excluded using `hidden`, `aria-hidden="true"`, and the theme's `visually-hidden` class. This is a text-length estimate, not a measure of comprehension time.

Translations use the body actually displayed, including default-language fallback content. The reading speeds and two-minute threshold are fixed; there is no per-page override.

See [[Customization#Reading time|Customization]] to hide or translate the hint.

## Graph and wiki-link previews

In the KB theme, expanded previews show the note’s published properties above the body. Aliases, descriptions, categories and visible custom fields use the same read-only layout as the note. A linked category can open its own preview.

A published note places its one-hop graph above Outline and Relations in the right-hand context rail only when it links to, embeds, is linked from, or is embedded by another public note in the current language partition. The graph contains the current note and up to 31 direct neighbours, ordered by degree and then note ID, with at most 64 relations and 64 KiB of embedded data. A notice identifies larger neighbourhoods. When relations are enabled, Backlinks and Direct links remain available even if the graph cannot load. Isolated notes and notes with only self-links omit the local graph. A node with more distinct neighbors in the complete public graph has a larger circle. Circles grow into place when the graph opens. Reduced motion shows their final sizes immediately. To play the graph animation on a single page, open that page with `?graph-motion=on`.

Use the graph's left button to open the global graph and its right button to enlarge the current note's local graph. In the compact graph, hold Ctrl or ⌘ while scrolling to zoom around the pointer; ordinary scrolling moves the page. In graph dialogs, scroll directly to zoom. If you opened the graph from the Context panel, closing it returns you to the same button in that panel. Drag any node to reposition it. The current note starts at the center and stays where you drop it. With a mouse, drag empty space to pan. In the compact graph, touch and drag the current note to move it, or swipe elsewhere to scroll the page. Open a graph dialog to pan, pinch to zoom, or drag other nodes by touch. Other notes are native links with browser context menus and support for opening in a new tab. Tab enters the graph once. Arrow keys move between nodes, including the current note. Home and End reach the first and last node. Enter follows a link. Names appear below their circles. The graph spaces them apart and temporarily hides names that still overlap. Hover or focus a node to read its full name, or zoom in to reveal more names. Hover or focus a note to emphasize its name and direct connections while keeping the surrounding graph visible. Double-click empty space to zoom in around the pointer, or Shift-double-click to zoom out. With a note focused, + and − zoom around that note. Compact simulations pause while hidden or offscreen.

The knowledge-base home page loads the global graph inline. Opening it full screen keeps the current filter. On other pages, opening the full graph starts the download. Reopening it on the same page reuses the data. In the knowledge-base theme, type a title or note ID in the graph filter to highlight matches. Press Enter to focus the best match. With the filter focused, Escape clears the text before a second press closes the dialog.

The global graph shows up to 250 notes and 1,000 connections within 512 KiB. Larger graphs show a selection with counts for the displayed and total notes and connections. The filter searches the displayed notes. Use site search to find notes outside that selection. The `/graph/` route remains available for your own notes.

Rest the pointer on a wiki link or a note link in the context panel for 0.3 seconds to open a reading preview. Leaving before the delay cancels it. Keyboard focus shows catalog metadata immediately without downloading the note body; Alt+ArrowDown expands the preview and enters it. Ordinary Tab continues to the next page control. Press Tab to move from the title to the preview text. Scrolling to the top or bottom of the preview leaves your place in the page unchanged. Its title opens the note; catalog-verified wiki links inside the body remain navigable and can open nested previews up to four levels deep (pressing Escape closes one level at a time), while external or unverified links stay plain text. Touch taps on the original link go directly to the note.

Obsolete body requests are aborted. The preview catalog is limited to 8 MiB and each note body to 1 MiB. A preview shows up to 2,000 sanitized nodes. If the note is too long or deeply nested, follow the title link to read the rest. Each page caches up to 20 bodies and 12,000 nodes in total. Navigating away releases the preview catalog and cached bodies. Oversized or failed bodies leave the catalog summary available. Set `previews: false` to disable previews.
