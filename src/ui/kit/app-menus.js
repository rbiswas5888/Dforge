/**
 * The app menu bar (File, Edit, View, …): one declarative model rendered by
 * AppMenuBar (classic layout) and the UI3 main menu. Item ids are the
 * command ids src/app.js handles in menuCommands(); runtime state (checked,
 * disabled, label) comes from the menu controller.
 */



export const APP_MENUS = [
  {
    id: 'file', label: 'File', items: [
      { id: 'menuNewProject', label: 'New Project' },
      { id: 'menuOpenProject', label: 'Open Project (.dforge)…' },
      { id: 'menuImportDesign', label: 'Import Design (Sketch, XD, Figma, SVG)…', shortcut: '⇧⌘I' },
      { id: 'menuSaveProject', label: 'Save Project', shortcut: '⌘S' },
      { id: 'menuVersionHistory', label: 'Version History…' },
      { kind: 'divider' },
      { id: 'menuExportReact', label: 'Export to React & TypeScript', shortcut: '⌘⇧E' },
      { id: 'menuExportSvg', label: 'Export Selection as SVG' },
      { id: 'menuExportPng', label: 'Export Selection as PNG' }
    ]
  },
  {
    id: 'edit', label: 'Edit', items: [
      { id: 'menuUndo', label: 'Undo', shortcut: '⌘Z' },
      { id: 'menuRedo', label: 'Redo', shortcut: '⌘⇧Z' },
      { kind: 'divider' },
      { id: 'menuCut', label: 'Cut', shortcut: '⌘X' },
      { id: 'menuCopy', label: 'Copy', shortcut: '⌘C' },
      { id: 'menuPaste', label: 'Paste', shortcut: '⌘V' },
      { id: 'menuDuplicate', label: 'Duplicate', shortcut: '⌘D' },
      { id: 'menuDelete', label: 'Delete', shortcut: '⌫' },
      { id: 'menuSelectAll', label: 'Select All', shortcut: '⌘A' },
      { id: 'menuBulkRename', label: 'Rename Layers…', shortcut: '⌘R' },
      { kind: 'divider' },
      { id: 'menuMissingFonts', label: 'Missing Fonts… (Figma)' }
    ]
  },
  {
    id: 'view', label: 'View', items: [
      { id: 'menuZoomIn', label: 'Zoom In', shortcut: '⌘+' },
      { id: 'menuZoomOut', label: 'Zoom Out', shortcut: '⌘-' },
      { id: 'menuZoomFit', label: 'Zoom to Fit', shortcut: '⇧1' },
      { id: 'menuZoom100', label: 'Zoom to 100%', shortcut: '⌘0' },
      { kind: 'divider' },
      { id: 'menuToggleGrid', label: 'Toggle Grid', shortcut: "⌘'" },
      { id: 'menuToggleRulers', label: 'Toggle Rulers', shortcut: '⇧R' },
      { id: 'menuOutlineView', label: 'Toggle Outline View', shortcut: '⌘Y' },
      { id: 'menuPixelGrid', label: 'Toggle Pixel Grid', shortcut: "⇧'" },
      { id: 'menuToggleLayoutGrids', label: 'Layout Grids', shortcut: '⌃G', checkable: true },
      { kind: 'divider' },
      { id: 'menuToggleUi3', label: 'Use classic layout' }
    ]
  },
  {
    id: 'object', label: 'Object', items: [
      { id: 'menuGroup', label: 'Group Selection', shortcut: '⌘G' },
      { id: 'menuUngroup', label: 'Ungroup', shortcut: '⌘⇧G' },
      { kind: 'divider' },
      { id: 'menuBooleanUnion', label: 'Boolean Union' },
      { id: 'menuBooleanSubtract', label: 'Boolean Subtract' },
      { id: 'menuBooleanIntersect', label: 'Boolean Intersect' },
      { id: 'menuBooleanExclude', label: 'Boolean Exclude' },
      { kind: 'divider' },
      { id: 'menuBringForward', label: 'Bring Forward' },
      { id: 'menuSendBackward', label: 'Send Backward' },
      { id: 'menuBringToFront', label: 'Bring to Front' },
      { id: 'menuSendToBack', label: 'Send to Back' }
    ]
  },
  {
    id: 'arrange', label: 'Arrange', items: [
      { id: 'menuAlignLeft', label: 'Align Left' },
      { id: 'menuAlignCenter', label: 'Align Horizontal Center' },
      { id: 'menuAlignRight', label: 'Align Right' },
      { id: 'menuAlignTop', label: 'Align Top' },
      { id: 'menuAlignMiddle', label: 'Align Vertical Middle' },
      { id: 'menuAlignBottom', label: 'Align Bottom' },
      { kind: 'divider' },
      { id: 'menuDistributeH', label: 'Distribute Horizontally' },
      { id: 'menuDistributeV', label: 'Distribute Vertically' }
    ]
  },
  {
    id: 'components', label: 'Components', items: [
      { id: 'menuCreateComponent', label: 'Create Component', shortcut: '⌥⌘K' },
      { id: 'menuDetachInstance', label: 'Detach Instance' },
      { id: 'menuConvertToSlot', label: 'Convert to Slot / Wrap in New Slot', shortcut: '⇧⌘S' },
      { id: 'menuRemoveSlot', label: 'Remove Slot' },
      { id: 'menuAddSpec', label: 'Add Spec Beside Selection' },
      { id: 'menuResetOverrides', label: 'Reset Overrides' },
      { kind: 'divider' },
      { id: 'menuAddAutoLayout', label: 'Add Auto Layout', shortcut: '⇧A' },
      { id: 'menuRemoveAutoLayout', label: 'Remove Auto Layout', shortcut: '⌥⇧A' }
    ]
  },
  {
    id: 'mcp', label: 'MCP', items: [
      { id: 'menuOpenMcpHub', label: 'MCP Hub & Registry', shortcut: '⌘⌥⇧M' },
      { id: 'menuMcpTools', label: 'Browse Discovered Tools' },
      { id: 'menuMcpPermissions', label: 'Review Approvals & Scopes' },
      { kind: 'divider' },
      { id: 'menuMcpWorkflow', label: 'Run Markdown → React Workflow' }
    ]
  },
  {
    id: 'help', label: 'Help', items: [
      { id: 'menuHelpCenter', label: 'Help Center' },
      { id: 'menuOpenLearn', label: 'Tutorials & Learning Center' },
      { id: 'menuStartTour', label: 'Start Interactive Tour' },
      { kind: 'divider' },
      { id: 'menuShortcuts', label: 'Keyboard Shortcuts', shortcut: '?' },
      { id: 'menuAudit', label: 'Audit Design (WCAG & Spacing)' }
    ]
  }
];
