/**
 * Loaded by index.html as a module script BEFORE src/app.js.
 *
 * Starts the Theme Engine and interface icons, then exposes the UI kit API
 * as window.DesignForgeUI for the vanilla-JS shell (see src/ui/ui_bridge.js).
 */
import * as api from './index.js';

api.initDesignForgeUI();
window.DesignForgeUI = api;
window.dispatchEvent(new CustomEvent('designforge-ui-ready'));
