# DesignForge UI foundation: the vanilla UI kit

The application interface (workspace, settings, menus, dialogs, inspector, Design
System Studio tables) is built with a small, dependency-free kit in `src/ui/kit/`.
There is no UI framework: no React, no MUI, no Emotion. The DesignForge Theme Engine
(`src/theme/*.js`) is the single source of colour, type and shape. The design canvas
(`src/engine/renderer.js`, `src/editor-core/**`) never uses the kit.

## Architecture

```
AppearanceSettings (mode, contrast, preset, custom brand, overrides, icon style)
        │  src/theme/engine.js: persists, follows the OS, previews, notifies
        ▼
Token set  src/theme/tokens.js
  primitive   primitive.color.primary.500 = #6366f1          (palettes.js ramps, or generated from a seed)
  semantic    color.action.primary = {color.brand.primary}   (surfaces, text, borders, interactive, status)
  component   component.button.primary.background = {color.action.primary}
        │
        └─▶ css-bridge.js → <style id="df-theme-engine">  --df-* tokens on body.df-theme
                             + every legacy variable (--bg-app, --brand-accent, --menu-bg …)
                             + body classes theme-axiom-light/dark/high-contrast (read by the canvas renderer)
                                   │
                                   ▼
                     src/styles/df_kit.css maps --df-* to --k-* (declared on body)
```

* **No flash:** the engine caches the generated CSS for both modes in `localStorage`
  (`designforge_theme_boot`). A small inline script in `index.html` applies it before any
  stylesheet or module loads, picking light or dark from the OS in System mode.
* **Shell bridge:** `index.html` loads `src/ui/kit/boot.js` before `src/app.js`. It sets
  `window.DesignForgeUI`. App modules call it through `src/ui/ui_bridge.js`; outside a
  browser every call is a no-op, so the modules still import in the Node test suite.
* **State:** `src/ui/kit/store.js` has topics (`notifyUI(topic)` and `subscribeTopic`) and
  shell values (`setShellValue(key, value)`, which emits `value:<key>`). Views re-render
  synchronously when their topic fires.
* **Ids:** every element id and `data-*` hook the app and the tests use is kept stable
  (for example `#workspaceProjectGrid`, `[data-open-project]`, `#modalExport`).

## Modules

| Module | Provides |
| --- | --- |
| `dom.js` | `h()` element builder, `icon`, `button`, `iconButton`, `field`, `textInput`, `select`, `toggle`, `section`, `tabs` |
| `overlays.js` | `openDialog`, `confirmDialog`, `alertDialog`, `promptDialog`, `choiceDialog`, `formDialog`, `showToast`, `openMenu` (keyboard: arrows, Escape, fly-outs), `closeMenus` |
| `menus.js`, `app-menus.js` | Main menu, menu bar and context menus built from `APP_MENUS` |
| `workspace.js` | Projects, project detail, project settings, recent files; new-project, new-file and file-switcher dialogs |
| `settings.js` | Account, organization, notifications, security & AI, appearance |
| `editor-dialogs.js` | Export, prototype preview, import, command palette, share, mobile preview, bulk rename, linter, spec coverage, Learn, missing fonts |
| `inspector.js` | Right-sidebar Design inspector, driven by `src/ui/inspector_controller.js` |
| `design-system-views.js` | Studio Tokens and Variables tables: search, sort, inline edit, add, delete with replacement |
| `icons.js`, `app-icons.js` | Inline SVG interface icons (`data-icon="Palette"`, or `icon('Palette')`) |

## Extending the inspector

Feature modules add UI through registries instead of patching the DOM:

| Hook | Use |
| --- | --- |
| `registerInspectorSection(slot, id, render)` | A section at `after-layout`, `after-effects`, `after-typography` or `end` |
| `registerFillTypeEditor(type, render)` | Controls for a fill type (pattern, noise, …) |
| `registerStrokeExtra(id, render)` | Extra stroke controls (variable width, brushes) |
| `registerEffectEditor(type, { label, create, render })` | A new effect type (for example progressive blur) |

## Adding an interface icon

Add a path to `APP_ICON_PATHS` in `src/ui/kit/app-icons.js` (24 × 24 view box, the
markup starts with `<path`), or an alias to `APP_ICON_ALIASES`. Then use
`data-icon="Name"` or `icon('Name')`. An unknown name logs `Unknown icon: Name`, and the
e2e suites fail on console errors.

## Checks

* `node tests/test_ui_foundation.js`: tokens, WCAG AA contrast for every preset × mode ×
  contrast, override propagation, engine, icons, kit coverage of every bridge call, no UI
  framework dependencies, canvas independence.
* `tests/e2e/suites/ui_foundation.mjs` and `shell.mjs`: the kit's surfaces in a real browser,
  including WCAG AA contrast and accessible names in light, dark and high contrast.
