/**
 * The DesignForge user guide: one source for the in-app Help Center and the
 * Markdown copy in docs/USER_GUIDE.md.
 *
 * Inline markup in text:
 *   [[⌘Z|Ctrl+Z]]  a key: the Mac form, then Windows/Linux (one form if both match)
 *   **bold**       emphasis on a UI name
 *
 * Blocks: { h } subheading, { p } paragraph, { steps: [] } numbered steps,
 * { list: [] } bullets, { tip } a tip, { table: { head: [], rows: [[]] } }.
 *
 * The full keyboard shortcut list is not written here: the Help Center builds
 * it from the app's shortcut registry, so it always matches what the keys do.
 */

export const HELP_SECTIONS = [
  {
    id: 'start',
    title: 'Getting started',
    icon: 'Rocket',
    summary: 'Create your first file and learn where your work is kept.',
    blocks: [
      { p: 'DesignForge is a design editor with an AI designer, interactive prototyping, live collaboration and a React code compiler built in. Everything you draw is real layers you can edit, prototype and turn into code.' },
      { h: 'Four ways to begin' },
      { p: 'An empty page shows a **Start here** panel with four options. It disappears as soon as the page has a layer.' },
      { list: [
        '**Describe it to AI**: type what you want ("a pricing page with three tiers") and the AI designer draws it as editable layers.',
        '**Snapshot or paste a website**: turn a web page into layers, or paste SVG or HTML copied from a browser, Figma or your code editor.',
        '**Import a file**: open a Figma, Adobe XD, Sketch or SVG file ([[⇧⌘I|Ctrl+Alt+Shift+I]]).',
        '**Blank frame**: start drawing yourself. Press [[F]] and drag on the canvas.'
      ] },
      { h: 'Projects and files' },
      { list: [
        'The **workspace** lists your projects and their files. Open a file to edit it; use the tabs at the top to keep several files open.',
        'Switch between open files quickly with [[⌘P|Ctrl+P]] (quick file switcher), [[Ctrl+Tab]] and [[Ctrl+⇧Tab|Ctrl+Shift+Tab]].',
        'New tab: [[⌥T|Alt+T]]. Close the active tab: [[⌥W|Alt+W]]. You are asked before unsaved changes are lost.'
      ] },
      { h: 'Saving your work' },
      { list: [
        'Your work is saved automatically in this browser as you go. If your server has a design files folder, each file is also saved there as a .dforge file; Settings shows where.',
        '[[⌘S|Ctrl+S]] saves the project and downloads a `.dforge` file, which you can keep, share or open later with **File › Open Project**.',
        '**File › Version history…** keeps named versions you can restore at any time.'
      ] },
      { tip: 'New here? **Help › Start Interactive Tour** walks you through the editor in a minute, and **Help › Tutorials & Learning Center** has courses and exercises.' }
    ]
  },
  {
    id: 'interface',
    title: 'The editor at a glance',
    icon: 'LayoutDashboard',
    summary: 'Panels, toolbar, menus and how to hide them.',
    blocks: [
      { table: { head: ['Area', 'What it does'], rows: [
        ['**Left panel**', 'The file menu and name at the top, then **Layers** (the layer tree), **Assets** (components and media) and **Pages**.'],
        ['**Canvas**', 'The infinite workspace in the middle. Rulers run along the top and left.'],
        ['**Toolbar**', 'At the bottom of the canvas: move, hand, frame, shapes, pen, text, comment and the AI designer. The **Dev** switch turns on Dev Mode.'],
        ['**Right panel**', 'The file\'s people, **Agents**, **Play** and **Share** at the top, zoom and view controls below, then four tabs: **Design**, **Prototype**, **Inspect** and **Export**.'],
        ['**Main menu**', 'The DesignForge logo at the top left: File, Edit, View, Object, Arrange, Components, MCP and Help.']
      ] } },
      { h: 'Working modes' },
      { list: [
        '[[⌥1|Alt+1]] **Design**: draw and style.',
        '[[⌥2|Alt+2]] **Design System**: tokens, components and libraries.',
        '[[⌥3|Alt+3]] **Prototype**, [[⌥4|Alt+4]] **Inspect / Code**, [[⌥5|Alt+5]] **Export**: switch the right panel.',
        '[[⇧D|Shift+D]] **Dev Mode**: measurements, specs and code for developers.'
      ] },
      { h: 'More room for the canvas' },
      { list: [
        '[[⌘\\|Ctrl+\\]] hides every panel. A **Show UI** button stays at the top left of the canvas; click it or press the same keys to bring the panels back.',
        'Light, dark and high-contrast themes: the theme button in the right panel.',
        'Prefer the older layout? **View › Use classic layout**.'
      ] },
      { h: 'Command palette' },
      { p: 'Press [[⌘K|Ctrl+K]] (or click **Find anything…**) to search every tool, action, page and layer by name and run it. Many features without a menu item, such as Repeat Grid, embeds, token modes, Remix and Copy as CSS, are here.' }
    ]
  },
  {
    id: 'canvas',
    title: 'Canvas and navigation',
    icon: 'Move',
    summary: 'Pan, zoom, rulers, guides and grids.',
    blocks: [
      { table: { head: ['To', 'Do this'], rows: [
        ['Pan', 'Scroll with a trackpad or wheel, hold [[Space]] and drag, or use the Hand tool [[H]].'],
        ['Zoom', 'Pinch, or hold [[⌘|Ctrl]] and scroll. [[⌘+|Ctrl++]] / [[⌘-|Ctrl+-]] zoom in and out.'],
        ['See everything', '[[⇧1|Shift+1]] or [[⌘⇧0|Ctrl+Shift+0]] zooms to fit.'],
        ['Actual size', '[[⌘0|Ctrl+0]] or [[⇧0|Shift+0]] zooms to 100%.'],
        ['Focus on the selection', '[[⇧2|Shift+2]] zooms to the selected layers.']
      ] } },
      { h: 'Rulers, guides and grids' },
      { list: [
        '[[⇧R|Shift+R]] shows or hides rulers. Drag from a ruler to make a guide; drag a guide back onto the ruler to remove it.',
        '[[⇧;|Shift+;]] shows or hides guides. [[⇧\'|Shift+\']] toggles the pixel grid when zoomed in.',
        '[[⌃G|Ctrl+Shift+4]] shows or hides layout grids on frames. Add them in the **Layout grid** section of the Design tab.',
        '[[⌘Y|Ctrl+Y]] switches to outline view: every layer as a thin outline, useful for finding hidden or overlapping layers.'
      ] },
      { tip: 'Lost your design? Press [[⇧1|Shift+1]] to bring everything into view.' }
    ]
  },
  {
    id: 'tools',
    title: 'Drawing tools',
    icon: 'PenTool',
    summary: 'Frames, shapes, pen, pencil, text and more.',
    blocks: [
      { table: { head: ['Tool', 'Key', 'Use it to'], rows: [
        ['Move / Select', '[[V]]', 'Select, move and resize layers.'],
        ['Hand', '[[H]] or hold [[Space]]', 'Pan the canvas.'],
        ['Frame', '[[F]]', 'Make a screen or container. Pick a device size in the Design tab.'],
        ['Section', '[[⇧S|Shift+S]]', 'Group frames into a labelled area of the canvas.'],
        ['Slice', '[[S]]', 'Mark a region to export.'],
        ['Rectangle', '[[R]]', 'Draw rectangles and rounded boxes.'],
        ['Ellipse', '[[O]]', 'Draw circles and ellipses.'],
        ['Line', '[[L]]', 'Draw straight lines.'],
        ['Arrow', '[[⇧L|Shift+L]]', 'Draw lines with an arrowhead.'],
        ['Star, Polygon', 'toolbar', 'Draw stars and polygons.'],
        ['Pen', '[[P]]', 'Draw vector paths point by point; drag while placing a point to make a curve.'],
        ['Pencil', '[[⇧P|Shift+P]]', 'Draw freehand.'],
        ['Text', '[[T]]', 'Click to type, or drag to make a fixed-width text box.'],
        ['Shape Builder', '[[⇧M|Shift+M]]', 'Merge or cut overlapping shapes by dragging across them.'],
        ['Scale', '[[K]]', 'Resize a layer and everything in it, including text and strokes, in proportion.'],
        ['Comment', '[[C]]', 'Pin a comment on the canvas.'],
        ['Pick color', '[[I]]', 'Take a color from the canvas for the selection.'],
        ['Place image', '[[⌘⇧K|Ctrl+Shift+K]]', 'Insert an image. You can also drag image files onto the canvas or paste them.'],
        ['AI designer', 'toolbar or [[⌘J|Ctrl+J]]', 'Describe what you want and let AI draw it.']
      ] } },
      { h: 'While drawing' },
      { list: [
        'Hold [[⇧|Shift]] to draw squares and circles, or to keep lines at 45° angles.',
        'Hold [[⌥|Alt]] to draw from the center.',
        'Press [[Esc]] to leave a tool and go back to Move.'
      ] }
    ]
  },
  {
    id: 'select',
    title: 'Selecting and arranging',
    icon: 'MousePointer2',
    summary: 'Select, move, resize, align, group and order layers.',
    blocks: [
      { h: 'Selecting' },
      { list: [
        'Click a layer to select it. [[⇧|Shift]]-click adds or removes layers. Drag on empty canvas to select with a box.',
        '[[⌘|Ctrl]]-click selects the deepest layer under the pointer, even inside groups and frames.',
        '[[↵|Enter]] goes into the selected group or frame; [[⇧↵|Shift+Enter]] goes back out to the parent.',
        '[[Tab]] / [[⇧Tab|Shift+Tab]] select the next / previous layer at the same level.',
        '[[⌘A|Ctrl+A]] selects all. [[Esc]] steps out to the parent, then deselects.'
      ] },
      { h: 'Moving and resizing' },
      { list: [
        'Drag to move. The arrow keys nudge by 1 px; with [[⇧|Shift]], by 10 px.',
        '[[⌥|Alt]]-drag a layer to drag out a copy.',
        'Drag a handle to resize. Hold [[⇧|Shift]] to keep proportions, [[⌥|Alt]] to resize from the center.',
        'Drag just outside a corner to rotate. Hold [[⇧|Shift]] to snap to 15° steps.',
        'Pink guides appear when edges and centers line up; hold [[⌘|Ctrl]] while dragging to ignore them.',
        'Hold [[⌥|Alt]] and hover another layer to see the distances between it and the selection.'
      ] },
      { h: 'Organizing' },
      { table: { head: ['Action', 'Keys'], rows: [
        ['Group / ungroup', '[[⌘G|Ctrl+G]] / [[⌘⇧G|Ctrl+Shift+G]]'],
        ['Wrap in a frame', '[[⌥⌘G|Ctrl+Alt+G]]'],
        ['Bring forward / send backward', '[[⌘]|Ctrl+]]] / [[⌘[|Ctrl+[]]'],
        ['Bring to front / send to back', '[[⌥⌘]|Ctrl+Shift+]]] / [[⌥⌘[|Ctrl+Shift+[]]'],
        ['Flip horizontally / vertically', '[[⇧H|Shift+H]] / [[⇧V|Shift+V]]'],
        ['Hide / show', '[[⌘⇧H|Ctrl+Shift+H]]'],
        ['Lock / unlock', '[[⌘⇧L|Ctrl+Shift+L]]'],
        ['Rename layers (one or many)', '[[⌘R|Ctrl+R]]'],
        ['Duplicate', '[[⌘D|Ctrl+D]]'],
        ['Delete', '[[⌫|Del]]']
      ] } },
      { p: 'Align and distribute from **Arrange** in the main menu, or with the alignment buttons at the top of the Design tab.' },
      { h: 'The Layers panel' },
      { list: [
        'Drag layers to reorder them or move them into other frames.',
        'Double-click a name to rename it.',
        '[[⌘|Ctrl]]-click adds a layer to the selection; [[⇧|Shift]]-click selects a range.',
        '[[⌥|Alt]]-click an arrow to expand or collapse everything inside it.',
        'The eye and lock buttons hide and lock layers.'
      ] }
    ]
  },
  {
    id: 'style',
    title: 'Styling layers',
    icon: 'Palette',
    summary: 'Fills, strokes, effects, text, masks and boolean shapes.',
    blocks: [
      { p: 'Select a layer and use the **Design** tab on the right. Sections appear for what the layer supports.' },
      { list: [
        '**Appearance**: opacity, corner radius and blend mode. Type a number key to set opacity quickly: [[1]] is 10%, [[5]] is 50%, [[0]] is 100%.',
        '**Fill** and **Stroke**: colors, gradients and images; click **+** to stack several. Click a swatch to open the color picker.',
        '**Effects**: drop and inner shadows, blurs, and filters (brightness, contrast, saturation, hue and more). **Noise**, **Texture** and **Progressive blur** (a blur that fades in across the layer or the background behind it) are in the **+ Effect…** menu.',
        '**Pattern and noise fills**: in the fill type menu, choose **Pattern** for dots, grid, lines, checker, hex or another layer used as a tile, or **Noise** for grain. Size, spacing, scale and rotation are adjustable.',
        '**Variable-width strokes and brushes**: under a stroke, pick a width profile (taper, bulge, ink). Right-click a layer and choose **Create Stretch Brush** or **Create Scatter Brush** to paint other strokes with it.',
        '**Text on a path**: in **Text on path** under Typography, choose a circle or any shape or vector layer; set the start offset, alignment and side.',
        '**Text**: font, size, weight, line height, letter spacing and alignment. **Text wrap** can be **Balance** (even line lengths, for headings) or **Pretty** (no lone last word). Missing fonts are listed under **Edit › Missing Fonts…**, where each can be loaded from this computer (Chrome and Edge ask once for permission), from Google Fonts or from a font file, or replaced.',
        '**Selection colors**: every color used in the selection, so you can change one everywhere at once.'
      ] },
      { h: 'Handy shortcuts' },
      { list: [
        '[[⌥⌘C|Ctrl+Alt+C]] copies a layer\'s style; [[⌥⌘V|Ctrl+Alt+V]] pastes it onto other layers.',
        '[[⇧X|Shift+X]] swaps fill and stroke.',
        '[[I]] picks a color from the canvas.'
      ] },
      { h: 'Combining shapes' },
      { table: { head: ['Operation', 'Keys'], rows: [
        ['Union', '[[⌥⌘U|Alt+Ctrl+U]]'],
        ['Subtract', '[[⌥⌘S|Alt+Ctrl+S]]'],
        ['Intersect', '[[⌥⌘I|Alt+Ctrl+I]]'],
        ['Exclude', '[[⌥⌘X|Alt+Ctrl+X]]'],
        ['Flatten into one path', '[[⌘E|Ctrl+E]]'],
        ['Use the bottom layer as a mask', '[[Ctrl+⌘M|Ctrl+Alt+M]]']
      ] } }
    ]
  },
  {
    id: 'layout',
    title: 'Layout and responsive design',
    icon: 'LayoutTemplate',
    summary: 'Auto layout, constraints, layout grids and breakpoints.',
    blocks: [
      { h: 'Auto layout' },
      { p: 'Auto layout stacks a frame\'s children in a row or column, like CSS flexbox, and resizes the frame to fit them.' },
      { steps: [
        'Select a frame, or several layers, and press [[⇧A|Shift+A]].',
        'In the **Auto layout** section choose the direction (vertical, horizontal or grid), the gap between items and the padding. The **Wrap** button lets rows or columns flow onto new lines.',
        'Set alignment and spacing (packed or space between). Each child can hug its content, fill the space or keep a fixed size.'
      ] },
      { p: 'Remove it with **Components › Remove Auto Layout**.' },
      { h: 'Grid auto layout' },
      { p: 'Choose **Grid** to place children in rows and columns, like CSS Grid. Type the tracks as `1fr 2fr 200px auto` (or just `3` for three equal columns); `minmax(120px, 1fr)` and `repeat(3, 1fr)` work too. Select a child to set its column and row span, its start cell and its alignment in the cell.' },
      { h: 'Constraints' },
      { p: 'For layers in a frame without auto layout, **Constraints** in the Position section decide what happens when the frame is resized: stick to the left, right, both sides or center, or scale.' },
      { h: 'Layout grids' },
      { p: 'Add column, row or square grids to a frame in **Layout grid**. Show or hide them with [[⌃G|Ctrl+Shift+4]].' },
      { h: 'Screen sizes' },
      { p: 'With nothing selected, the Design tab offers **Responsive artboards**: make desktop (1440), tablet (768) and mobile (375) versions of a design. **Clip content** hides whatever sticks out of a frame.' }
    ]
  },
  {
    id: 'system',
    title: 'Components and design systems',
    icon: 'Component',
    summary: 'Components, variants, design tokens, modes and the linter.',
    blocks: [
      { h: 'Components' },
      { steps: [
        'Select a layer and press [[⌥⌘K|Alt+Ctrl+K]] to make it a component.',
        'Drag copies (instances) from the **Assets** panel. Changing the main component updates every instance.',
        'Change text or colors on one instance as an override. **Components › Reset Overrides** undoes them; **Detach Instance** turns it back into ordinary layers.'
      ] },
      { p: 'Variants and component variables let one component show different states (primary, hover, disabled). In a prototype, **Change Component Variant** switches between them.' },
      { h: 'Slots' },
      { list: [
        'A slot is an area inside a component where each instance can hold its own content, such as a card body or a list of menu items.',
        'Select a frame inside a main component and press [[⇧⌘S|Shift+Ctrl+S]] (**Components › Convert to Slot**).',
        'In the slot\'s **Slot** section, set a minimum and maximum number of items and the preferred components; **Strict** allows only those.',
        'On an instance, select the slot and use **Insert** to add a preferred component. Content added to a slot is kept when the main component changes.'
      ] },
      { h: 'Design tokens' },
      { list: [
        'Tokens are named values for colors, spacing, type and radii. They are listed in the Design tab (and in Design System mode, [[⌥2|Alt+2]]).',
        'Bind a fill, stroke or text color to a token so it updates when the token changes.',
        '**Light and dark modes**: give tokens a value per mode, then switch the whole file or a single frame. Use **Edit token modes**, **Switch to Light mode** and **Switch to Dark mode** in the command palette ([[⌘K|Ctrl+K]]).'
      ] },
      { h: 'Checking consistency' },
      { p: '**Design System Linter** ([[⌥L|Alt+L]], or the linter button in the right panel) finds colors, sizes and spacing that do not match your tokens and offers to bind them. **Help › Audit Design** checks contrast (WCAG) and spacing.' }
    ]
  },
  {
    id: 'power',
    title: 'Repeat Grid, live data and embeds',
    icon: 'Grid3x3',
    summary: 'Fill designs with repeated items, real data and media.',
    blocks: [
      { h: 'Repeat Grid' },
      { steps: [
        'Select a card, list row or any layer.',
        'Run **Make Repeat Grid** from the command palette ([[⌘K|Ctrl+K]]) or the right-click menu.',
        'Drag the grid\'s edges to add rows and columns, and drag the gaps to change spacing.',
        'Style one cell; every cell follows. Drop a list of images or text onto it to vary the content.'
      ] },
      { h: 'Live data' },
      { p: 'In the **Live data** section of the Design tab, paste a JSON link and choose which field each text layer shows, so designs use real content. **Refresh all live data** in the command palette reloads it.' },
      { h: 'Embeds' },
      { p: 'Run **Embed media** in the command palette and paste a YouTube, Vimeo, Lottie (.json), Rive (.riv) or video link. Embeds play in prototypes.' }
    ]
  },
  {
    id: 'ai',
    title: 'Designing with AI',
    icon: 'Sparkles',
    summary: 'Generate screens, whole user journeys, variations and fixes.',
    blocks: [
      { h: 'Connect an AI provider' },
      { steps: [
        'Open **Settings › Security & AI**. On a shared server, sign in first.',
        'Under **Choose your AI**, find your vendor (OpenAI, Anthropic, Google DeepMind, Meta, Mistral, DeepSeek, xAI) and sign in the way its card offers: **Sign in with Google** for Gemini, **Sign in with GitHub** for GPT, Llama, Mistral, DeepSeek and Grok, or **Sign in with OpenRouter** for every vendor, Claude included.',
        'Once a card says **Ready**, press **Use** to switch the AI designer to that vendor\'s best available model.',
        'OpenAI, Anthropic and Cursor have no sign-in for other apps (a ChatGPT or Claude subscription covers their own apps only), so their cards point to GitHub or OpenRouter instead. Cursor\'s models work inside the Cursor editor only.',
        'Under **More ways to connect**: **Ollama** (free, on your computer; found automatically when it runs) or the **built-in** allowance, if your server has one.',
        'Already have a key? Open **Advanced** and paste it under **Paste an API key**. Spaces, quotes, `Bearer` and `NAME=` are removed for you, and the key is tested before it is saved.',
        'Saved keys are encrypted on the server for your account. The app shows only the first and last characters; use **Test** or **Remove** next to each provider.',
        'Under **AI provider and model**, click **Load models** to choose from the models your connection can use.'
      ] },
      { p: 'Without a provider, the AI designer still builds layouts from Markdown specs with its built-in templates.' },
      { h: 'Tokens and cost' },
      { p: 'Under the prompt box, a meter shows about how many tokens your message uses, how much of the model\'s context window that is, and what the next message may cost. Each reply shows what it used, with a running total for the conversation.' },
      { p: 'The **Token & cost calculator** compares models side by side for the same text. **Add latest popular models** adds the newest model from each major vendor; the cheapest is marked. Each count says how it was made: **exact** (the provider counted it), **tokenizer** or **estimate**.' },
      { h: 'Generate a design' },
      { steps: [
        'Press [[⌘J|Ctrl+J]] for the quick prompt bar, or open the AI designer from the toolbar.',
        'Describe what you want, for example "a login screen with email, password and Google sign-in". Select a frame first to change it instead.',
        'Review the preview of the planned changes, then **Apply**. The whole change is one undo step ([[⌘Z|Ctrl+Z]]).'
      ] },
      { h: 'Whole user journeys' },
      { p: 'Ask for a flow, such as "an onboarding flow: welcome, sign up, choose a plan, dashboard". The AI makes one page per screen and wires the buttons together as a prototype, ready to play.' },
      { h: 'From a Markdown spec' },
      { p: 'Switch the AI panel to **Markdown Spec** and paste a product spec. List screens under a `## Screens` heading to get one page per screen. A coverage report shows which requirements were met.' },
      { h: 'Work with the AI like a teammate' },
      { list: [
        '**Explore directions**: right-click a design and choose **Explore directions with AI**. The AI makes several restyled copies side by side.',
        '**Remix**: right-click a layer and choose **Remix** for instant variations, such as a hue shift, an inverted theme, editorial type or rounded and airy.',
        '**Leave comments for the AI**: pin comments on layers, then run **Let AI address open comments**. It makes the changes, replies in each thread and resolves it. Reopen a thread if you disagree.',
        '**Tweak one, apply everywhere**: change one layer by hand. The editor offers to make the same change on every similar layer, or run **Apply my last change to similar layers**.'
      ] },
      { h: 'Bring in existing designs' },
      { list: [
        '**Snapshot from URL** (command palette, or right-click the canvas): opens the page in a real browser on the server, runs its scripts, and copies what it draws as editable frames, text, images and icons. It keeps the page fonts, gradients, borders, shadows and line breaks.',
        'Video, maps and other embedded pages arrive as pictures. A page with thousands of elements can take up to a minute.',
        'Without a browser on the server (for example in Docker), the page is copied from its HTML alone and its scripts do not run.',
        'Paste SVG or HTML copied from a browser, Figma or your code editor; it arrives as layers.'
      ] }
    ]
  },
  {
    id: 'prototype',
    title: 'Prototyping',
    icon: 'Play',
    summary: 'Link screens, add animations and play your prototype.',
    blocks: [
      { steps: [
        'Open the **Prototype** tab ([[⌥3|Alt+3]]).',
        'Select the first screen\'s frame and click **Set as Flow Starting Point**.',
        'Select a button or any layer, add an **interaction**, and choose a trigger, an action and its target.',
        'Press [[⌥⌘P|Alt+Ctrl+P]] or the **Play** button to try it.'
      ] },
      { table: { head: ['Choose', 'Options'], rows: [
        ['Triggers', 'On click / tap, on drag, while hovering, while pressing, mouse enter / leave / down / up, after delay, key / gamepad, on scroll'],
        ['Actions', 'Navigate to a frame, open / swap / close an overlay, go back, scroll to an element, open a URL, set a variable or variable mode, if / else, change a component variant'],
        ['Animations', 'Instant, dissolve, Smart Animate, and move in / move out / push / slide in / slide out in each direction'],
        ['Easing', 'Ease in, ease out, ease in and out, linear, and gentle, quick, bouncy and slow springs']
      ] } },
      { list: [
        'Overlays can be centered, pinned to the top or bottom, or placed where you designed them, with a dimmed or blurred backdrop.',
        '**Smart Animate** moves layers with the same name smoothly from one screen to the next.',
        '**Mobile Preview** (in the right panel) shows a QR code: scan it to try the prototype on your phone.'
      ] }
    ]
  },
  {
    id: 'collab',
    title: 'Comments and collaboration',
    icon: 'Users',
    summary: 'Share files, edit together, comment and keep versions.',
    blocks: [
      { h: 'Share a file' },
      { steps: [
        'Click **Share** at the top of the right panel.',
        'Choose what the link allows: **Editor** (edit), **Reviewer** (view and comment) or **Viewer** (view only).',
        'Copy the link and send it. People who open it join the file live: you see their cursors, selections and edits as they happen.'
      ] },
      { p: 'Live collaboration needs the DesignForge server (`npm start`). The browser that first opened a file is its **owner**: only the owner can create share links and review agent changes.' },
      { h: 'Comments' },
      { list: [
        'Press [[C]], click where the comment belongs, type and send. Nothing is saved until you send the first message.',
        'Click a pin to open its thread. [[↵|Enter]] sends a reply; [[⇧↵|Shift+Enter]] adds a new line.',
        '**Resolve** closes a thread. Replying to a resolved thread reopens it. The comments list can show resolved threads too.'
      ] },
      { h: 'Version history' },
      { p: '**File › Version history…** lists saved versions. Save the current state with a name, restore an older one, rename or delete versions.' },
      { h: 'Undo is personal' },
      { p: '[[⌘Z|Ctrl+Z]] undoes your own changes only, never a teammate\'s or an AI agent\'s.' }
    ]
  },
  {
    id: 'export',
    title: 'Import, export and code',
    icon: 'Code',
    summary: 'Bring files in, export images, and compile to React.',
    blocks: [
      { h: 'Import' },
      { list: [
        '**File › Import Design** ([[⇧⌘I|Ctrl+Alt+Shift+I]]): Figma, Adobe XD, Sketch and SVG files.',
        '**File › Open Project**: a DesignForge `.dforge` file.',
        'Drag images onto the canvas, or paste images, SVG or HTML.',
        'Drag a Markdown (`.md`) file onto the canvas to place it as a Spec.'
      ] },
      { h: 'Export images' },
      { list: [
        'In the **Export** tab ([[⌥5|Alt+5]]), export the selection as PNG, JPG, SVG or PDF.',
        '**File › Export Selection as SVG / PNG** do the same from the menu.',
        'Right-click a layer and choose **Copy as** CSS, Tailwind, React (JSX) or SVG, then paste into your code.'
      ] },
      { h: 'Compile to React' },
      { steps: [
        'Press [[⌘⇧E|Ctrl+Shift+E]] (or **File › Export to React & TypeScript**).',
        'Choose a target: React with TypeScript or JavaScript (Vite), CSS Modules, or Tailwind CSS.',
        'Check the live preview and any warnings, then download the project. It runs on its own with `npm install` and `npm run dev`; it does not depend on DesignForge.'
      ] },
      { p: 'Prototype links and interactions become React state and click handlers. Your tokens become a shared tokens file. The **SVG icon components (JSX)** target exports vectors as React icon components.' },
      { h: 'Specs' },
      { p: 'A Spec is a Markdown note that sits beside a frame: requirements, acceptance criteria and to-dos for whoever builds it. Select frames and choose **Components › Add Spec**, or right-click and choose **Add Spec**. Edit the text, status (draft, review, approved) and linked frames in the Design tab. Agents read Specs with the frames they describe.' },
      { h: 'Dev Mode' },
      { p: '[[⇧D|Shift+D]] or the **Dev** switch in the toolbar shows measurements, spacing, specs and code for the selected layer, for developers building the design.' }
    ]
  },
  {
    id: 'agents',
    title: 'AI agents (MCP)',
    icon: 'Bot',
    summary: 'Let Claude Code and other agents work on your files, with your review.',
    blocks: [
      { p: 'AI agents such as Claude Code or Cursor can read and edit your open file through the Model Context Protocol (MCP). You see their changes appear live and stay in control of them.' },
      { h: 'Connect an agent on this computer' },
      { steps: [
        'Start DesignForge with `npm start` and open your file.',
        'Add DesignForge to your agent as an MCP server at `http://localhost:3001/api/mcp`. For Claude Code: `claude mcp add --transport http designforge http://localhost:3001/api/mcp`.',
        'Ask the agent to work on the file, for example "add a settings page that matches the dashboard".'
      ] },
      { p: 'Only programs on this computer can use this address.' },
      { h: 'Review what agents do' },
      { p: 'Click **Agents** at the top of the right panel. A badge shows how many changes are waiting for you.' },
      { table: { head: ['Mode', 'What agents can do'], rows: [
        ['**Suggest**', 'Propose changes. Nothing changes until you approve.'],
        ['**Assisted** (default)', 'Safe changes apply at once and wait for you to **Keep** or **Revert** them.'],
        ['**Autonomous**', 'Safe changes apply without review.']
      ] } },
      { list: [
        'In every mode, deleting layers and changing tokens wait for your **Approve**.',
        '**Reject** a proposal with a reason; the agent sees it and can try again.',
        '**Show** zooms to the layers a change touched. Layers waiting for review have a dashed orange outline on the canvas.',
        'Agents can never approve their own changes or change the mode.'
      ] },
      { h: 'Agents on other computers' },
      { p: 'If your team runs DesignForge on a server with sign-in turned on, agents elsewhere can connect too. In **Agents › Remote connections**, add the people (or organization) allowed to reach this file, and choose whether they can view, edit, or edit and delete. Remove them at any time; it takes effect at once. Server setup: `docs/agent-native/REMOTE_MCP.md`.' },
      { h: 'Design to code, and code to design' },
      { list: [
        '`get_design_context` gives an agent code for a frame (React or HTML), with your Code Connect components used in place of generated markup, the variables it uses and the Specs beside it.',
        '`get_variable_defs` lists the variables a layer uses, or all of them, also as W3C design-token (DTCG) JSON.',
        '`html_to_design` turns HTML and CSS into editable frames with auto layout.',
        '`get_specs` and `write_spec` read and update Specs, so an agent can tick off to-dos as it builds.'
      ] },
      { p: 'The **MCP** menu also connects DesignForge to other MCP tools.' }
    ]
  },
  {
    id: 'trouble',
    title: 'Troubleshooting',
    icon: 'LifeBuoy',
    summary: 'Quick fixes for common problems.',
    blocks: [
      { table: { head: ['Problem', 'Try this'], rows: [
        ['I can\'t see my design', 'Press [[⇧1|Shift+1]] to zoom to fit. Check the **Pages** tab: you may be on another page.'],
        ['The panels disappeared', 'Press [[⌘\\|Ctrl+\\]] or click **Show UI** at the top left of the canvas.'],
        ['A layer won\'t select', 'It may be locked (the lock icon in Layers), hidden, or inside a group: [[⌘|Ctrl]]-click goes straight to it.'],
        ['The AI says no provider is connected', 'Open the AI panel\'s settings and add a provider, or ask your administrator to add a key on the server.'],
        ['Share links or live editing don\'t work', 'They need the DesignForge server. Start it with `npm start`.'],
        ['I can\'t review agent changes', 'Only the file\'s owner can, which is the browser that first opened it. People who joined from a share link see a message instead.'],
        ['A key does nothing', 'Click on the canvas first. Keys don\'t work while you are typing in a text field.'],
        ['I undid something I wanted', 'Redo with [[⌘⇧Z|Ctrl+Shift+Z]], or restore a saved version from **File › Version history…**.']
      ] } }
    ]
  }
];

/** Gestures that are not single shortcuts, for the shortcuts page. */
export const GESTURES = [
  ['Pan the canvas', '[[Space]] + drag, or scroll'],
  ['Zoom at the pointer', '[[⌘|Ctrl]] + scroll, or pinch'],
  ['Select the deepest layer', '[[⌘|Ctrl]] + click'],
  ['Add to / remove from the selection', '[[⇧|Shift]] + click'],
  ['Duplicate while dragging', '[[⌥|Alt]] + drag'],
  ['Keep proportions while resizing', '[[⇧|Shift]] + drag a handle'],
  ['Resize from the center', '[[⌥|Alt]] + drag a handle'],
  ['Snap rotation to 15°', '[[⇧|Shift]] + rotate'],
  ['Move without snapping', '[[⌘|Ctrl]] + drag'],
  ['Measure distances', 'hold [[⌥|Alt]] and hover a layer'],
  ['Open the quick prompt bar (AI)', '[[⌘J|Ctrl+J]]'],
  ['Switch files', '[[⌘P|Ctrl+P]]'],
  ['Send a comment reply', '[[↵|Enter]] (new line: [[⇧↵|Shift+Enter]])'],
  ['Close a dialog or menu', '[[Esc]]']
];

/** Shortcut categories in reading order; others follow. */
export const CATEGORY_ORDER = ['General', 'Tools', 'Edit', 'Selection', 'Navigation', 'View', 'Object', 'Arrange', 'Layout', 'Components', 'Layers', 'Prototype', 'Panels', 'Handoff', 'System', 'Code', 'File', 'Tabs', 'Help'];

// ------------------------------------------------------------------ rendering

const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Splits "[[⌘Z|Ctrl+Z]]" into the form for this platform. */
export function keyFor(spec, mac) {
  const [m, w] = splitKey(spec);
  return mac || w === undefined ? m : w;
}

/** "⌘Z|Ctrl+Z" → ['⌘Z', 'Ctrl+Z']; "V" → ['V', undefined]. */
function splitKey(spec) {
  const i = spec.indexOf('|');
  return i === -1 ? [spec, undefined] : [spec.slice(0, i), spec.slice(i + 1)];
}

const KEY = /\[\[(.+?)\]\](?!\])/g;

/** Inline markup to HTML for this platform. */
export function inlineHtml(text, mac) {
  return escapeHtml(text)
    .replace(KEY, (_, spec) => `<kbd>${keyFor(spec, mac)}</kbd>`)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
}

/** Inline markup to Markdown, with both platforms' keys. */
export function inlineMarkdown(text) {
  // Pipes are escaped for Markdown tables.
  return String(text).replace(KEY, (_, spec) => {
    const [m, w] = splitKey(spec);
    const code = k => '`' + k.replace(/`/g, "'") + '`';
    return w === undefined || w === m ? code(m) : `${code(m)} (${code(w)})`;
  }).replace(/\|/g, '\\|');
}

export function blockHtml(block, mac) {
  if (block.h) return `<h3>${inlineHtml(block.h, mac)}</h3>`;
  if (block.p) return `<p>${inlineHtml(block.p, mac)}</p>`;
  if (block.tip) return `<p class="help-tip"><strong>Tip:</strong> ${inlineHtml(block.tip, mac)}</p>`;
  if (block.steps) return `<ol>${block.steps.map(s => `<li>${inlineHtml(s, mac)}</li>`).join('')}</ol>`;
  if (block.list) return `<ul>${block.list.map(s => `<li>${inlineHtml(s, mac)}</li>`).join('')}</ul>`;
  if (block.table) {
    return `<table><thead><tr>${block.table.head.map(h => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead><tbody>${block.table.rows.map(r => `<tr>${r.map(c => `<td>${inlineHtml(c, mac)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  }
  return '';
}

/** Plain text of a section, for search. */
export function sectionText(section) {
  const parts = [section.title, section.summary];
  for (const b of section.blocks) {
    if (b.h) parts.push(b.h);
    if (b.p) parts.push(b.p);
    if (b.tip) parts.push(b.tip);
    if (b.steps) parts.push(...b.steps);
    if (b.list) parts.push(...b.list);
    if (b.table) parts.push(...b.table.head, ...b.table.rows.flat());
  }
  return parts.join(' ').replace(KEY, (_, spec) => spec.replace('|', ' ')).replace(/\*\*/g, '');
}

/**
 * The whole guide as Markdown.
 * @param {{ name: string, category: string, mac: string, win: string }[]} shortcuts from the app's registry
 */
export function guideMarkdown(shortcuts) {
  const out = ['# DesignForge user guide', '', 'This guide is also in the app: press `?` or open **Help › Help Center**.', '', 'Where keys differ, the Mac key comes first and the Windows / Linux key follows in brackets: `⌘Z` (`Ctrl+Z`).', '', '## Contents', ''];
  for (const s of HELP_SECTIONS) out.push(`- [${s.title}](#${slug(s.title)})`);
  out.push('- [Keyboard shortcuts](#keyboard-shortcuts)', '');
  for (const s of HELP_SECTIONS) {
    out.push(`## ${s.title}`, '', `_${s.summary}_`, '');
    for (const b of s.blocks) {
      if (b.h) out.push(`### ${inlineMarkdown(b.h)}`, '');
      if (b.p) out.push(inlineMarkdown(b.p), '');
      if (b.tip) out.push(`> **Tip:** ${inlineMarkdown(b.tip)}`, '');
      if (b.steps) out.push(...b.steps.map((x, i) => `${i + 1}. ${inlineMarkdown(x)}`), '');
      if (b.list) out.push(...b.list.map(x => `- ${inlineMarkdown(x)}`), '');
      if (b.table) {
        out.push(`| ${b.table.head.join(' | ')} |`, `|${b.table.head.map(() => '---').join('|')}|`);
        out.push(...b.table.rows.map(r => `| ${r.map(inlineMarkdown).join(' | ')} |`), '');
      }
    }
  }
  out.push('## Keyboard shortcuts', '', 'Where keys differ, the Mac key comes first and the Windows / Linux key follows in brackets.', '');
  for (const [cat, items] of groupShortcuts(shortcuts)) {
    out.push(`### ${cat}`, '', '| Action | Mac | Windows / Linux |', '|---|---|---|');
    out.push(...items.map(i => `| ${i.name} | \`${i.mac}\` | \`${i.win}\` |`), '');
  }
  out.push('### Mouse and modifier gestures', '', '| To | Do this |', '|---|---|');
  out.push(...GESTURES.map(([a, b]) => `| ${a} | ${inlineMarkdown(b)} |`), '');
  return out.join('\n');
}

export function groupShortcuts(shortcuts) {
  const groups = new Map();
  for (const sc of shortcuts) {
    const cat = sc.category || 'Other';
    if (!groups.has(cat)) groups.set(cat, []);
    groups.get(cat).push(sc);
  }
  const rank = c => { const i = CATEGORY_ORDER.indexOf(c); return i === -1 ? 999 : i; };
  return [...groups.entries()].sort((a, b) => rank(a[0]) - rank(b[0]));
}

const slug = s => s.toLowerCase().replace(/[^a-z0-9 -]/g, '').trim().replace(/\s+/g, '-');
