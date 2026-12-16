# DesignForge vs Paper and Adobe XD: what we added, and what is left

Date: 3 December 2026

## Sources

- **Paper docs:** MCP Server, Vector editing (SVGs), Tokens and themes, FAQ & Troubleshooting, and Using Snapshot with local images. All were read from paper.design/docs.
- **Paper roadmap:** all 22 items on paper.design/roadmap. The page has one short blurb per item and no linked detail articles.
- **Adobe XD:** helpx.adobe.com refuses automated access (HTTP 403). The XD column below therefore comes from XD's documented feature set, not from that page.
- **Video:** the YouTube link is "Learn Figma in 6 Hours – Full Course for 2026". YouTube served only the title, with no description, chapters or captions, so its content could not be reviewed.

## Where DesignForge already matches or leads

| Area | Paper | Adobe XD | DesignForge |
|---|---|---|---|
| MCP server for coding agents | Shipped (stdio, HTTP, remote) | — | Shipped. About 60 tools: read, write, export, React generation, prototype flows. |
| Canvas AI agent | Shipped | — | Shipped. Multi-screen user journeys, Markdown specs, and undo of a whole plan in one step. |
| Tokens | Shipped. Modes are on the roadmap. | Document assets | Shipped. The data model has light/dark modes. |
| Pen and path editing | In progress | Yes | Shipped: pen, pencil, shape builder, booleans, flatten. |
| Boolean ops, Shape Builder | Roadmap | Booleans | Shipped |
| Prototyping (auto-animate, springs, voice, keys, gamepad, overlays, fixed on scroll) | — | Yes | Shipped |
| Co-editing, comments, versions, share links | Sharing in progress | Yes (XD is discontinued) | Shipped |
| Import Figma, XD, Sketch | Paste from Figma | — | Shipped |
| Dev handoff: CSS, Tailwind, React, SwiftUI | Copy as Tailwind or React | Share for Development | Shipped in Inspect |

## Added in this round

| Feature | Matches or beats | How it works |
|---|---|---|
| **Paste HTML as layers** | Paper Paste | Copy part of any web page and press ⌘V. The browser lays the page out in a hidden iframe with scripts disabled. Each box with something to see becomes a frame, text runs become text layers, `<img>` becomes an image fill, and inline `<svg>` becomes vectors. Fonts, colours, radii, borders, shadows and gradients come from computed CSS. |
| **Paste SVG as layers** | Paper SVG paste | Pasted SVG markup becomes a frame of editable vector layers. |
| **Snapshot from URL** | Paper Snapshot (a browser extension) | Right-click an empty canvas → *Snapshot from URL…*, or use ⌘K. No extension is needed. Hacker News converts to about 150 editable layers. |
| **Images without CORS setup** | Beats Paper's "Snapshot with local images" | Paper asks you to configure CORS on your dev server. DesignForge's server fetches snapshot images itself, so images from any site or local dev server just appear. |
| **Layer filters** | Paper "Advanced Image Filters" (planned) | Blur, brightness, contrast, saturation, hue, grayscale, sepia and invert. They are in a Filters section under Effects, preview live while dragging, and undo in one step. The same filters appear in the canvas, PNG/SVG/PDF export, Copy as CSS and Tailwind. |
| **Remix** | Paper "Right click → Remix" (planned) | Right-click a layer → *Remix → 4 variations*: hue shift, inverted theme, editorial type pairing, and rounded & airy. Six kinds are available in ⌘K. Each variation is a full copy placed beside the original, and one ⌘Z removes all of them. |
| **Copy as CSS, Tailwind, React or SVG** | Paper ⌥T / ⌥R | Available from the right-click menu and ⌘K. Tailwind and React output covers the whole layer tree, not one layer. |
| **⇧X swap fill and stroke** | Paper shortcut | Same behaviour. |
| **"Start your design" panel** | Adoption | An empty page shows the four ways to begin: describe it to AI, snapshot or paste a website, import Figma/XD/Sketch, or pick a Desktop, Tablet or Mobile frame. It disappears once the page has a layer, and can be hidden. |

### Security of Snapshot

The server listens on all network interfaces, so the proxy needs guard rails:

- It fetches only http(s) URLs, and only HTML or images, within size and time limits.
- Private, loopback, link-local and cloud-metadata addresses are refused when the address is resolved. This also defeats DNS rebinding.
- Loopback is allowed only for a request made from the same machine, which covers snapshotting your own local dev server.
- Responses carry no CORS headers, and requests from other sites are refused. No website you visit can use the proxy.
- Proxied SVGs are served with a sandbox Content-Security-Policy and cannot be opened as a page.

## Added in round two

| Feature | Matches or beats | How it works |
|---|---|---|
| **Repeat Grid** | XD's flagship | Right-click → *Make Repeat Grid*. Drag the grid's normal edges to add rows and columns, or set columns, rows and gaps in the inspector. Restyling any one cell restyles every cell, while each cell keeps its own text and images. Dropping a .txt/.csv/.json file on a layer fills it cell by cell, and dropping images fills image layers. |
| **Live data** | Paper "Fetch live data" | A frame or grid has a *Live data* section. Paste a JSON API, CSV or Google Sheet link. Layers named `@field`, or text containing `{{field}}`, show the data. A grid gets one record per cell and grows to fit. *Refresh* re-fetches. Data goes through the same guarded server proxy as Snapshot, so there are no CORS problems. |
| **Token modes** | Paper roadmap (modes) | Light and Dark buttons sit above Design Tokens. A Light mode is generated from your Dark tokens. *Edit…* sets each token per mode and can add modes. Any frame can show a different mode than the document, so Light and Dark sit side by side. Switching is one undo step. |
| **Embeds** | Paper roadmap | Paste a YouTube, Vimeo, Lottie (.json), Rive (.riv) or .mp4/.webm link, or use right-click → *Embed media…*. The canvas shows a poster with a play badge. Prototype plays the real player, and Copy as React outputs it. |
| **Explore directions with AI** | Paper video, tip 1 | Right-click → *Explore directions with AI*, or set *Directions: 2–4* in the AI panel. The agent restyles copies side by side, each in its own direction (bold, minimal, editorial, playful, or your brief). It can only change those copies. Without a provider it falls back to rule-based Remix. |
| **Comments for the agent** | Paper video, tip 2 | Pin comments on layers (press C), then click *Address N comments*. The agent makes the changes, replies in each thread and resolves it. Reopen a thread to ask for another pass. |
| **Tweak once, apply everywhere** | Paper video, tip 3 | Change one layer by hand. If other layers looked exactly like it before the change, a chip offers to apply the change to all of them. One undo reverts it. |
| **Progress on the canvas** | Paper video, progress bar | Frames the agent is working on show a progress bar with live status and a *Stop* button. A new design shows it where the design will appear. |
| **Ship to code** | Paper video, shipping | Covered by Copy as React, CSS and Tailwind, plus the React project export. |

## New editor layout (Figma UI3 style)

The editor now follows Figma's UI3 layout. View › *Use classic layout* (or the main menu) switches back, and the choice is remembered.

| Before | Now |
|---|---|
| A 48px top bar with menus, file name, modes, zoom, Share | No top bar. The canvas runs to the top of the window. |
| Menus File, Edit, View… across the top | A main menu (logo ▾) at the top of the left panel. Projects and Switch file come first, then File, Edit, View… as fly-outs. |
| File name and save state in the top bar | File name, save dot, Design / System / Code and *Find anything ⌘K* at the top of the left panel |
| Share, Play, avatars, undo, zoom, theme in the top bar | At the top of the right panel: avatars, Play and Share, then undo/redo, zoom, theme and More |
| Full-height panels joined to the canvas | Rounded panels with an 8px gap around the canvas |
| Segmented Design / Prototype / Inspect / Export | Plain text tabs with an underline. Section titles are in sentence case ("Position" instead of "TRANSFORM"). |
| Dev Mode only through ⇧D or the More menu | A *Dev* switch at the end of the floating tool bar |
| ⌘\ hid the panels with no visible way back | A *Show UI ⌘\* button appears in the top-left of the canvas while the panels are hidden |
| A status bar with issues and the drawer toggle | A small chip in the bottom-left corner of the canvas: issues and *Variables* |

All existing buttons were moved, not rebuilt, so every shortcut and command works as before.

## Still to do

1. **AI Remix from a mood board.** Feed images as style references.
2. **Snapshot of signed-in pages.** URL snapshot sees only public pages. Pages behind a login still need copy-and-paste or a browser extension.
3. **Live data in the running prototype.** Data is fetched while designing; the prototype doesn't refresh it on a timer yet.
4. **3D transforms (XD) and shaders or particles (Paper).** These are niche differentiators.

## Test status

- Unit tests: `npm test` passes, including 11 checks in `tests/test_standout_features.js` and 11 in `tests/test_power_features.js`.
- Browser tests: `npm run test:e2e` passes 74 checks (including 7 in `tests/e2e/suites/power.mjs` and 6 in `tests/e2e/suites/ui3.mjs`) in Chrome, Firefox and WebKit. That includes 6 new checks in `tests/e2e/suites/standout.mjs`: HTML paste, SVG paste, the filters panel with undo, Remix with undo, Copy as code with ⇧X, and the Snapshot menu entry with proxy refusal.
- A live snapshot of news.ycombinator.com produced 148 layers: 108 text and 31 images, with no console errors.
