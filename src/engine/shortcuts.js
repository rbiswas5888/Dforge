/**
 * DesignForge AI - Cross-Platform Keyboard Shortcut Engine
 * Unified command dispatch for macOS (⌘, ⌥) and Windows/Linux (Ctrl, Alt)
 */

export const isMac = typeof navigator !== 'undefined' && /Mac|iPod|iPhone|iPad/.test(navigator.platform);

/** Modifiers a shortcut's display string declares, e.g. '⌥⌘K' or 'Ctrl+Shift+Z'. */
export function declaredModifiers(label = '') {
  return {
    meta: label.includes('⌘'),
    ctrl: /Ctrl|⌃/.test(label),
    alt: /⌥|Alt/.test(label),
    shift: /⇧|Shift/.test(label)
  };
}

const CODE_KEYS = { BracketRight: [']', '}'], BracketLeft: ['[', '{'], Backslash: ['\\', '|'], Equal: ['=', '+'], Minus: ['-', '_'], Quote: ["'", '"'], Semicolon: [';', ':'] };

/**
 * On a Mac, Option changes the typed character (⌥L types ¬), so with Option
 * held the key is read from the physical key instead.
 */
export function normalizeKeyEvent(e) {
  let key = e.key;
  if (e.altKey && e.code) {
    if (/^Key[A-Z]$/.test(e.code)) key = e.shiftKey ? e.code.slice(3) : e.code.slice(3).toLowerCase();
    else if (/^Digit\d$/.test(e.code)) key = e.code.slice(5);
    else if (CODE_KEYS[e.code]) key = CODE_KEYS[e.code][e.shiftKey ? 1 : 0];
  }
  return {
    key, code: e.code, metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey,
    target: e.target, repeat: e.repeat, original: e,
    preventDefault: () => e.preventDefault(), stopPropagation: () => e.stopPropagation()
  };
}

/**
 * The shortcut a key press runs: among those whose test matches, the one that
 * declares exactly the modifiers held wins, so ⌥⌘S is Subtract, not Save.
 */
export function resolveShortcut(shortcuts, event, mac = isMac) {
  const candidates = shortcuts.filter(sc => { try { return sc.match(event); } catch { return false; } });
  if (candidates.length < 2) return candidates[0] || null;
  const exact = candidates.find(sc => {
    const m = declaredModifiers(mac ? sc.macKey : sc.winKey);
    return m.meta === Boolean(event.metaKey) && m.ctrl === Boolean(event.ctrlKey) &&
      m.alt === Boolean(event.altKey) && m.shift === Boolean(event.shiftKey);
  });
  return exact || candidates[0];
}

export class ShortcutRegistry {
  constructor(appController) {
    this.app = appController;
    this.shortcuts = [];
    this.isSpacePressed = false;
    this.initDefaultShortcuts();
    this.registerDrawingShortcuts();
    this.bindGlobalListener();
  }

  register(shortcut) {
    // shortcut: { id, name, category, macKey, winKey, handler }
    this.shortcuts.push(shortcut);
  }

  initDefaultShortcuts() {
    this.register({
      id: 'undo',
      name: 'Undo',
      category: 'Edit',
      macKey: '⌘Z',
      winKey: 'Ctrl+Z',
      match: (e) => (isMac ? e.metaKey : e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z',
      handler: () => this.app.undo()
    });

    this.register({
      id: 'redo',
      name: 'Redo',
      category: 'Edit',
      macKey: '⌘⇧Z',
      winKey: 'Ctrl+Shift+Z',
      match: (e) => ((isMac ? e.metaKey : e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'z') ||
                    ((isMac ? e.metaKey : e.ctrlKey) && e.key.toLowerCase() === 'y'),
      handler: () => this.app.redo()
    });

    this.register({
      id: 'copy',
      name: 'Copy',
      category: 'Edit',
      macKey: '⌘C',
      winKey: 'Ctrl+C',
      match: (e) => (isMac ? e.metaKey : e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'c',
      handler: () => this.app.copySelected?.()
    });

    this.register({
      id: 'cut',
      name: 'Cut',
      category: 'Edit',
      macKey: '⌘X',
      winKey: 'Ctrl+X',
      match: (e) => (isMac ? e.metaKey : e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'x',
      handler: () => this.app.cutSelected?.()
    });

    this.register({
      id: 'paste',
      name: 'Paste',
      category: 'Edit',
      macKey: '⌘V',
      winKey: 'Ctrl+V',
      match: (e) => (isMac ? e.metaKey : e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'v',
      // Left to the browser's paste event, which also carries copied images
      // (app.handlePasteEvent).
      nativeDefault: true,
      handler: () => {}
    });

    this.register({
      id: 'duplicate',
      name: 'Duplicate',
      category: 'Edit',
      macKey: '⌘D',
      winKey: 'Ctrl+D',
      match: (e) => (isMac ? e.metaKey : e.ctrlKey) && e.key.toLowerCase() === 'd',
      handler: () => this.app.duplicateSelected()
    });

    this.register({
      id: 'delete',
      name: 'Delete Selected',
      category: 'Edit',
      macKey: '⌫ / Del',
      winKey: 'Del / Backspace',
      match: (e) => !e.metaKey && !e.ctrlKey && (e.key === 'Delete' || e.key === 'Backspace'),
      handler: () => this.app.deleteSelected()
    });

    this.register({
      id: 'selectAll',
      name: 'Select All',
      category: 'Selection',
      macKey: '⌘A',
      winKey: 'Ctrl+A',
      match: (e) => (isMac ? e.metaKey : e.ctrlKey) && e.key.toLowerCase() === 'a',
      handler: () => this.app.selectAll()
    });

    this.register({
      id: 'save',
      name: 'Save Project',
      category: 'File',
      macKey: '⌘S',
      winKey: 'Ctrl+S',
      match: (e) => (isMac ? e.metaKey : e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's',
      handler: () => this.app.saveProject()
    });

    this.register({
      id: 'convertToSlot',
      name: 'Convert to Slot / Wrap in New Slot',
      category: 'Components',
      macKey: '⇧⌘S',
      winKey: 'Shift+Ctrl+S',
      match: (e) => (isMac ? e.metaKey : e.ctrlKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 's',
      handler: () => this.app.convertSelectionToSlot()
    });

    this.register({
      id: 'newDocumentTab',
      name: 'New Document Tab',
      category: 'Tabs',
      macKey: '⌥T',
      winKey: 'Alt+T',
      match: (e) => e.altKey && !e.metaKey && !e.ctrlKey && e.key.toLowerCase() === 't',
      handler: () => {
        const nextDoc = this.engine.createEmptyDocument(`Canvas ${this.app.openDocumentTabs.length + 1}`);
        this.app.openDocumentInTab(nextDoc);
        this.app.showToast(`Opened new design tab: "${nextDoc.name}"`, 'success');
      }
    });

    this.register({
      id: 'nextDocumentTab',
      name: 'Next Document Tab',
      category: 'Tabs',
      macKey: 'Ctrl+Tab',
      winKey: 'Ctrl+Tab',
      match: (e) => e.ctrlKey && e.key === 'Tab' && !e.shiftKey,
      handler: () => this.app.cycleNextTab(1)
    });

    this.register({
      id: 'prevDocumentTab',
      name: 'Previous Document Tab',
      category: 'Tabs',
      macKey: 'Ctrl+⇧Tab',
      winKey: 'Ctrl+Shift+Tab',
      match: (e) => e.ctrlKey && e.key === 'Tab' && e.shiftKey,
      handler: () => this.app.cycleNextTab(-1)
    });

    this.register({
      id: 'closeDocumentTab',
      name: 'Close Active Tab',
      category: 'Tabs',
      macKey: '⌥W',
      winKey: 'Alt+W',
      match: (e) => e.altKey && !e.metaKey && !e.ctrlKey && e.key.toLowerCase() === 'w',
      handler: () => {
        if (this.app.activeDocumentTabId) {
          this.app.closeDocumentTab(this.app.activeDocumentTabId);
        }
      }
    });

    this.register({
      id: 'exportReact',
      name: 'Export React Code',
      category: 'Code',
      macKey: '⌘⇧E',
      winKey: 'Ctrl+Shift+E',
      match: (e) => (isMac ? e.metaKey : e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'e',
      handler: () => this.app.openExportModal()
    });

    this.register({
      id: 'commandPalette',
      name: 'Command Palette',
      category: 'General',
      macKey: '⌘K',
      winKey: 'Ctrl+K',
      match: (e) => (isMac ? e.metaKey : e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'k',
      handler: () => this.app.toggleCommandPalette()
    });

    this.register({
      id: 'placeImage',
      name: 'Place Image',
      category: 'Tools',
      macKey: '⌘⇧K',
      winKey: 'Ctrl+Shift+K',
      match: (e) => (isMac ? e.metaKey : e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'k',
      handler: () => this.app.placeImage()
    });

    // Arrow keys nudge the selection 1px (Shift: 10px), as in Figma.
    this.register({
      id: 'nudge',
      name: 'Nudge Selection (⇧ for 10px)',
      category: 'Arrange',
      macKey: '← ↑ → ↓',
      winKey: '← ↑ → ↓',
      match: (e) => !e.metaKey && !e.ctrlKey && !e.altKey &&
        ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key) &&
        this.app.engine.getSelection().length > 0,
      handler: (e) => {
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        this.app.nudgeSelection(dx, dy);
      }
    });

    this.register({
      id: 'selectNextSibling',
      name: 'Select Next / Previous Layer',
      category: 'Navigation',
      macKey: 'Tab / ⇧Tab',
      winKey: 'Tab / Shift+Tab',
      // Only while the canvas has focus, so Tab still moves between panel controls.
      match: (e) => !e.metaKey && !e.ctrlKey && !e.altKey && e.key === 'Tab' &&
        (document.activeElement === document.body || document.activeElement?.id === 'canvas2d'),
      handler: (e) => this.app.selectSibling(e.shiftKey ? -1 : 1)
    });

    this.register({
      id: 'toolHand',
      name: 'Hand Tool',
      category: 'Tools',
      macKey: 'H',
      winKey: 'H',
      match: (e) => !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'h',
      handler: () => this.app.setTool('hand')
    });

    this.register({
      id: 'zoomTo100Shift0',
      name: 'Zoom to 100%',
      category: 'View',
      macKey: '⇧0',
      winKey: 'Shift+0',
      match: (e) => !e.metaKey && !e.ctrlKey && e.shiftKey && (e.code === 'Digit0' || e.key === ')'),
      handler: () => this.app.zoom100()
    });

    this.register({
      id: 'zoomToSelection',
      name: 'Zoom to Selection',
      category: 'View',
      macKey: '⇧2',
      winKey: 'Shift+2',
      match: (e) => !e.metaKey && !e.ctrlKey && e.shiftKey && (e.code === 'Digit2' || e.key === '@'),
      handler: () => this.app.zoomToSelection()
    });

    this.register({
      id: 'hideSelection',
      name: 'Show / Hide Selection',
      category: 'Object',
      macKey: '⌘⇧H',
      winKey: 'Ctrl+Shift+H',
      match: (e) => (isMac ? e.metaKey : e.ctrlKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'h',
      handler: () => this.app.toggleHideSelected()
    });

    this.register({
      id: 'lockSelection',
      name: 'Lock / Unlock Selection',
      category: 'Object',
      macKey: '⌘⇧L',
      winKey: 'Ctrl+Shift+L',
      match: (e) => (isMac ? e.metaKey : e.ctrlKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'l',
      handler: () => this.app.toggleLockSelected()
    });

    this.register({
      id: 'frameSelection',
      name: 'Frame Selection',
      category: 'Object',
      macKey: '⌥⌘G',
      winKey: 'Ctrl+Alt+G',
      match: (e) => (isMac ? e.metaKey : e.ctrlKey) && e.altKey && !e.shiftKey && (e.code === 'KeyG' || e.key.toLowerCase() === 'g'),
      handler: () => this.app.frameSelection()
    });

    this.register({
      id: 'bringToFront',
      name: 'Bring to Front',
      category: 'Arrange',
      macKey: '⌥⌘]',
      winKey: 'Ctrl+Shift+]',
      match: (e) => (isMac ? (e.metaKey && e.altKey) : (e.ctrlKey && e.shiftKey)) && (e.code === 'BracketRight' || e.key === ']' || e.key === '}'),
      handler: () => this.app.reorderSelected('top')
    });

    this.register({
      id: 'sendToBack',
      name: 'Send to Back',
      category: 'Arrange',
      macKey: '⌥⌘[',
      winKey: 'Ctrl+Shift+[',
      match: (e) => (isMac ? (e.metaKey && e.altKey) : (e.ctrlKey && e.shiftKey)) && (e.code === 'BracketLeft' || e.key === '[' || e.key === '{'),
      handler: () => this.app.reorderSelected('bottom')
    });

    this.register({
      id: 'toolSelect',
      name: 'Move / Select Tool',
      category: 'Tools',
      macKey: 'V',
      winKey: 'V',
      match: (e) => !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'v',
      handler: () => {
        if (this.app.isVectorEditMode) {
          this.app.drillOutSelection();
        } else {
          this.app.setTool('select');
        }
      }
    });

    this.register({
      id: 'escape',
      name: 'Exit Tool / Select Parent / Deselect',
      category: 'Navigation',
      macKey: 'Esc',
      winKey: 'Esc',
      match: (e) => e.key === 'Escape' && !e.metaKey && !e.ctrlKey,
      handler: () => this.app.handleEscape()
    });

    this.register({
      id: 'toolFrame',
      name: 'Frame Tool',
      category: 'Tools',
      macKey: 'F',
      winKey: 'F',
      match: (e) => !e.metaKey && !e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'f',
      handler: () => this.app.setTool('frame')
    });

    this.register({
      id: 'toolRect',
      name: 'Rectangle Tool',
      category: 'Tools',
      macKey: 'R',
      winKey: 'R',
      match: (e) => !e.metaKey && !e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'r',
      handler: () => this.app.setTool('rectangle')
    });

    this.register({
      id: 'toolEllipse',
      name: 'Ellipse Tool',
      category: 'Tools',
      macKey: 'O',
      winKey: 'O',
      match: (e) => !e.metaKey && !e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'o',
      handler: () => this.app.setTool('ellipse')
    });

    this.register({
      id: 'toolText',
      name: 'Text Tool',
      category: 'Tools',
      macKey: 'T',
      winKey: 'T',
      match: (e) => !e.metaKey && !e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 't',
      handler: () => this.app.setTool('text')
    });

    this.register({
      id: 'zoomIn',
      name: 'Zoom In',
      category: 'View',
      macKey: '⌘+',
      winKey: 'Ctrl++',
      match: (e) => (isMac ? e.metaKey : e.ctrlKey) && (e.key === '=' || e.key === '+'),
      handler: () => this.app.zoomIn()
    });

    this.register({
      id: 'zoomOut',
      name: 'Zoom Out',
      category: 'View',
      macKey: '⌘-',
      winKey: 'Ctrl+-',
      match: (e) => (isMac ? e.metaKey : e.ctrlKey) && e.key === '-',
      handler: () => this.app.zoomOut()
    });

    this.register({
      id: 'zoomFit',
      name: 'Zoom to Fit',
      category: 'View',
      macKey: '⌘⇧0',
      winKey: 'Ctrl+Shift+0',
      match: (e) => (isMac ? e.metaKey : e.ctrlKey) && e.shiftKey && (e.key === '0' || e.code === 'Digit0'),
      handler: () => this.app.zoomToFit()
    });

    this.register({
      id: 'zoom100',
      name: 'Zoom to 100%',
      category: 'View',
      macKey: '⌘0',
      winKey: 'Ctrl+0',
      match: (e) => (isMac ? e.metaKey : e.ctrlKey) && !e.shiftKey && e.key === '0',
      handler: () => this.app.zoom100()
    });

    this.register({
      id: 'bringForward',
      name: 'Bring Forward',
      category: 'Arrange',
      macKey: '⌘]',
      winKey: 'Ctrl+]',
      match: (e) => (isMac ? e.metaKey : e.ctrlKey) && !e.altKey && !e.shiftKey && e.key === ']',
      handler: () => this.app.reorderSelected('up')
    });

    this.register({
      id: 'sendBackward',
      name: 'Send Backward',
      category: 'Arrange',
      macKey: '⌘[',
      winKey: 'Ctrl+[',
      match: (e) => (isMac ? e.metaKey : e.ctrlKey) && !e.altKey && !e.shiftKey && e.key === '[',
      handler: () => this.app.reorderSelected('down')
    });

    this.register({
      id: 'help',
      name: 'Keyboard Shortcuts Help',
      category: 'Help',
      macKey: '?',
      winKey: '?',
      match: (e) => !e.metaKey && !e.ctrlKey && e.key === '?',
      handler: () => this.app.showShortcutModal()
    });

    this.register({
      id: 'group',
      name: 'Group Selection',
      category: 'Arrange',
      macKey: '⌘G',
      winKey: 'Ctrl+G',
      match: (e) => (isMac ? e.metaKey : e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'g',
      handler: () => this.app.groupSelected()
    });

    this.register({
      id: 'ungroup',
      name: 'Ungroup Selection',
      category: 'Arrange',
      macKey: '⌘⇧G',
      winKey: 'Ctrl+Shift+G',
      match: (e) => (isMac ? e.metaKey : e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'g',
      handler: () => this.app.ungroupSelected()
    });

    this.register({
      id: 'autoLayout',
      name: 'Add Auto Layout',
      category: 'Layout',
      macKey: '⇧A',
      winKey: 'Shift+A',
      match: (e) => !e.metaKey && !e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'a',
      handler: () => this.app.addAutoLayoutToSelected()
    });

    this.register({
      id: 'createComponent',
      name: 'Create Component',
      category: 'Components',
      macKey: '⌥⌘K',
      winKey: 'Alt+Ctrl+K',
      match: (e) => (isMac ? e.metaKey : e.ctrlKey) && e.altKey && e.key.toLowerCase() === 'k',
      handler: () => this.app.createComponentFromSelection()
    });

    this.register({
      id: 'playPrototype',
      name: 'Play Prototype',
      category: 'Prototype',
      macKey: '⌥⌘P',
      winKey: 'Alt+Ctrl+P',
      match: (e) => (isMac ? e.metaKey : e.ctrlKey) && e.altKey && e.key.toLowerCase() === 'p',
      handler: () => this.app.openPrototypeModal()
    });

    this.register({
      id: 'toolLine',
      name: 'Line Tool',
      category: 'Tools',
      macKey: 'L',
      winKey: 'L',
      match: (e) => !e.metaKey && !e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'l',
      handler: () => this.app.setTool('line')
    });

    this.register({
      id: 'toolComment',
      name: 'Comment Tool',
      category: 'Tools',
      macKey: 'C',
      winKey: 'C',
      match: (e) => !e.metaKey && !e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'c',
      handler: () => this.app.setTool('comment')
    });

    this.register({
      id: 'zoomFitShift1',
      name: 'Zoom to Fit',
      category: 'View',
      macKey: '⇧1',
      winKey: 'Shift+1',
      match: (e) => !e.metaKey && !e.ctrlKey && e.shiftKey && (e.key === '1' || e.key === '!'),
      handler: () => this.app.zoomToFit()
    });

    this.register({
      id: 'tabDesign',
      name: 'Switch to Design',
      category: 'Panels',
      macKey: '⌥1',
      winKey: 'Alt+1',
      match: (e) => e.altKey && !e.metaKey && !e.ctrlKey && e.key === '1',
      handler: () => (document.getElementById('btnTabDesign') || document.getElementById('btnTabProperties'))?.click()
    });

    this.register({
      id: 'modeDesignSystem',
      name: 'Design System & Tokens',
      category: 'Panels',
      macKey: '⌥2',
      winKey: 'Alt+2',
      match: (e) => e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.key === '2',
      handler: () => document.getElementById('tabModeDesignSystem')?.click()
    });

    this.register({
      id: 'tabPrototype',
      name: 'Switch to Prototype',
      category: 'Panels',
      macKey: '⌥3',
      winKey: 'Alt+3',
      match: (e) => e.altKey && !e.metaKey && !e.ctrlKey && e.key === '3',
      handler: () => document.getElementById('btnTabPrototype')?.click()
    });

    this.register({
      id: 'tabInspect',
      name: 'Switch to Inspect',
      category: 'Panels',
      macKey: '⌥4',
      winKey: 'Alt+4',
      match: (e) => e.altKey && !e.metaKey && !e.ctrlKey && e.key === '4',
      handler: () => document.getElementById('btnTabInspect')?.click()
    });

    this.register({
      id: 'tabExport',
      name: 'Switch to Export',
      category: 'Panels',
      macKey: '⌥5',
      winKey: 'Alt+5',
      match: (e) => e.altKey && !e.metaKey && !e.ctrlKey && e.key === '5',
      handler: () => document.getElementById('btnTabExport')?.click()
    });

    this.register({
      id: 'linter',
      name: 'Design System Linter',
      category: 'System',
      macKey: '⌥L',
      winKey: 'Alt+L',
      match: (e) => e.altKey && !e.metaKey && !e.ctrlKey && e.key.toLowerCase() === 'l',
      handler: () => this.app.openLinterModal()
    });

    this.register({
      id: 'mcp-hub',
      name: 'Open MCP Hub & Registry',
      category: 'System',
      // Shift added so it no longer clashes with Use as mask (Ctrl+Alt+M on Windows, as in Figma).
      macKey: '⌘⌥⇧M',
      winKey: 'Ctrl+Alt+Shift+M',
      match: (e) => (isMac ? (e.metaKey && e.altKey) : (e.ctrlKey && e.altKey)) && e.shiftKey && e.key.toLowerCase() === 'm',
      handler: () => this.app.openMcpHub()
    });

    // --- Figma Functional Map Shortcuts (MD/figma-design-page-functional-map.md) ---

    this.register({
      id: 'devMode',
      name: 'Toggle Dev Mode / Inspection',
      category: 'Handoff',
      macKey: '⇧D',
      winKey: 'Shift+D',
      match: (e) => !e.metaKey && !e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'd',
      handler: () => this.app.toggleDevMode()
    });

    this.register({
      id: 'drillIn',
      name: 'Drill In / Edit Mode',
      category: 'Navigation',
      macKey: '↵ (Enter)',
      winKey: 'Enter',
      match: (e) => !e.metaKey && !e.ctrlKey && !e.shiftKey && e.key === 'Enter',
      handler: () => this.app.drillInSelection()
    });

    this.register({
      id: 'drillOut',
      name: 'Drill Out / Select Parent',
      category: 'Navigation',
      macKey: '⇧↵ (Shift+Enter)',
      winKey: 'Shift+Enter',
      match: (e) => !e.metaKey && !e.ctrlKey && e.shiftKey && e.key === 'Enter',
      handler: () => this.app.drillOutSelection()
    });

    this.register({
      id: 'toolScale',
      name: 'Scale Tool',
      category: 'Tools',
      macKey: 'K',
      winKey: 'K',
      match: (e) => !e.metaKey && !e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'k',
      handler: () => this.app.setTool('scale')
    });

    this.register({
      id: 'toolPen',
      name: 'Pen / Vector Tool',
      category: 'Tools',
      macKey: 'P',
      winKey: 'P',
      match: (e) => !e.metaKey && !e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'p',
      handler: () => this.app.setTool('pen')
    });

    this.register({
      id: 'toolShapeBuilder',
      name: 'Shape Builder Tool',
      category: 'Tools',
      macKey: '⇧M',
      winKey: 'Shift+M',
      match: (e) => !e.metaKey && !e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'm',
      handler: () => this.app.setTool('shape_builder')
    });

    this.register({
      id: 'toolSection',
      name: 'Section Tool',
      category: 'Tools',
      macKey: '⇧S',
      winKey: 'Shift+S',
      match: (e) => !e.metaKey && !e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 's',
      handler: () => this.app.setTool('section')
    });

    this.register({
      id: 'toolSlice',
      name: 'Slice Tool',
      category: 'Tools',
      macKey: 'S',
      winKey: 'S',
      match: (e) => !e.metaKey && !e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 's',
      handler: () => this.app.setTool('slice')
    });

    this.register({
      id: 'bulkRename',
      name: 'Rename Layers',
      category: 'Layers',
      macKey: '⌘R',
      winKey: 'Ctrl+R',
      match: (e) => (isMac ? e.metaKey : e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'r',
      handler: () => this.app.openBulkRenameModal()
    });

    this.register({
      id: 'outlineView',
      name: 'Toggle Outline View',
      category: 'View',
      macKey: '⌘Y',
      winKey: 'Ctrl+Y',
      match: (e) => (isMac ? e.metaKey : e.ctrlKey) && e.key.toLowerCase() === 'y',
      handler: () => this.app.toggleOutlineView()
    });

    this.register({
      id: 'layoutGrids',
      name: 'Show / Hide Layout Grids',
      category: 'View',
      macKey: '⌃G',
      winKey: 'Ctrl+Shift+4',
      match: (e) => isMac
        ? (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && (e.code === 'KeyG' || e.key.toLowerCase() === 'g'))
        : (e.ctrlKey && e.shiftKey && !e.altKey && (e.code === 'Digit4' || e.key === '4' || e.key === '$')),
      handler: () => this.app.toggleLayoutGrids()
    });

    this.register({
      id: 'pixelGrid',
      name: 'Toggle Pixel Grid',
      category: 'View',
      macKey: '⇧\'',
      winKey: 'Shift+\'',
      match: (e) => !e.metaKey && !e.ctrlKey && e.shiftKey && (e.key === '\'' || e.key === '"'),
      handler: () => this.app.togglePixelGrid()
    });

    this.register({
      id: 'rulers',
      name: 'Toggle Rulers',
      category: 'View',
      macKey: '⇧R',
      winKey: 'Shift+R',
      match: (e) => !e.metaKey && !e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'r',
      handler: () => this.app.toggleRulers()
    });

    this.register({
      id: 'guides',
      name: 'Toggle Guides',
      category: 'View',
      macKey: '⇧;',
      winKey: 'Shift+;',
      match: (e) => !e.metaKey && !e.ctrlKey && e.shiftKey && e.key === ';',
      handler: () => this.app.toggleGuides()
    });

    this.register({
      id: 'toggleUI',
      name: 'Hide / Show Panels',
      category: 'View',
      macKey: '⌘\\',
      winKey: 'Ctrl+\\',
      match: (e) => (isMac ? e.metaKey : e.ctrlKey) && e.key === '\\',
      handler: () => this.app.toggleUI()
    });

    this.register({
      id: 'flipH',
      name: 'Flip Horizontal',
      category: 'Arrange',
      macKey: '⇧H',
      winKey: 'Shift+H',
      match: (e) => !e.metaKey && !e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'h',
      handler: () => this.app.flipSelected('horizontal')
    });

    this.register({
      id: 'flipV',
      name: 'Flip Vertical',
      category: 'Arrange',
      macKey: '⇧V',
      winKey: 'Shift+V',
      match: (e) => !e.metaKey && !e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'v',
      handler: () => this.app.flipSelected('vertical')
    });

    this.register({
      id: 'importDesign',
      name: 'Import Design (Sketch/Figma/SVG)',
      category: 'File',
      // ⌥⌘I is Intersect; Ctrl+Shift+I would open the browser's developer tools.
      macKey: '⇧⌘I',
      winKey: 'Ctrl+Alt+Shift+I',
      match: (e) => (isMac ? (e.metaKey && e.shiftKey && !e.altKey) : (e.ctrlKey && e.altKey && e.shiftKey)) && (e.code === 'KeyI' || e.key.toLowerCase() === 'i'),
      handler: () => this.app.openImportModal()
    });

    this.register({
      id: 'booleanUnion',
      name: 'Boolean Union',
      category: 'Object',
      macKey: '⌥⌘U',
      winKey: 'Alt+Ctrl+U',
      match: (e) => (isMac ? (e.metaKey && e.altKey) : (e.ctrlKey && e.altKey)) && e.key.toLowerCase() === 'u',
      handler: () => this.app.booleanSelected?.('union')
    });

    this.register({
      id: 'booleanSubtract',
      name: 'Boolean Subtract',
      category: 'Object',
      macKey: '⌥⌘S',
      winKey: 'Alt+Ctrl+S',
      match: (e) => (isMac ? (e.metaKey && e.altKey) : (e.ctrlKey && e.altKey)) && e.key.toLowerCase() === 's',
      handler: () => this.app.booleanSelected?.('subtract')
    });

    this.register({
      id: 'booleanIntersect',
      name: 'Boolean Intersect',
      category: 'Object',
      macKey: '⌥⌘I',
      winKey: 'Alt+Ctrl+I',
      match: (e) => (isMac ? (e.metaKey && e.altKey) : (e.ctrlKey && e.altKey)) && e.key.toLowerCase() === 'i' && !e.shiftKey,
      handler: () => this.app.booleanSelected?.('intersect')
    });

    this.register({
      id: 'booleanExclude',
      name: 'Boolean Exclude',
      category: 'Object',
      macKey: '⌥⌘X',
      winKey: 'Alt+Ctrl+X',
      match: (e) => (isMac ? (e.metaKey && e.altKey) : (e.ctrlKey && e.altKey)) && e.key.toLowerCase() === 'x',
      handler: () => this.app.booleanSelected?.('exclude')
    });

    this.register({
      id: 'flatten',
      name: 'Flatten Selection',
      category: 'Object',
      macKey: '⌘E',
      winKey: 'Ctrl+E',
      match: (e) => (isMac ? e.metaKey : e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'e',
      handler: () => this.app.flattenSelected?.()
    });
  }


  registerDrawingShortcuts() {
    const plain = e => !e.metaKey && !e.ctrlKey && !e.altKey;
    const cmd = e => (isMac ? e.metaKey : e.ctrlKey);
    this.register({ id: 'toolPencil', name: 'Pencil Tool', category: 'Tools', macKey: '⇧P', winKey: 'Shift+P',
      match: e => plain(e) && e.shiftKey && e.key.toLowerCase() === 'p', handler: () => this.app.setTool('pencil') });
    this.register({ id: 'toolArrow', name: 'Arrow Tool', category: 'Tools', macKey: '⇧L', winKey: 'Shift+L',
      match: e => plain(e) && e.shiftKey && e.key.toLowerCase() === 'l', handler: () => this.app.setTool('arrow') });
    this.register({ id: 'eyedropper', name: 'Pick Color', category: 'Tools', macKey: 'I', winKey: 'I',
      match: e => plain(e) && !e.shiftKey && e.key.toLowerCase() === 'i', handler: () => this.app.startEyedropper() });
    this.register({ id: 'opacityDigits', name: 'Set Opacity (1–9 = 10–90%, 0 = 100%)', category: 'Object', macKey: '0–9', winKey: '0–9',
      match: e => plain(e) && !e.shiftKey && /^Digit\d$/.test(e.code || ''), handler: e => this.app.setSelectionOpacityFromKey(e.code.slice(5)) });
    this.register({ id: 'copyProperties', name: 'Copy Properties', category: 'Edit', macKey: '⌥⌘C', winKey: 'Ctrl+Alt+C',
      match: e => cmd(e) && e.altKey && e.key.toLowerCase() === 'c', handler: () => this.app.copyProperties() });
    this.register({ id: 'pasteProperties', name: 'Paste Properties', category: 'Edit', macKey: '⌥⌘V', winKey: 'Ctrl+Alt+V',
      match: e => cmd(e) && e.altKey && e.key.toLowerCase() === 'v', handler: () => this.app.pasteProperties() });
    this.register({ id: 'useAsMask', name: 'Use as Mask', category: 'Object', macKey: 'Ctrl+⌘M', winKey: 'Ctrl+Alt+M',
      match: e => (isMac ? e.metaKey && e.ctrlKey : e.ctrlKey && e.altKey) && e.key.toLowerCase() === 'm', handler: () => this.app.toggleMask() });
  }

  bindGlobalListener() {
    if (typeof window === 'undefined') return;

    window.addEventListener('keydown', (e) => {
      // Don't intercept if user is typing in an active text input or textarea
      const tag = document.activeElement?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || document.activeElement?.isContentEditable) {
        if (e.key === 'Escape') {
          document.activeElement.blur();
        }
        return;
      }

      // Space bar temporary hand pan tool
      if (e.code === 'Space' && !this.isSpacePressed) {
        this.isSpacePressed = true;
        this.app.setHandMode(true);
        e.preventDefault();
        return;
      }

      const event = normalizeKeyEvent(e);
      const sc = resolveShortcut(this.shortcuts, event);
      if (sc) {
        if (!sc.nativeDefault) e.preventDefault();
        sc.handler(event);
      }
    });

    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space' && this.isSpacePressed) {
        this.isSpacePressed = false;
        this.app.setHandMode(false);
        e.preventDefault();
      }
    });
  }

  getAllShortcuts() {
    return this.shortcuts.map(sc => ({
      id: sc.id,
      name: sc.name,
      category: sc.category,
      displayKey: isMac ? sc.macKey : sc.winKey
    }));
  }
}
