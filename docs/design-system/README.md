# Design system in DesignForge: how tokens, variables and components work

This explains where each part of the design system lives in a document, how it is
created and edited, how layers use it, and what is checked automatically. File
paths are relative to the repository root.

## The parts at a glance

| Part | What it is | Stored in | Main code |
| --- | --- | --- | --- |
| **Token** | A named value: colour, spacing, radius, type, shadow, motion… (`Color / Brand / Primary = #2563EB`) | `doc.designSystem.tokens` (source of truth); `doc.tokens` is a derived list | `src/engine/design_system/registry.js` |
| **Token mode** | Light / dark values for colour tokens, per document or per frame | `doc.tokenModes`, plus `valuesByMode` on each token | `src/engine/token_modes.js`, `src/ui/power_features.js` |
| **Variable** | A named slot a component or property uses; can be linked to a token and then follows it | `doc.designSystem.variables` | `registry.js`, `component_variable_manager.js` |
| **Style** | A reusable group of properties (colour, text, effect, grid) | `doc.designSystem.styles` | `registry.js` |
| **Component (canvas)** | A main component on the canvas and its instances | `doc.components` + `isMainComponent` / `mainNodeId` on layers | `src/engine/components.js` |
| **Library component** | A component definition imported from your own design source (DTCG tokens, Code Connect file) or from React vector components | `doc.designSystem.components` | `design_source_importer.js`, `code_connect.js`, `src/engine/importer/react_svg.js` |

## Tokens

### One source of truth

The registry (`DesignSystemRegistry`) owns tokens. `doc.tokens` is a list grouped by
collection that the canvas features read: the linter, code export, AI context and
token modes. The registry keeps the two in step in both directions:

* **Registry → document.** Every registry change ends with `syncDocTokensArray()`,
  which rebuilds `doc.tokens`. It keeps the extra fields other features store
  there, such as `valuesByMode`.
* **Document → registry.** Token modes, AI operations and patches write to
  `doc.tokens` directly. `reconcileFromDoc()` runs before every registry change
  and whenever tokens are listed. It adopts new tokens and current values, so the
  registry never overwrites them.

### Creating tokens

| Where | What happens |
| --- | --- |
| Design System › **Tokens › New token** | Name, category and value (with a colour picker for colours) |
| Inspector with nothing selected › **Design tokens ＋** | Quick colour token |
| Design System › **AI Generate Tokens** | Proposals from a brand colour, industry and direction; you pick which to keep |
| Design System › **New System** (starters) | Seed tokens for minimal, enterprise, fintech, Material and other starters |
| Design System › **Import System** | A DTCG 2025.10 token file, a Code Connect file, or React icon components (rendered to SVG and imported as vectors) |
| DTCG JSON import (`importFromDTCG`) | Standard design-token JSON |

Token names are unique. `Brand / Primary`, `brand.primary` and `Brand/Primary`
count as the same name, because DTCG paths use dots. Adding a name that already
exists updates that token instead of creating a duplicate. Importing DTCG JSON
also updates by name.

### Using a token on a layer

There are two kinds of binding:

1. **Paint binding.** A fill, stroke, shadow, gradient stop or text colour has a
   `tokenId` (and `tokenName`) next to its `color`. You create it with Inspector ›
   Fill › ⋯ › **Bind to token**, with the linter's **Bind all**, or with AI
   operations.
2. **Property binding.** `node.tokenBindings[path] = tokenId`, for example
   `style.cornerRadius` or `text.fontFamily`. AI and MCP operations create these.

The layer always stores the resolved value. The canvas draws the colour or number
on the layer and never looks up a token while drawing. When a token's value
changes, `applyTokenToLayers()` writes the new value into every bound paint and
bound property.

### Editing and deleting tokens

* In **Design System › Tokens**, double-click a name or value to edit it, use
  search and the category chips to filter, and see **Used by** (the number of
  bound layer properties).
* Changing a value re-colours bound layers straight away.
* Deleting a token nothing uses asks you to confirm. Deleting a token that is in
  use asks for a replacement token of the same category: bound layers move to the
  replacement and take its value. The registry refuses to delete a used token
  without a replacement.
* Every change, including token edits, is one undo step (⌘Z). It is also saved and
  sent to collaborators, because registry changes run inside an engine transaction.

### Token modes (light and dark)

Inspector › **Design tokens** has a mode switcher (`#docModeSwitcher`), and
**Edit…** opens per-mode values. Switching the mode re-colours layers bound to
tokens, or whose colour equals the token's value in the old mode. A frame can
override the document's mode (`frameModeSelect`). Editing a token's value in the
Studio also updates its value for the active mode.

## Variables

A variable has a name, a type (colour, number, string, boolean, dimension,
timing or easing), a value, scopes and an optional `linkedTokenId`.

* **Linked variables follow their token.** Changing the token updates the
  variable's value.
* **Design System › Variables** lets you create a variable (optionally linked to
  a token), rename it, change its value (unless it is linked), change the linked
  token, search and delete.
* **On a component.** Select a component or instance, then use Inspector ›
  Position › **+ Variable**, **Replace** and **Audit**. These open the
  component-variable dialogs (`ComponentVariableManager`), which attach a
  variable to one of the component's properties and check compatibility.
* Tokens from the original document are also listed as variables
  (`var_<tokenId>`), linked to those tokens.

## Components

### Canvas components (main and instances)

* **Create.** Select a layer and press ⌥⌘K, or use Create Component. The layer
  becomes the main component (`isMainComponent`, `componentId`) and is recorded
  in `doc.components`. With several layers selected, they are wrapped in one
  frame, which becomes the component.
* **Instances.** Inspector › **Create instance**, duplicating a main, or Assets ›
  Insert. Every layer of an instance has `mainNodeId` pointing at its counterpart
  in the main.
* **Sync.** After every edit, undo and redo, `syncComponents()` copies the main's
  properties into its instances. A property changed on the instance is an
  override and is kept. `componentBase` remembers the last copied value, so a
  different value means an override. **Reset overrides** restores the main's
  values, and **Detach instance** turns the instance into plain layers.
* **Variants.** Select several main components and choose **Combine as
  variants**. An instance can then swap variant from the inspector's **Variant**
  menu.
* **Constraints.** Children of frames get Horizontal / Vertical constraints in
  the inspector. Resizing the frame, including **Resize to device**, moves and
  resizes children to match.
* Local components appear in **Assets** (refreshed automatically) and in Design
  System › **Components**.

### Library components

The Assets panel and Design System › Libraries list the components of the design
systems you have chosen for the project. **Insert** places that component's
layers on the canvas, tagged with `metadata.designSystem`, so code export knows
which library component they represent.

## Device frames

The frame tool (F) replaces the inspector with a device list:
* about 40 devices in seven groups (phones, tablets, laptops, desktops, watches,
  TV, social and print);
* search, and portrait, landscape or default orientation;
* a custom width × height.

With nothing selected, the inspector's **Device frame** section adds a frame for
any device. On an empty page, the start panel's **Blank frame** shows the same
catalogue: pick a device type (phones, tablets, laptops, desktops, watches, TV,
social and print), then a device. A selected frame has a **Frame** section that resizes it to a device
(children follow their constraints) and flips its orientation. The catalogue is
in `src/engine/device_presets.js`, and the frame records its device in
`metadata.device`.

## What is checked automatically

`tests/e2e/suites/design_system.mjs` runs in the real app and covers:
* tokens added from the inspector stay in the registry, and undo works;
* editing a token re-colours bound layers, and a used token cannot be deleted
  without a replacement;
* light and dark values survive design-system edits;
* DTCG export then import does not duplicate tokens;
* Studio Tokens: create, edit inline, search, and delete with a replacement;
* Studio Variables: create, search, and linked variables follow their tokens;
* components: one or several layers, instance sync, overrides, reset, undo;
* Assets lists a new component without a refresh;
* the frame tool's device list, and device frames from the canvas panel,
  including resize and rotate;
* the start panel's blank frame: every device type is listed, and a device
  creates a frame of its size.

`tests/test_design_system.js` covers the registry itself in Node: starters,
tiers, scopes, DTCG, styles and publishing.

## Problems found and fixed in this review

| Problem | Effect before | Fix |
| --- | --- | --- |
| Inspector **＋ token** wrote only to `doc.tokens` | The token never reached the Studio, and the next Studio edit deleted it | It goes through the registry |
| Every registry change rebuilt `doc.tokens` from scratch | All light/dark values were wiped (10 of 10 in the test document) | The rebuild keeps extra fields, and the registry reads back from the document |
| Registry changes bypassed the engine | Token, variable and style edits could not be undone and were not sent to collaborators | They run inside `engine.transact`, whose snapshot now includes tokens, token modes and the design system |
| Changing a token's value | Bound layers kept the old colour | `applyTokenToLayers` updates bound paints and properties |
| Deleting a token | The dependency check missed fill, stroke and text bindings, so used tokens were deleted silently | Dependencies include paint bindings; the Studio asks for a replacement |
| DTCG import | Every token was duplicated (22 became 44) | Import updates tokens by name |
| Duplicate token names | Allowed, so binding by name picked the wrong token | Names are unique (upsert) |
| Studio Tokens and Variables views | Read-only: no create or edit, and the variables search did nothing | Kit views (`src/ui/kit/design-system-views.js`) with create, inline edit, search, sort and delete |
| Create component with several layers | Only the first layer became a component | They are wrapped in one component |
| Assets panel | Did not show a new component until something else refreshed it | Refreshes when components change |
| Opening another file | Component-variable dialogs kept editing the previous file | The manager is re-pointed with the other services |
| Nested transactions | `execute()` inside `transact()` added a second undo step | The outer transaction is the single undo step |
| Device frame creation | It failed after creating the frame (`storage.autosave` does not exist; 10 call sites, including the canvas frame tool) | It uses `scheduleAutosave` |

## Compared with the Figma and Sketch model

The design-system guides (tokens, variables and components in Figma and Sketch;
the design-system playbooks) describe the standard model. This table shows
how much of it DesignForge has. **Yes** means it works end to end, **Partly**
means the data exists but the behaviour is incomplete, **No** means it is
missing.

| Guide feature | DesignForge | Where, or what is missing |
| --- | --- | --- |
| Three tiers: primitive, semantic, component | Yes | `TOKEN_TIERS`, `token.tier`, `getTokensByTier()` |
| Token categories (colour, type, spacing, radius, shadow, opacity, motion, grid, z-index…) | Yes | `TOKEN_CATEGORIES` in `types.js`; no *content* (string) category |
| Unique `category / property / variant` names | Yes | Names are normalised and upserted (see *Creating tokens*) |
| Aliasing (semantic → primitive) | Partly | `token.refId` resolves when values are read, but layers bound to an alias do not update when its primitive changes, and no UI creates an alias (see *Known gaps*) |
| Variable types: colour, number, string, boolean | Yes | `VARIABLE_TYPES`, plus dimension, timing and easing |
| Collections | Partly | `collections` exist and group `doc.tokens`; they have no modes of their own |
| Modes (light/dark, set per frame, children inherit) | Partly | Document mode plus a per-frame override; one mode set for the whole file, not one per collection, and no brand or density modes |
| Scopes | Partly | Stored and shown in Studio › Variables; pickers do not filter by them |
| Code syntax (web, iOS, Android names) | Partly | Stored (`setTokenCodeSyntax`) and written to DTCG `$extensions`; not shown in inspect or code export |
| Descriptions | Yes | `token.description`, exported as `$description` |
| Hide from publishing | No | All tokens are published |
| Styles: colour, text, effect, grid | Yes | `STYLE_CATEGORIES`; style properties cannot yet be bound to tokens |
| Raw-value linter ("Check designs") | Yes | `src/engine/linter.js`: unbound colours and off-scale spacing, with **Bind all** |
| DTCG JSON import and export | Yes | `src/engine/design_system/dtcg.js`: DTCG 2025.10, including aliases, `{ value, unit }` dimensions, composite shadows, typography and gradients |
| Main components, instances, overrides, reset, detach | Yes | `src/engine/components.js` |
| Variants (Combine as variants) | Yes | Inspector › **Variant** menu on instances |
| Component properties: boolean, text, instance swap | No | Only the type names exist (`COMPONENT_PROPERTY_TYPES`); nothing uses them |
| Slots | Yes | `components.js` (`convertToSlot`, `insertIntoSlot`, `validateSlot`): a frame in a main component becomes a slot with min / max items, preferred components and a strict mode; instances own their slot content and keep it when the main changes. Inspector › **Slot**, **Components › Convert to Slot** (⇧⌘S) |
| Expose nested instance properties | No | |
| Constraints | Yes | Horizontal / Vertical constraints, used by **Resize to device** |
| Publish a version with a change note | Yes | `publishRelease(versionTag, changeSummary)` |
| Library updates reach existing copies | No | Library components are inserted as plain layers (see *Known gaps*) |
| Code Connect (design component ↔ React component) | Yes | `code_connect.js`: map a component to a source file, import name and prop mapping; shown in the Studio, used by code export and the MCP `get_design_context` tool |
| Grid auto layout (fr / auto / fixed tracks, spans, min/max) | Yes | `src/engine/grid_layout.js`, solved in `layout.js` at render time and compiled to CSS Grid |
| Wrap (horizontal and vertical) and Balance / Pretty text wrap | Yes | `grid_layout.js` (`computeWrapLayout`), `text_wrap.js`; CSS `flex-wrap` and `text-wrap` in code export |
| Markdown Specs beside frames | Yes | `src/engine/specs.js`: a `spec` layer linked to frames, drawn as a card, skipped by code export, read and written by agents |
| Design-to-code MCP tools | Yes | `src/mcp/server/handoff_tools.js`: `get_design_context`, `get_variable_defs` (map or DTCG), `html_to_design`, `get_specs`, `write_spec` |

Prototyping is covered by `src/engine/prototype.js` and
`src/engine/prototyping/schema.js`. It has the guide's main triggers (click,
drag, hover, press, mouse enter and leave, key, after delay) and actions
(navigate, change to, back, scroll to, open, swap and close overlay, set
variable, set variable mode, conditional), plus Instant, Dissolve, Push and Smart
Animate transitions. **Open link** and video actions were not found.

## Known gaps (not changed here)

* **Aliases do not reach layers.** Changing a primitive runs
  `applyTokenToLayers()` for that token only. Layers bound to a semantic token
  that points at it (`refId`) keep the old colour until the semantic token itself
  is edited. The guides' main rule, "re-point semantic tokens, not repaint
  screens", depends on this.
* **No way to create an alias in the Studio.** New token takes only a raw value.
* **Scopes are not enforced.** `getVariablesByScope()` exists but no picker calls
  it, so a spacing variable can be offered for a fill.
* **Component properties are not built.** Boolean, text and instance-swap
  properties exist only as names, so any change to an instance outside a slot is
  either a variant or an override.

* **Two mode systems.** The registry has its own `modes`, `activeMode` and
  `modeOverrides` (the Studio's Dark / Light / Contrast switch), separate from
  `doc.tokenModes`, which is what re-colours layers. They should become one.
* **Variables are not bound to layers.** Layers bind to tokens. MCP's
  `bind_variable` writes a variable id into `tokenBindings`; changing that
  variable does not update the layer.
* **Library components are not instances.** An inserted library component is a set of
  plain layers tagged with its library. Editing the library does not update
  copies already on the canvas.
* **Two kinds of component record.** Canvas components (`doc.components`) and
  registry definitions (`doc.designSystem.components`) are separate lists. The
  Studio's Components view shows both, but they are not linked.
* **Only colour tokens re-colour paints.** Number tokens (spacing, radius) update
  layers only through property bindings (`tokenBindings`).
* The Studio's other views (Overview, Components, Styles, Assets, Libraries,
  Imports, Docs, Versions) are still the older string-template UI; only Tokens and
  Variables use the UI kit.
