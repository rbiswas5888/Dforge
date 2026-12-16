# DesignForge user guide

This guide is also in the app: press `?` or open **Help › Help Center**.

Where keys differ, the Mac key comes first and the Windows / Linux key follows in brackets: `⌘Z` (`Ctrl+Z`).

## Contents

- [Getting started](#getting-started)
- [The editor at a glance](#the-editor-at-a-glance)
- [Canvas and navigation](#canvas-and-navigation)
- [Drawing tools](#drawing-tools)
- [Selecting and arranging](#selecting-and-arranging)
- [Styling layers](#styling-layers)
- [Layout and responsive design](#layout-and-responsive-design)
- [Components and design systems](#components-and-design-systems)
- [Repeat Grid, live data and embeds](#repeat-grid-live-data-and-embeds)
- [Designing with AI](#designing-with-ai)
- [Prototyping](#prototyping)
- [Comments and collaboration](#comments-and-collaboration)
- [Import, export and code](#import-export-and-code)
- [AI agents (MCP)](#ai-agents-mcp)
- [Troubleshooting](#troubleshooting)
- [Keyboard shortcuts](#keyboard-shortcuts)

## Getting started

_Create your first file and learn where your work is kept._

DesignForge is a design editor with an AI designer, interactive prototyping, live collaboration and a React code compiler built in. Everything you draw is real layers you can edit, prototype and turn into code.

### Four ways to begin

An empty page shows a **Start here** panel with four options. It disappears as soon as the page has a layer.

- **Describe it to AI**: type what you want ("a pricing page with three tiers") and the AI designer draws it as editable layers.
- **Snapshot or paste a website**: turn a web page into layers, or paste SVG or HTML copied from a browser, Figma or your code editor.
- **Import a file**: open a Figma, Adobe XD, Sketch or SVG file (`⇧⌘I` (`Ctrl+Alt+Shift+I`)).
- **Blank frame**: start drawing yourself. Press `F` and drag on the canvas.

### Projects and files

- The **workspace** lists your projects and their files. Open a file to edit it; use the tabs at the top to keep several files open.
- Switch between open files quickly with `⌘P` (`Ctrl+P`) (quick file switcher), `Ctrl+Tab` and `Ctrl+⇧Tab` (`Ctrl+Shift+Tab`).
- New tab: `⌥T` (`Alt+T`). Close the active tab: `⌥W` (`Alt+W`). You are asked before unsaved changes are lost.

### Saving your work

- Your work is saved automatically in this browser as you go. If your server has a design files folder, each file is also saved there as a .dforge file; Settings shows where.
- `⌘S` (`Ctrl+S`) saves the project and downloads a `.dforge` file, which you can keep, share or open later with **File › Open Project**.
- **File › Version history…** keeps named versions you can restore at any time.

> **Tip:** New here? **Help › Start Interactive Tour** walks you through the editor in a minute, and **Help › Tutorials & Learning Center** has courses and exercises.

## The editor at a glance

_Panels, toolbar, menus and how to hide them._

| Area | What it does |
|---|---|
| **Left panel** | The file menu and name at the top, then **Layers** (the layer tree), **Assets** (components and media) and **Pages**. |
| **Canvas** | The infinite workspace in the middle. Rulers run along the top and left. |
| **Toolbar** | At the bottom of the canvas: move, hand, frame, shapes, pen, text, comment and the AI designer. The **Dev** switch turns on Dev Mode. |
| **Right panel** | The file's people, **Agents**, **Play** and **Share** at the top, zoom and view controls below, then four tabs: **Design**, **Prototype**, **Inspect** and **Export**. |
| **Main menu** | The DesignForge logo at the top left: File, Edit, View, Object, Arrange, Components, MCP and Help. |

### Working modes

- `⌥1` (`Alt+1`) **Design**: draw and style.
- `⌥2` (`Alt+2`) **Design System**: tokens, components and libraries.
- `⌥3` (`Alt+3`) **Prototype**, `⌥4` (`Alt+4`) **Inspect / Code**, `⌥5` (`Alt+5`) **Export**: switch the right panel.
- `⇧D` (`Shift+D`) **Dev Mode**: measurements, specs and code for developers.

### More room for the canvas

- `⌘\` (`Ctrl+\`) hides every panel. A **Show UI** button stays at the top left of the canvas; click it or press the same keys to bring the panels back.
- Light, dark and high-contrast themes: the theme button in the right panel.
- Prefer the older layout? **View › Use classic layout**.

### Command palette

Press `⌘K` (`Ctrl+K`) (or click **Find anything…**) to search every tool, action, page and layer by name and run it. Many features without a menu item, such as Repeat Grid, embeds, token modes, Remix and Copy as CSS, are here.

## Canvas and navigation

_Pan, zoom, rulers, guides and grids._

| To | Do this |
|---|---|
| Pan | Scroll with a trackpad or wheel, hold `Space` and drag, or use the Hand tool `H`. |
| Zoom | Pinch, or hold `⌘` (`Ctrl`) and scroll. `⌘+` (`Ctrl++`) / `⌘-` (`Ctrl+-`) zoom in and out. |
| See everything | `⇧1` (`Shift+1`) or `⌘⇧0` (`Ctrl+Shift+0`) zooms to fit. |
| Actual size | `⌘0` (`Ctrl+0`) or `⇧0` (`Shift+0`) zooms to 100%. |
| Focus on the selection | `⇧2` (`Shift+2`) zooms to the selected layers. |

### Rulers, guides and grids

- `⇧R` (`Shift+R`) shows or hides rulers. Drag from a ruler to make a guide; drag a guide back onto the ruler to remove it.
- `⇧;` (`Shift+;`) shows or hides guides. `⇧'` (`Shift+'`) toggles the pixel grid when zoomed in.
- `⌃G` (`Ctrl+Shift+4`) shows or hides layout grids on frames. Add them in the **Layout grid** section of the Design tab.
- `⌘Y` (`Ctrl+Y`) switches to outline view: every layer as a thin outline, useful for finding hidden or overlapping layers.

> **Tip:** Lost your design? Press `⇧1` (`Shift+1`) to bring everything into view.

## Drawing tools

_Frames, shapes, pen, pencil, text and more._

| Tool | Key | Use it to |
|---|---|---|
| Move / Select | `V` | Select, move and resize layers. |
| Hand | `H` or hold `Space` | Pan the canvas. |
| Frame | `F` | Make a screen or container. Pick a device size in the Design tab. |
| Section | `⇧S` (`Shift+S`) | Group frames into a labelled area of the canvas. |
| Slice | `S` | Mark a region to export. |
| Rectangle | `R` | Draw rectangles and rounded boxes. |
| Ellipse | `O` | Draw circles and ellipses. |
| Line | `L` | Draw straight lines. |
| Arrow | `⇧L` (`Shift+L`) | Draw lines with an arrowhead. |
| Star, Polygon | toolbar | Draw stars and polygons. |
| Pen | `P` | Draw vector paths point by point; drag while placing a point to make a curve. |
| Pencil | `⇧P` (`Shift+P`) | Draw freehand. |
| Text | `T` | Click to type, or drag to make a fixed-width text box. |
| Shape Builder | `⇧M` (`Shift+M`) | Merge or cut overlapping shapes by dragging across them. |
| Scale | `K` | Resize a layer and everything in it, including text and strokes, in proportion. |
| Comment | `C` | Pin a comment on the canvas. |
| Pick color | `I` | Take a color from the canvas for the selection. |
| Place image | `⌘⇧K` (`Ctrl+Shift+K`) | Insert an image. You can also drag image files onto the canvas or paste them. |
| AI designer | toolbar or `⌘J` (`Ctrl+J`) | Describe what you want and let AI draw it. |

### While drawing

- Hold `⇧` (`Shift`) to draw squares and circles, or to keep lines at 45° angles.
- Hold `⌥` (`Alt`) to draw from the center.
- Press `Esc` to leave a tool and go back to Move.

## Selecting and arranging

_Select, move, resize, align, group and order layers._

### Selecting

- Click a layer to select it. `⇧` (`Shift`)-click adds or removes layers. Drag on empty canvas to select with a box.
- `⌘` (`Ctrl`)-click selects the deepest layer under the pointer, even inside groups and frames.
- `↵` (`Enter`) goes into the selected group or frame; `⇧↵` (`Shift+Enter`) goes back out to the parent.
- `Tab` / `⇧Tab` (`Shift+Tab`) select the next / previous layer at the same level.
- `⌘A` (`Ctrl+A`) selects all. `Esc` steps out to the parent, then deselects.

### Moving and resizing

- Drag to move. The arrow keys nudge by 1 px; with `⇧` (`Shift`), by 10 px.
- `⌥` (`Alt`)-drag a layer to drag out a copy.
- Drag a handle to resize. Hold `⇧` (`Shift`) to keep proportions, `⌥` (`Alt`) to resize from the center.
- Drag just outside a corner to rotate. Hold `⇧` (`Shift`) to snap to 15° steps.
- Pink guides appear when edges and centers line up; hold `⌘` (`Ctrl`) while dragging to ignore them.
- Hold `⌥` (`Alt`) and hover another layer to see the distances between it and the selection.

### Organizing

| Action | Keys |
|---|---|
| Group / ungroup | `⌘G` (`Ctrl+G`) / `⌘⇧G` (`Ctrl+Shift+G`) |
| Wrap in a frame | `⌥⌘G` (`Ctrl+Alt+G`) |
| Bring forward / send backward | `⌘]` (`Ctrl+]`) / `⌘[` (`Ctrl+[`) |
| Bring to front / send to back | `⌥⌘]` (`Ctrl+Shift+]`) / `⌥⌘[` (`Ctrl+Shift+[`) |
| Flip horizontally / vertically | `⇧H` (`Shift+H`) / `⇧V` (`Shift+V`) |
| Hide / show | `⌘⇧H` (`Ctrl+Shift+H`) |
| Lock / unlock | `⌘⇧L` (`Ctrl+Shift+L`) |
| Rename layers (one or many) | `⌘R` (`Ctrl+R`) |
| Duplicate | `⌘D` (`Ctrl+D`) |
| Delete | `⌫` (`Del`) |

Align and distribute from **Arrange** in the main menu, or with the alignment buttons at the top of the Design tab.

### The Layers panel

- Drag layers to reorder them or move them into other frames.
- Double-click a name to rename it.
- `⌘` (`Ctrl`)-click adds a layer to the selection; `⇧` (`Shift`)-click selects a range.
- `⌥` (`Alt`)-click an arrow to expand or collapse everything inside it.
- The eye and lock buttons hide and lock layers.

## Styling layers

_Fills, strokes, effects, text, masks and boolean shapes._

Select a layer and use the **Design** tab on the right. Sections appear for what the layer supports.

- **Appearance**: opacity, corner radius and blend mode. Type a number key to set opacity quickly: `1` is 10%, `5` is 50%, `0` is 100%.
- **Fill** and **Stroke**: colors, gradients and images; click **+** to stack several. Click a swatch to open the color picker.
- **Effects**: drop and inner shadows, blurs, and filters (brightness, contrast, saturation, hue and more). **Noise**, **Texture** and **Progressive blur** (a blur that fades in across the layer or the background behind it) are in the **+ Effect…** menu.
- **Pattern and noise fills**: in the fill type menu, choose **Pattern** for dots, grid, lines, checker, hex or another layer used as a tile, or **Noise** for grain. Size, spacing, scale and rotation are adjustable.
- **Variable-width strokes and brushes**: under a stroke, pick a width profile (taper, bulge, ink). Right-click a layer and choose **Create Stretch Brush** or **Create Scatter Brush** to paint other strokes with it.
- **Text on a path**: in **Text on path** under Typography, choose a circle or any shape or vector layer; set the start offset, alignment and side.
- **Text**: font, size, weight, line height, letter spacing and alignment. **Text wrap** can be **Balance** (even line lengths, for headings) or **Pretty** (no lone last word). Missing fonts are listed under **Edit › Missing Fonts…**, where each can be loaded from this computer (Chrome and Edge ask once for permission), from Google Fonts or from a font file, or replaced.
- **Selection colors**: every color used in the selection, so you can change one everywhere at once.

### Handy shortcuts

- `⌥⌘C` (`Ctrl+Alt+C`) copies a layer's style; `⌥⌘V` (`Ctrl+Alt+V`) pastes it onto other layers.
- `⇧X` (`Shift+X`) swaps fill and stroke.
- `I` picks a color from the canvas.

### Combining shapes

| Operation | Keys |
|---|---|
| Union | `⌥⌘U` (`Alt+Ctrl+U`) |
| Subtract | `⌥⌘S` (`Alt+Ctrl+S`) |
| Intersect | `⌥⌘I` (`Alt+Ctrl+I`) |
| Exclude | `⌥⌘X` (`Alt+Ctrl+X`) |
| Flatten into one path | `⌘E` (`Ctrl+E`) |
| Use the bottom layer as a mask | `Ctrl+⌘M` (`Ctrl+Alt+M`) |

## Layout and responsive design

_Auto layout, constraints, layout grids and breakpoints._

### Auto layout

Auto layout stacks a frame's children in a row or column, like CSS flexbox, and resizes the frame to fit them.

1. Select a frame, or several layers, and press `⇧A` (`Shift+A`).
2. In the **Auto layout** section choose the direction (vertical, horizontal or grid), the gap between items and the padding. The **Wrap** button lets rows or columns flow onto new lines.
3. Set alignment and spacing (packed or space between). Each child can hug its content, fill the space or keep a fixed size.

Remove it with **Components › Remove Auto Layout**.

### Grid auto layout

Choose **Grid** to place children in rows and columns, like CSS Grid. Type the tracks as `1fr 2fr 200px auto` (or just `3` for three equal columns); `minmax(120px, 1fr)` and `repeat(3, 1fr)` work too. Select a child to set its column and row span, its start cell and its alignment in the cell.

### Constraints

For layers in a frame without auto layout, **Constraints** in the Position section decide what happens when the frame is resized: stick to the left, right, both sides or center, or scale.

### Layout grids

Add column, row or square grids to a frame in **Layout grid**. Show or hide them with `⌃G` (`Ctrl+Shift+4`).

### Screen sizes

With nothing selected, the Design tab offers **Responsive artboards**: make desktop (1440), tablet (768) and mobile (375) versions of a design. **Clip content** hides whatever sticks out of a frame.

## Components and design systems

_Components, variants, design tokens, modes and the linter._

### Components

1. Select a layer and press `⌥⌘K` (`Alt+Ctrl+K`) to make it a component.
2. Drag copies (instances) from the **Assets** panel. Changing the main component updates every instance.
3. Change text or colors on one instance as an override. **Components › Reset Overrides** undoes them; **Detach Instance** turns it back into ordinary layers.

Variants and component variables let one component show different states (primary, hover, disabled). In a prototype, **Change Component Variant** switches between them.

### Slots

- A slot is an area inside a component where each instance can hold its own content, such as a card body or a list of menu items.
- Select a frame inside a main component and press `⇧⌘S` (`Shift+Ctrl+S`) (**Components › Convert to Slot**).
- In the slot's **Slot** section, set a minimum and maximum number of items and the preferred components; **Strict** allows only those.
- On an instance, select the slot and use **Insert** to add a preferred component. Content added to a slot is kept when the main component changes.

### Design tokens

- Tokens are named values for colors, spacing, type and radii. They are listed in the Design tab (and in Design System mode, `⌥2` (`Alt+2`)).
- Bind a fill, stroke or text color to a token so it updates when the token changes.
- **Light and dark modes**: give tokens a value per mode, then switch the whole file or a single frame. Use **Edit token modes**, **Switch to Light mode** and **Switch to Dark mode** in the command palette (`⌘K` (`Ctrl+K`)).

### Checking consistency

**Design System Linter** (`⌥L` (`Alt+L`), or the linter button in the right panel) finds colors, sizes and spacing that do not match your tokens and offers to bind them. **Help › Audit Design** checks contrast (WCAG) and spacing.

## Repeat Grid, live data and embeds

_Fill designs with repeated items, real data and media._

### Repeat Grid

1. Select a card, list row or any layer.
2. Run **Make Repeat Grid** from the command palette (`⌘K` (`Ctrl+K`)) or the right-click menu.
3. Drag the grid's edges to add rows and columns, and drag the gaps to change spacing.
4. Style one cell; every cell follows. Drop a list of images or text onto it to vary the content.

### Live data

In the **Live data** section of the Design tab, paste a JSON link and choose which field each text layer shows, so designs use real content. **Refresh all live data** in the command palette reloads it.

### Embeds

Run **Embed media** in the command palette and paste a YouTube, Vimeo, Lottie (.json), Rive (.riv) or video link. Embeds play in prototypes.

## Designing with AI

_Generate screens, whole user journeys, variations and fixes._

### Connect an AI provider

1. Open **Settings › Security & AI**. On a shared server, sign in first.
2. Under **Choose your AI**, find your vendor (OpenAI, Anthropic, Google DeepMind, Meta, Mistral, DeepSeek, xAI) and sign in the way its card offers: **Sign in with Google** for Gemini, **Sign in with GitHub** for GPT, Llama, Mistral, DeepSeek and Grok, or **Sign in with OpenRouter** for every vendor, Claude included.
3. Once a card says **Ready**, press **Use** to switch the AI designer to that vendor's best available model.
4. OpenAI, Anthropic and Cursor have no sign-in for other apps (a ChatGPT or Claude subscription covers their own apps only), so their cards point to GitHub or OpenRouter instead. Cursor's models work inside the Cursor editor only.
5. Under **More ways to connect**: **Ollama** (free, on your computer; found automatically when it runs) or the **built-in** allowance, if your server has one.
6. Already have a key? Open **Advanced** and paste it under **Paste an API key**. Spaces, quotes, `Bearer` and `NAME=` are removed for you, and the key is tested before it is saved.
7. Saved keys are encrypted on the server for your account. The app shows only the first and last characters; use **Test** or **Remove** next to each provider.
8. Under **AI provider and model**, click **Load models** to choose from the models your connection can use.

Without a provider, the AI designer still builds layouts from Markdown specs with its built-in templates.

### Tokens and cost

Under the prompt box, a meter shows about how many tokens your message uses, how much of the model's context window that is, and what the next message may cost. Each reply shows what it used, with a running total for the conversation.

The **Token & cost calculator** compares models side by side for the same text. **Add latest popular models** adds the newest model from each major vendor; the cheapest is marked. Each count says how it was made: **exact** (the provider counted it), **tokenizer** or **estimate**.

### Generate a design

1. Press `⌘J` (`Ctrl+J`) for the quick prompt bar, or open the AI designer from the toolbar.
2. Describe what you want, for example "a login screen with email, password and Google sign-in". Select a frame first to change it instead.
3. Review the preview of the planned changes, then **Apply**. The whole change is one undo step (`⌘Z` (`Ctrl+Z`)).

### Whole user journeys

Ask for a flow, such as "an onboarding flow: welcome, sign up, choose a plan, dashboard". The AI makes one page per screen and wires the buttons together as a prototype, ready to play.

### From a Markdown spec

Switch the AI panel to **Markdown Spec** and paste a product spec. List screens under a `## Screens` heading to get one page per screen. A coverage report shows which requirements were met.

### Work with the AI like a teammate

- **Explore directions**: right-click a design and choose **Explore directions with AI**. The AI makes several restyled copies side by side.
- **Remix**: right-click a layer and choose **Remix** for instant variations, such as a hue shift, an inverted theme, editorial type or rounded and airy.
- **Leave comments for the AI**: pin comments on layers, then run **Let AI address open comments**. It makes the changes, replies in each thread and resolves it. Reopen a thread if you disagree.
- **Tweak one, apply everywhere**: change one layer by hand. The editor offers to make the same change on every similar layer, or run **Apply my last change to similar layers**.

### Bring in existing designs

- **Snapshot from URL** (command palette, or right-click the canvas): opens the page in a real browser on the server, runs its scripts, and copies what it draws as editable frames, text, images and icons. It keeps the page fonts, gradients, borders, shadows and line breaks.
- Video, maps and other embedded pages arrive as pictures. A page with thousands of elements can take up to a minute.
- Without a browser on the server (for example in Docker), the page is copied from its HTML alone and its scripts do not run.
- Paste SVG or HTML copied from a browser, Figma or your code editor; it arrives as layers.

## Prototyping

_Link screens, add animations and play your prototype._

1. Open the **Prototype** tab (`⌥3` (`Alt+3`)).
2. Select the first screen's frame and click **Set as Flow Starting Point**.
3. Select a button or any layer, add an **interaction**, and choose a trigger, an action and its target.
4. Press `⌥⌘P` (`Alt+Ctrl+P`) or the **Play** button to try it.

| Choose | Options |
|---|---|
| Triggers | On click / tap, on drag, while hovering, while pressing, mouse enter / leave / down / up, after delay, key / gamepad, on scroll |
| Actions | Navigate to a frame, open / swap / close an overlay, go back, scroll to an element, open a URL, set a variable or variable mode, if / else, change a component variant |
| Animations | Instant, dissolve, Smart Animate, and move in / move out / push / slide in / slide out in each direction |
| Easing | Ease in, ease out, ease in and out, linear, and gentle, quick, bouncy and slow springs |

- Overlays can be centered, pinned to the top or bottom, or placed where you designed them, with a dimmed or blurred backdrop.
- **Smart Animate** moves layers with the same name smoothly from one screen to the next.
- **Mobile Preview** (in the right panel) shows a QR code: scan it to try the prototype on your phone.

## Comments and collaboration

_Share files, edit together, comment and keep versions._

### Share a file

1. Click **Share** at the top of the right panel.
2. Choose what the link allows: **Editor** (edit), **Reviewer** (view and comment) or **Viewer** (view only).
3. Copy the link and send it. People who open it join the file live: you see their cursors, selections and edits as they happen.

Live collaboration needs the DesignForge server (`npm start`). The browser that first opened a file is its **owner**: only the owner can create share links and review agent changes.

### Comments

- Press `C`, click where the comment belongs, type and send. Nothing is saved until you send the first message.
- Click a pin to open its thread. `↵` (`Enter`) sends a reply; `⇧↵` (`Shift+Enter`) adds a new line.
- **Resolve** closes a thread. Replying to a resolved thread reopens it. The comments list can show resolved threads too.

### Version history

**File › Version history…** lists saved versions. Save the current state with a name, restore an older one, rename or delete versions.

### Undo is personal

`⌘Z` (`Ctrl+Z`) undoes your own changes only, never a teammate's or an AI agent's.

## Import, export and code

_Bring files in, export images, and compile to React._

### Import

- **File › Import Design** (`⇧⌘I` (`Ctrl+Alt+Shift+I`)): Figma, Adobe XD, Sketch and SVG files.
- **File › Open Project**: a DesignForge `.dforge` file.
- Drag images onto the canvas, or paste images, SVG or HTML.
- Drag a Markdown (`.md`) file onto the canvas to place it as a Spec.

### Export images

- In the **Export** tab (`⌥5` (`Alt+5`)), export the selection as PNG, JPG, SVG or PDF.
- **File › Export Selection as SVG / PNG** do the same from the menu.
- Right-click a layer and choose **Copy as** CSS, Tailwind, React (JSX) or SVG, then paste into your code.

### Compile to React

1. Press `⌘⇧E` (`Ctrl+Shift+E`) (or **File › Export to React & TypeScript**).
2. Choose a target: React with TypeScript or JavaScript (Vite), CSS Modules, or Tailwind CSS.
3. Check the live preview and any warnings, then download the project. It runs on its own with `npm install` and `npm run dev`; it does not depend on DesignForge.

Prototype links and interactions become React state and click handlers. Your tokens become a shared tokens file. The **SVG icon components (JSX)** target exports vectors as React icon components.

### Specs

A Spec is a Markdown note that sits beside a frame: requirements, acceptance criteria and to-dos for whoever builds it. Select frames and choose **Components › Add Spec**, or right-click and choose **Add Spec**. Edit the text, status (draft, review, approved) and linked frames in the Design tab. Agents read Specs with the frames they describe.

### Dev Mode

`⇧D` (`Shift+D`) or the **Dev** switch in the toolbar shows measurements, spacing, specs and code for the selected layer, for developers building the design.

## AI agents (MCP)

_Let Claude Code and other agents work on your files, with your review._

AI agents such as Claude Code or Cursor can read and edit your open file through the Model Context Protocol (MCP). You see their changes appear live and stay in control of them.

### Connect an agent on this computer

1. Start DesignForge with `npm start` and open your file.
2. Add DesignForge to your agent as an MCP server at `http://localhost:3001/api/mcp`. For Claude Code: `claude mcp add --transport http designforge http://localhost:3001/api/mcp`.
3. Ask the agent to work on the file, for example "add a settings page that matches the dashboard".

Only programs on this computer can use this address.

### Review what agents do

Click **Agents** at the top of the right panel. A badge shows how many changes are waiting for you.

| Mode | What agents can do |
|---|---|
| **Suggest** | Propose changes. Nothing changes until you approve. |
| **Assisted** (default) | Safe changes apply at once and wait for you to **Keep** or **Revert** them. |
| **Autonomous** | Safe changes apply without review. |

- In every mode, deleting layers and changing tokens wait for your **Approve**.
- **Reject** a proposal with a reason; the agent sees it and can try again.
- **Show** zooms to the layers a change touched. Layers waiting for review have a dashed orange outline on the canvas.
- Agents can never approve their own changes or change the mode.

### Agents on other computers

If your team runs DesignForge on a server with sign-in turned on, agents elsewhere can connect too. In **Agents › Remote connections**, add the people (or organization) allowed to reach this file, and choose whether they can view, edit, or edit and delete. Remove them at any time; it takes effect at once. Server setup: `docs/agent-native/REMOTE_MCP.md`.

### Design to code, and code to design

- `get_design_context` gives an agent code for a frame (React or HTML), with your Code Connect components used in place of generated markup, the variables it uses and the Specs beside it.
- `get_variable_defs` lists the variables a layer uses, or all of them, also as W3C design-token (DTCG) JSON.
- `html_to_design` turns HTML and CSS into editable frames with auto layout.
- `get_specs` and `write_spec` read and update Specs, so an agent can tick off to-dos as it builds.

The **MCP** menu also connects DesignForge to other MCP tools.

## Troubleshooting

_Quick fixes for common problems._

| Problem | Try this |
|---|---|
| I can't see my design | Press `⇧1` (`Shift+1`) to zoom to fit. Check the **Pages** tab: you may be on another page. |
| The panels disappeared | Press `⌘\` (`Ctrl+\`) or click **Show UI** at the top left of the canvas. |
| A layer won't select | It may be locked (the lock icon in Layers), hidden, or inside a group: `⌘` (`Ctrl`)-click goes straight to it. |
| The AI says no provider is connected | Open the AI panel's settings and add a provider, or ask your administrator to add a key on the server. |
| Share links or live editing don't work | They need the DesignForge server. Start it with `npm start`. |
| I can't review agent changes | Only the file's owner can, which is the browser that first opened it. People who joined from a share link see a message instead. |
| A key does nothing | Click on the canvas first. Keys don't work while you are typing in a text field. |
| I undid something I wanted | Redo with `⌘⇧Z` (`Ctrl+Shift+Z`), or restore a saved version from **File › Version history…**. |

## Keyboard shortcuts

Where keys differ, the Mac key comes first and the Windows / Linux key follows in brackets.

### General

| Action | Mac | Windows / Linux |
|---|---|---|
| Command Palette | `⌘K` | `Ctrl+K` |

### Tools

| Action | Mac | Windows / Linux |
|---|---|---|
| Place Image | `⌘⇧K` | `Ctrl+Shift+K` |
| Hand Tool | `H` | `H` |
| Move / Select Tool | `V` | `V` |
| Frame Tool | `F` | `F` |
| Rectangle Tool | `R` | `R` |
| Ellipse Tool | `O` | `O` |
| Text Tool | `T` | `T` |
| Line Tool | `L` | `L` |
| Comment Tool | `C` | `C` |
| Scale Tool | `K` | `K` |
| Pen / Vector Tool | `P` | `P` |
| Shape Builder Tool | `⇧M` | `Shift+M` |
| Section Tool | `⇧S` | `Shift+S` |
| Slice Tool | `S` | `S` |
| Pencil Tool | `⇧P` | `Shift+P` |
| Arrow Tool | `⇧L` | `Shift+L` |
| Pick Color | `I` | `I` |

### Edit

| Action | Mac | Windows / Linux |
|---|---|---|
| Undo | `⌘Z` | `Ctrl+Z` |
| Redo | `⌘⇧Z` | `Ctrl+Shift+Z` |
| Copy | `⌘C` | `Ctrl+C` |
| Cut | `⌘X` | `Ctrl+X` |
| Paste | `⌘V` | `Ctrl+V` |
| Duplicate | `⌘D` | `Ctrl+D` |
| Delete Selected | `⌫ / Del` | `Del / Backspace` |
| Copy Properties | `⌥⌘C` | `Ctrl+Alt+C` |
| Paste Properties | `⌥⌘V` | `Ctrl+Alt+V` |

### Selection

| Action | Mac | Windows / Linux |
|---|---|---|
| Select All | `⌘A` | `Ctrl+A` |

### Navigation

| Action | Mac | Windows / Linux |
|---|---|---|
| Select Next / Previous Layer | `Tab / ⇧Tab` | `Tab / Shift+Tab` |
| Exit Tool / Select Parent / Deselect | `Esc` | `Esc` |
| Drill In / Edit Mode | `↵ (Enter)` | `Enter` |
| Drill Out / Select Parent | `⇧↵ (Shift+Enter)` | `Shift+Enter` |

### View

| Action | Mac | Windows / Linux |
|---|---|---|
| Zoom to 100% | `⇧0` | `Shift+0` |
| Zoom to Selection | `⇧2` | `Shift+2` |
| Zoom In | `⌘+` | `Ctrl++` |
| Zoom Out | `⌘-` | `Ctrl+-` |
| Zoom to Fit | `⌘⇧0` | `Ctrl+Shift+0` |
| Zoom to 100% | `⌘0` | `Ctrl+0` |
| Zoom to Fit | `⇧1` | `Shift+1` |
| Toggle Outline View | `⌘Y` | `Ctrl+Y` |
| Show / Hide Layout Grids | `⌃G` | `Ctrl+Shift+4` |
| Toggle Pixel Grid | `⇧'` | `Shift+'` |
| Toggle Rulers | `⇧R` | `Shift+R` |
| Toggle Guides | `⇧;` | `Shift+;` |
| Hide / Show Panels | `⌘\` | `Ctrl+\` |

### Object

| Action | Mac | Windows / Linux |
|---|---|---|
| Show / Hide Selection | `⌘⇧H` | `Ctrl+Shift+H` |
| Lock / Unlock Selection | `⌘⇧L` | `Ctrl+Shift+L` |
| Frame Selection | `⌥⌘G` | `Ctrl+Alt+G` |
| Boolean Union | `⌥⌘U` | `Alt+Ctrl+U` |
| Boolean Subtract | `⌥⌘S` | `Alt+Ctrl+S` |
| Boolean Intersect | `⌥⌘I` | `Alt+Ctrl+I` |
| Boolean Exclude | `⌥⌘X` | `Alt+Ctrl+X` |
| Flatten Selection | `⌘E` | `Ctrl+E` |
| Set Opacity (1–9 = 10–90%, 0 = 100%) | `0–9` | `0–9` |
| Use as Mask | `Ctrl+⌘M` | `Ctrl+Alt+M` |
| Swap Fill and Stroke | `⇧X` | `Shift+X` |

### Arrange

| Action | Mac | Windows / Linux |
|---|---|---|
| Nudge Selection (⇧ for 10px) | `← ↑ → ↓` | `← ↑ → ↓` |
| Bring to Front | `⌥⌘]` | `Ctrl+Shift+]` |
| Send to Back | `⌥⌘[` | `Ctrl+Shift+[` |
| Bring Forward | `⌘]` | `Ctrl+]` |
| Send Backward | `⌘[` | `Ctrl+[` |
| Group Selection | `⌘G` | `Ctrl+G` |
| Ungroup Selection | `⌘⇧G` | `Ctrl+Shift+G` |
| Flip Horizontal | `⇧H` | `Shift+H` |
| Flip Vertical | `⇧V` | `Shift+V` |

### Layout

| Action | Mac | Windows / Linux |
|---|---|---|
| Add Auto Layout | `⇧A` | `Shift+A` |

### Components

| Action | Mac | Windows / Linux |
|---|---|---|
| Convert to Slot / Wrap in New Slot | `⇧⌘S` | `Shift+Ctrl+S` |
| Create Component | `⌥⌘K` | `Alt+Ctrl+K` |

### Layers

| Action | Mac | Windows / Linux |
|---|---|---|
| Rename Layers | `⌘R` | `Ctrl+R` |

### Prototype

| Action | Mac | Windows / Linux |
|---|---|---|
| Play Prototype | `⌥⌘P` | `Alt+Ctrl+P` |

### Panels

| Action | Mac | Windows / Linux |
|---|---|---|
| Switch to Design | `⌥1` | `Alt+1` |
| Design System & Tokens | `⌥2` | `Alt+2` |
| Switch to Prototype | `⌥3` | `Alt+3` |
| Switch to Inspect | `⌥4` | `Alt+4` |
| Switch to Export | `⌥5` | `Alt+5` |

### Handoff

| Action | Mac | Windows / Linux |
|---|---|---|
| Toggle Dev Mode / Inspection | `⇧D` | `Shift+D` |

### System

| Action | Mac | Windows / Linux |
|---|---|---|
| Design System Linter | `⌥L` | `Alt+L` |
| Open MCP Hub & Registry | `⌘⌥⇧M` | `Ctrl+Alt+Shift+M` |

### Code

| Action | Mac | Windows / Linux |
|---|---|---|
| Export React Code | `⌘⇧E` | `Ctrl+Shift+E` |

### File

| Action | Mac | Windows / Linux |
|---|---|---|
| Save Project | `⌘S` | `Ctrl+S` |
| Import Design (Sketch/Figma/SVG) | `⇧⌘I` | `Ctrl+Alt+Shift+I` |

### Tabs

| Action | Mac | Windows / Linux |
|---|---|---|
| New Document Tab | `⌥T` | `Alt+T` |
| Next Document Tab | `Ctrl+Tab` | `Ctrl+Tab` |
| Previous Document Tab | `Ctrl+⇧Tab` | `Ctrl+Shift+Tab` |
| Close Active Tab | `⌥W` | `Alt+W` |

### Help

| Action | Mac | Windows / Linux |
|---|---|---|
| Keyboard Shortcuts Help | `?` | `?` |

### Mouse and modifier gestures

| To | Do this |
|---|---|
| Pan the canvas | `Space` + drag, or scroll |
| Zoom at the pointer | `⌘` (`Ctrl`) + scroll, or pinch |
| Select the deepest layer | `⌘` (`Ctrl`) + click |
| Add to / remove from the selection | `⇧` (`Shift`) + click |
| Duplicate while dragging | `⌥` (`Alt`) + drag |
| Keep proportions while resizing | `⇧` (`Shift`) + drag a handle |
| Resize from the center | `⌥` (`Alt`) + drag a handle |
| Snap rotation to 15° | `⇧` (`Shift`) + rotate |
| Move without snapping | `⌘` (`Ctrl`) + drag |
| Measure distances | hold `⌥` (`Alt`) and hover a layer |
| Open the quick prompt bar (AI) | `⌘J` (`Ctrl+J`) |
| Switch files | `⌘P` (`Ctrl+P`) |
| Send a comment reply | `↵` (`Enter`) (new line: `⇧↵` (`Shift+Enter`)) |
| Close a dialog or menu | `Esc` |

