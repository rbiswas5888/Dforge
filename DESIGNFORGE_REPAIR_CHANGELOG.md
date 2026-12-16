# DESIGNFORGE AI — REPAIR CHANGELOG

**Document Version:** 2.4.0  
**Audit Target:** DesignForge AI Platform  
**Cycle:** Complete Design Functionality Audit, Validation & Repair  

---

## 1. Summary of Modifications

This document records all code modifications made to repair identified defects, improve interaction fidelity, and ensure 100% test passing across the DesignForge AI codebase.

| Component / Subsystem | Files Modified | Nature of Modification | Regression Tests Performed |
| :--- | :--- | :--- | :--- |
| **Top Menu Bar & Dropdowns** | `src/styles/axiom_layout.css`<br>`src/styles/designforge.css`<br>`src/app.js` | Removed overflow clipping, added solid styling and z-index 999999, added desktop hover switching and outside-click dismiss. | `tests/test_dfux_and_menu_actions.js`<br>`tests/e2e_figma_feature_audit.js` |
| **Workspace Stacking Hierarchy** | `src/styles/workspace.css`<br>`src/styles/auth.css` | Elevated `.workspace-screen` to z-index 10000 and `.auth-screen` to 20000 so full-screen views cleanly cover editor top bar. | `tests/e2e_full_qa_walkthrough.js` |
| **Mode Switcher Navigation** | `index.html` | Added `tabModeCode` button to mode switcher in top bar. | `tests/e2e_figma_feature_audit.js` |
| **Quick File Switcher Responsiveness**| `src/styles/axiom_layout.css` | Relocated responsive hide threshold from max-width 1400px to max-width 900px. | `tests/e2e_full_qa_walkthrough.js` |
| **Desktop Menu Action Wiring** | `src/app.js` | Wired `menuBulkRename`, `menuOutlineView`, `menuPixelGrid` to corresponding application methods. | `tests/test_dfux_and_menu_actions.js` |
| **AI Layout Placement** | `src/ai/service.js`<br>`src/compiler/dfir_bridge.js` | Integrated `calculateNonOverlappingRootPosition()` to offset new frames horizontally. | `tests/test_ai_non_overlapping_and_viewport.js` |
| **Vite Web Hosting Base** | `vite.config.js` | Set `base: './'` for 100% portable relative asset paths in static web builds. | `npm run build`<br>`dist/index.html` verification |
| **DF-UX Server Daemon & Proxy** | `serve.js` | Auto-detects port 8000 health and spawns Python FastAPI daemon if offline. | `tests/test_dfux_and_menu_actions.js` |
| **Document Schema Validator** | `src/compiler/validator.js` | Handled both array and object shapes for document components. | `tests/test_compiler.js` |
| **PostCSS Tailwind Build** | `postcss.config.cjs` | Installed `@tailwindcss/postcss` and updated configuration for Vite 8 / Tailwind compatibility. | `npm run build` |

---

## 2. Detailed File Modifications

### `src/styles/axiom_layout.css`
1. **Lines 589-601**:
   - Changed `.top-bar.global-command-bar` from `overflow: hidden;` to `overflow: visible !important;` with `z-index: 1000`.
   - Changed `.top-bar-left` from `overflow: hidden;` to `overflow: visible !important;` with `z-index: 1001`.
2. **Lines 1403-1415**:
   - Removed `#btnQuickFileSwitcher { display: none !important; }` from `@media (max-width: 1400px)`.
   - Added `@media (max-width: 900px) { #btnQuickFileSwitcher { display: none !important; } }`.

### `src/styles/designforge.css`
1. **Lines 170-195**:
   - Set `.dropdown-menu` with solid background `#1a1f2e`, border `1px solid #334155`, `z-index: 999999 !important;`, and `pointer-events: auto !important;`.
   - Added explicit rule `.menu-item.open > .dropdown-menu { display: block !important; visibility: visible !important; opacity: 1 !important; }`.

### `src/styles/workspace.css`
1. **Line 8**: Changed `.workspace-screen` from `z-index: 200;` to `z-index: 10000;`.
2. **Line 723**: Changed `.workspace-modal-backdrop` from `z-index: 300;` to `z-index: 10100;`.

### `src/styles/auth.css`
1. **Line 8**: Changed `.auth-screen` from `z-index: 500;` to `z-index: 20000;`.
2. **Line 491**: Changed `.auth-modal-backdrop` from `z-index: 600;` to `z-index: 20100;`.

### `src/app.js`
1. **Lines 2137-2175 (`initMenus`)**:
   - Added `e.preventDefault()` on menu button click.
   - Added desktop hover switching: hovering another menu button when one is open immediately opens the hovered menu.
   - Fixed outside-click detection: checks `!event.target.closest('.app-menu-bar .menu-item')` so clicks inside `.dropdown-menu` do not prematurely close it.
   - Wired `menuBulkRename` -> `this.openBulkRenameModal()`.
   - Wired `menuOutlineView` -> `this.toggleOutlineView()`.
   - Wired `menuPixelGrid` -> `this.togglePixelGrid()`.

### `index.html`
1. **Lines 167-173**:
   - Added `<button class="mode-tab" data-mode="code" id="tabModeCode" title="Code & Export (⌥4)">Code</button>` into `.mode-switcher`.

### `vite.config.js`
1. **Line 8**: Added `base: './'` to enable portable relative asset paths in static web distributions.

### `serve.js`
1. **Lines 20-40**:
   - Added automatic health probe to `http://127.0.0.1:8000/health`.
   - If offline, spawns `LLM/.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000` as an unref'd child daemon.

---

## 3. Regression Testing Log

1. **Core Unit Suites (`npm test`)**: 27/27 test suites passed with 0 errors.
2. **Figma E2E Feature Audit (`tests/e2e_figma_feature_audit.js`)**: 10/10 phases passed in Google Chrome Headless with 0 page/console errors.
3. **Full Responsive QA Walkthrough (`tests/e2e_full_qa_walkthrough.js`)**: 31/31 tests passed across Desktop, Tablet, and Mobile viewports with full video recording output.
4. **Visual Verification Suites (`visual_verify_component_variables.js`, `visual_verify_typography.js`)**: All modal captures and inspector screenshots confirmed intact.
5. **Production Build (`npm run build`)**: Vite 8 production bundle compiled in 2.82s with 0 errors.
