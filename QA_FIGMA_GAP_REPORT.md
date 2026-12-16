# DesignForge AI: regression test and Figma gap report

**Date:** 3 December 2026
**Build tested:** working copy on `localhost:3011` (commit `52eba4d` plus uncommitted prototyping and spec-report changes)

## Update: status after fixes (3 December 2026, later the same day)

All 12 defects below are fixed and checked in the browser, apart from defect 9. Defect 9 is handled by matching Option shortcuts on the physical key, but it hasn't been confirmed on a real Mac keyboard.

| Area | Now |
|---|---|
| Import | Adds to the current page (one page) or as new pages (several). Never replaces the file. One undo removes it. |
| SVG import | Paths become vectors. Text, `<g transform>`, `style=""` and entities are read. |
| Drawing | Pen (lines, curves, close), pencil, arrow, Shift to constrain, eyedropper (I), 0–9 opacity, copy/paste properties (⌥⌘C/⌥⌘V), masks, vector point editing |
| Components | Main component plus live instances. Overrides kept, reset, detach (keeps layer types), variants with swap. |
| Constraints | Left/right/both/center/scale, in the Design panel and applied on resize |
| Text | Line height (%, px, Auto) and letter spacing |
| Prototyping | Move in, Move out, Push, Slide in and Slide out in four directions. Custom bezier easing. Preserve scroll position. Back restores scroll. Hover-to-navigate returns. Drag a connection end to re-point it, or drop it on empty canvas to remove it. |
| Version history | File › Version History…: named and automatic (every 10 min) versions. Restore can be undone. |
| New files | Cover, Desktop (1440), Tablet (768), Mobile (375), Components and Archive pages. The cover is the project-card thumbnail. |
| Comments | Chat-style threads with replies. Resolve and reopen; a reply reopens a resolved thread. Delete with undo. Comments panel with "Show resolved". |
| Themes | Dark, Light and High contrast. Every scanned editor view, dialog and workspace screen meets WCAG AA text contrast. The canvas and rulers follow the theme. Switching theme no longer changes the document's tokens. |
| Accessibility | Keyboard focus ring, reduced motion, accessible names for icon buttons and inspector fields, toasts announced |
| Shortcuts | MCP hub moved to ⌘⌥⇧M / Ctrl+Alt+Shift+M, so it no longer clashes with Use as mask |

### Second round (3 December 2026, afternoon)

| Area | Now |
|---|---|
| Layout grids | Per-frame columns, rows or square grid in the Design panel: count (or Auto), gutter, margin or offset, alignment, colour, opacity, show/hide. ⌃G (Ctrl+Shift+4 on Windows) shows or hides all grids. The old "12-column grid" option still works for frames without grids. |
| Spring easing | Gentle, Quick, Bouncy and Slow are now real springs, plus Custom spring (mass, stiffness, damping). Each is solved exactly and played as a CSS `linear()` curve; its duration is the spring's settle time. Browsers without `linear()` fall back to a bezier. |
| PDF export | Text is selectable and searchable: an invisible Helvetica layer sits over the picture (as in scanned PDFs). The page still looks exactly like the design. Text outside Latin-1 (emoji, CJK, Greek) goes into a second, Unicode text layer, so it copies and searches correctly (see the third round). Checked with macOS PDFKit. |
| `.xd` import | Best effort: artboards, groups, rectangles, ellipses, lines, paths, text, solid fills and strokes. Gradients, images, effects, symbols, repeat grids and prototype links are reported as not imported. Adobe doesn't publish the format, and it has now been tested on seven UI kits saved by XD (see the third round). |
| `.fig` import | Not possible: undocumented binary format. The message now says so and points to SVG export or Figma API JSON. |
| Option shortcuts | All 19 ⌥ shortcuts checked as a Mac keyboard sends them (⌥K types ˚ and so on). This found a clash: ⌥⌘I was both Intersect and Import; Import is now ⇧⌘I. Still not tried on a physical keyboard (see the third round). |
| Collaboration | Edits were never sent between people before; only cursors were. Now each change is sent as a per-layer patch (last writer wins), and opening a share link fetches the file from someone who has it open. Also fixed: everyone joined as viewer (their job title was sent as a role); a claimed role overrode a view-only link; other people's selection outlines never drew; cursors from other pages showed; switching files broke the connection. |
| Light theme stylesheet | `npm test` fails if `workspace_light.css` is out of date with `scripts/generate_light_theme.py`. |
| Load time | On a quieter machine, a fresh dev server shows a ready editor in 0.9–1.3 s (it was about 15 s under heavy load). The startup font check costs about 5 ms. |

### Third round (3 December 2026, evening)

| Area | Now |
|---|---|
| `.xd` from real XD files | Seven free UI kits saved by XD imported without errors (from GitHub: 60dd/bootstrap-xd, peterblazejewicz/bootstrap-grid-xd, hexschool/Bootstrap_Adobe_XD_ui_kit, heckctor/Bulma-ui-kit, ExamProCo/aws-xd-ui-kit, petrslobodzian/salesforce-ux-design-system-ui-kit-adobe-xd). The renders were compared with XD's own preview images. Fixed along the way: layer positions (XD stores them on the pasteboard, not in the artboard), centred and right-aligned point text, linear and radial gradients, and area text wrapping. Still not imported: shadows and other effects, images, symbols (they come in as plain groups), repeat grids and prototype links. |
| PDF text outside Latin-1 | Emoji, CJK and other scripts are written in a Unicode text layer (Type0 font with a ToUnicode map) and stretched to each word's measured width. PDFKit extracts "Hello world 🚀 / 日本語のテキスト / Ελληνικά café" and finds each word when searching. Files with only Latin text are unchanged. |
| Collaboration sign-in | Whoever opens a file first gets a secret owner key, stored in their browser. The server stores only a hash of it. Joining without a share link or the key always gives view-only access; the role a browser asks for is ignored. Only the owner key can create share links, change roles or revoke access. Links can't grant owner. This is not real sign-in: whoever holds the key (for example, the same browser profile) is the owner. |
| Undo with collaborators | Collaborators' changes are recorded property by property. After you undo or redo, any of their changes that arrived later are applied again. If you both changed the same property, their later value wins, and layers they added or deleted stay that way. |
| Server storage | The server keeps its own copy of each shared file and saves it to `.collab-data/` (ignored by git; `COLLAB_DATA_DIR=off` keeps it in memory only). A share link works after everyone has closed the file and after the server restarts. A browser that reconnects keeps its offline edits if nobody else changed the file meanwhile. Otherwise it saves a version named "Your copy before syncing" and takes the server's copy. |
| AI errors | Provider errors are now plain sentences with the raw response under "Details": no credit, wrong key, no access, model not found, rate limit, overloaded, outage. Test Connection now notes that it does not use credit, so "Connected" does not mean generation will work. The raw error text is no longer inserted as HTML. |
| Browsers | All 55 browser checks pass in Chrome, Firefox and WebKit (Safari's engine, through Playwright; not Safari itself). Set the browser with `E2E_BROWSER=firefox` or `E2E_BROWSER=webkit`. |
| Option shortcuts | A real key-event test was written, but macOS blocked it: the terminal is not allowed to send keyboard events (Accessibility). Still needs someone to press the keys. |

**Automated browser tests:** `npm run test:e2e` starts its own server and a headless browser (Chrome by default; `E2E_BROWSER=firefox|webkit`) and runs 55 checks: drawing, shortcuts, components, constraints, comments, new-file template, thumbnails, version history, SVG/XD import, SVG/PDF export, prototype transitions, springs, hover, connection editing, layout grids, WCAG AA text contrast in three themes, accessible names, two- and three-window collaboration, undo next to a collaborator, view-only joining without a link, and files kept by the server. `npm run test:e2e -- collab themes` runs only some.

## Verdict (original run)

Basic drawing, selection, moving, layers, auto layout, exporting and click-through prototyping work. DesignForge is **not yet usable as a Figma replacement**: it has no working vector drawing, components don't behave as components, there are no constraints, and importing a file can destroy the one you have open.

## How this was tested

- All `tests/test_*.js` files and `npm test` passed. These did not catch the defects below.
- Scripted mouse and keyboard checks in headless Chrome with a throwaway profile, mostly at 1440×900.
- Suspected failures were re-checked or traced in the code. "Code" below means confirmed by reading the source.

## 1. Defects: fix first

| # | Severity | Defect | Evidence |
|---|---|---|---|
| 1 | **Critical** | **Import replaces the whole open document.** No warning, and Undo is unavailable afterwards. The replacement is then autosaved. Save a `.dforge` copy before importing anything. | Browser (SVG), code |
| 2 | **Critical** | **Pen tool creates nothing**, whether you click or drag. | Browser, code |
| 3 | **Critical** | **Vector paths draw as plain rectangles.** An imported SVG triangle becomes a solid box that hides other artwork. | Browser, code |
| 4 | High | **SVG import loses text.** "Hi" came in as ">". The importer reads only basic shape tags, so group transforms are likely lost too. | Browser; groups from code only |
| 5 | High | **Components don't propagate.** Changing the original's fill left its copy unchanged. "Create Component" turns the layer itself into an instance, so there is no main component on the canvas. | Browser, code |
| 6 | High | **Detach instance always produces a frame**, even if the layer was a rectangle or text. | Code |
| 7 | High | **⌥⌘K (Create Component) opens the command palette** instead. | Browser |
| 8 | High | **Other shortcut clashes:** ⌥⌘S (Subtract) runs Save; ⌥⌘X (Exclude) runs Cut; ⌥⌘I (Intersect) opens Import; ⌥L (Linter) selects the Line tool; ⌘Y (Outline view) runs Redo. | Shortcut matching simulated |
| 9 | Medium | **Many ⌥ shortcuts probably fail on a real Mac**, because Option changes the typed character. Affects ⌥1/3/4/5, ⌥T, ⌥W, ⌥L, ⌥⌘P and others. | Simulated; confirm on your keyboard |
| 10 | Medium | **Shift doesn't constrain while drawing**: a 100×60 drag stays 100×60. | Browser |
| 11 | Low | The frame-preset popup covers part of the canvas, so you can't start drawing underneath it. | Browser |
| 12 | Low | At 1024 px wide the File, Edit, View and other menus disappear. | Browser |

## 2. Missing compared with Figma

"Missing" means the action did nothing, or no control or code for it was found.

### Drawing and editing
- Pencil tool and arrow tool (Shift+P and Shift+L do nothing).
- Vector point and bezier editing that you can reach, since the pen creates no paths.
- Eyedropper (I).
- Number keys to set opacity.
- Copy and paste style (⌥⌘C / ⌥⌘V).
- Masks.

### Layout
- **Constraints.** There is no control in the Design panel, and resizing a frame doesn't move a right-pinned child. The in-app Learn text says this feature exists.
- Layout grids you can configure; only a fixed 12-column overlay was found.

### Text
- Line height and letter spacing controls.
- Present: font family, size, weight, colour and alignment.

### Components and design systems
- Main component with live instances and overrides (defect 5).
- No way found to create variants or component properties from the canvas.
- The Design System screen showed 0 styles and 0 components for the test file. Creating shared text and colour styles was not tested.

### Prototyping
- Dragging an existing connection to move or delete it.
- Move in, Move out and Slide out transitions; custom easing curves.
- Keeping scroll position between screens.
- A hover that navigates doesn't return when the pointer leaves.

### Import and export
- `.fig` and `.xd` binary files are not supported (the file picker lists these extensions).
- Importing **into** the current page, or pasting SVG as layers, was not found.
- PDF export is a single flat image, so text isn't selectable.

### Collaboration and files
- No file version history was found (the Version History entry belongs to the design system).

## 3. What passed

| Area | Working in the browser |
|---|---|
| Drawing | Frame, rectangle, ellipse, line, polygon, star, section, slice, text with typing, nesting inside a frame |
| Selection | Click, Shift-click, marquee, double-click and ⌘-click deep select, Enter, Tab |
| Transform | Move, resize, rotate, Alt-drag copy, arrow nudge, flip |
| Editing | Undo/redo, duplicate, cut, delete, layer copy/paste, image paste, group/ungroup, frame selection, hide, lock, bring forward |
| Arrange | Align top, boolean union from the menu |
| Auto layout | Shift+A, and siblings reflow when a child resizes |
| Layers | Rename, drag to reorder, right-click menu |
| View | Wheel and Space-drag pan, zoom, zoom to fit and to selection |
| Export | SVG, PNG and `.dforge` downloads; React export opens its dialog |
| Prototype | Drag to connect, play, Smart Animate, Back, push, slide up, dissolve, hover overlay, conditional navigation |
| Persistence | Edits survive a reload |
| Other | Comment tool opens its dialog; AI without a key shows a clear message |

## 4. Not tested

Treat these as unknown, not as working.

- AI generation with a real provider (no API key).
- Multiplayer collaboration and Share.
- Sign-in, projects and workspace screens.
- MCP hub, guided tour, design audit, missing fonts, bulk rename.
- Adding, renaming and deleting pages.
- Gradients, image fills, effects, blend modes and the colour picker by hand.
- JPG and PDF export in this run; Sketch and Figma-JSON import.
- Variables and design-system editing screens.
- The older `tests/e2e_*.js` scripts (they expect port 3001 and sign-in).
- Safari itself (WebKit passes), touch, large files and performance.
- ⌥ shortcuts on a physical Mac keyboard.

## 5. Suggested order of work

1. Make import add to the file, or open a new tab, and never overwrite (defect 1).
2. Build the pen tool and vector rendering, then fix SVG import (2–4).
3. Rework components: main, instances, overrides, detach (5–6).
4. Fix shortcut clashes and Mac Option handling (7–9).
5. Add constraints, Shift-to-constrain and the missing text controls.
6. Then pencil, arrow, eyedropper, masks, variants and version history.
