/**
 * Test Suite: Desktop Menu Bar Actions
 */

import { describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

describe('Top Desktop Menu Bar & Actions Completeness', () => {
  it('verifies all required menu IDs are defined in the menu model', () => {
    // The menu bar is the UI kit; its items are declared in app-menus.js.
    const html = fs.readFileSync(path.join(rootDir, 'src/ui/kit/app-menus.js'), 'utf-8');

    const expectedMenuIds = [
      // File
      'menuNewProject', 'menuOpenProject', 'menuImportDesign', 'menuSaveProject', 'menuExportReact', 'menuExportSvg', 'menuExportPng',
      // Edit
      'menuUndo', 'menuRedo', 'menuCut', 'menuCopy', 'menuPaste', 'menuDuplicate', 'menuDelete', 'menuSelectAll', 'menuBulkRename', 'menuMissingFonts',
      // View
      'menuZoomIn', 'menuZoomOut', 'menuZoomFit', 'menuZoom100', 'menuToggleGrid', 'menuToggleRulers', 'menuOutlineView', 'menuPixelGrid',
      // Object
      'menuGroup', 'menuUngroup', 'menuBooleanUnion', 'menuBooleanSubtract', 'menuBooleanIntersect', 'menuBooleanExclude', 'menuBringForward', 'menuSendBackward', 'menuBringToFront', 'menuSendToBack',
      // Arrange
      'menuAlignLeft', 'menuAlignCenter', 'menuAlignRight', 'menuAlignTop', 'menuAlignMiddle', 'menuAlignBottom', 'menuDistributeH', 'menuDistributeV',
      // Components
      'menuCreateComponent', 'menuDetachInstance', 'menuConvertToSlot', 'menuRemoveSlot', 'menuAddSpec', 'menuResetOverrides', 'menuAddAutoLayout', 'menuRemoveAutoLayout',
      // MCP
      'menuOpenMcpHub', 'menuMcpTools', 'menuMcpPermissions', 'menuMcpWorkflow',
      // Help
      'menuOpenLearn', 'menuStartTour', 'menuShortcuts', 'menuAudit'
    ];

    for (const menuId of expectedMenuIds) {
      assert.ok(html.includes(`id: '${menuId}'`), `Missing menu ID in app-menus.ts: ${menuId}`);
    }
  });

  it('verifies all menu actions are wired to handlers in app.js', () => {
    const appJs = fs.readFileSync(path.join(rootDir, 'src', 'app.js'), 'utf-8');

    const expectedWiredIds = [
      'menuNewProject', 'menuOpenProject', 'menuImportDesign', 'menuSaveProject', 'menuExportReact', 'menuExportSvg', 'menuExportPng',
      'menuUndo', 'menuRedo', 'menuCut', 'menuCopy', 'menuPaste', 'menuDuplicate', 'menuDelete', 'menuSelectAll', 'menuBulkRename', 'menuMissingFonts',
      'menuZoomIn', 'menuZoomOut', 'menuZoomFit', 'menuZoom100', 'menuToggleGrid', 'menuToggleRulers', 'menuOutlineView', 'menuPixelGrid',
      'menuGroup', 'menuUngroup', 'menuBooleanUnion', 'menuBooleanSubtract', 'menuBooleanIntersect', 'menuBooleanExclude', 'menuBringForward', 'menuSendBackward', 'menuBringToFront', 'menuSendToBack',
      'menuAlignLeft', 'menuAlignCenter', 'menuAlignRight', 'menuAlignTop', 'menuAlignMiddle', 'menuAlignBottom', 'menuDistributeH', 'menuDistributeV',
      'menuCreateComponent', 'menuDetachInstance', 'menuConvertToSlot', 'menuRemoveSlot', 'menuAddSpec', 'menuResetOverrides', 'menuAddAutoLayout', 'menuRemoveAutoLayout',
      'menuOpenMcpHub', 'menuMcpTools', 'menuMcpPermissions', 'menuMcpWorkflow',
      'menuOpenLearn', 'menuStartTour', 'menuShortcuts', 'menuAudit'
    ];

    for (const id of expectedWiredIds) {
      assert.ok(appJs.includes(`'${id}'`) || appJs.includes(`"${id}"`), `Menu ID not wired in app.js: ${id}`);
    }
  });
});

