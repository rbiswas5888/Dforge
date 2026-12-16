/**
 * DesignForge AI - Prototype & Interaction Compiler
 * Translates prototype links, modal overlays, and interactive triggers into functional React state
 */

// Trigger -> React DOM event handler prop this compiler can emit.
export const SUPPORTED_TRIGGERS = {
  click: 'onClick',
  tap: 'onClick',
  hover: 'onMouseEnter',
  enter: 'onMouseEnter',
  mouse_enter: 'onMouseEnter',
  leave: 'onMouseLeave',
  mouse_leave: 'onMouseLeave',
  change: 'onChange',
  input: 'onChange'
};

// Action names this compiler can turn into real generated code via the
// InteractionProvider context (see generateInteractionHelper below).
export const SUPPORTED_ACTIONS = new Set([
  'navigate', 'navigate_to',
  'overlay', 'open_overlay',
  'close_overlay', 'close',
  'back',
  'set_variable',
  'toggle', 'toggle_variable',
  'increment', 'increment_variable'
]);

/**
 * True when an interaction's trigger and action are both ones the compiler
 * can emit as real, functioning generated code (not a comment placeholder).
 * `jsx.js` and `diagnostics.js` both call this so the two stay in agreement:
 * nothing is ever compiled silently while diagnostics reports no gap.
 */
const TARGET_REQUIRED_ACTIONS = new Set(['navigate', 'navigate_to', 'overlay', 'open_overlay']);

export function isInteractionCompilable(interaction) {
  if (!interaction || !interaction.action) return false;
  const trigger = interaction.trigger || 'click';
  if (!SUPPORTED_TRIGGERS[trigger]) return false;
  if (!SUPPORTED_ACTIONS.has(interaction.action)) return false;
  // set_variable with a dynamic expression needs the runtime expression
  // evaluator, which the standalone export does not embed.
  if (interaction.action === 'set_variable' && (interaction.expr || interaction.expression)) return false;
  if (TARGET_REQUIRED_ACTIONS.has(interaction.action)) {
    const targetId = interaction.targetId || interaction.destinationFrameId || interaction.overlayFrameId;
    if (!targetId) return false;
  }
  return true;
}

/**
 * Generates the JSX for one interaction's compiled handler body, to be
 * assigned to the React event prop SUPPORTED_TRIGGERS[trigger] resolves to.
 * Assumes the component has called `useInteraction()` and destructured
 * { navigate, openModal, closeModal, goBack, setVariable, toggleVariable, incrementVariable }.
 */
export function compileInteractionHandler(interaction) {
  const action = interaction.action;
  const targetId = interaction.targetId || interaction.destinationFrameId || interaction.overlayFrameId;

  switch (action) {
    case 'navigate':
    case 'navigate_to':
      return `() => navigate(${JSON.stringify(targetId)})`;
    case 'overlay':
    case 'open_overlay':
      return `() => openModal(${JSON.stringify(targetId)})`;
    case 'close_overlay':
    case 'close':
      return `() => closeModal()`;
    case 'back':
      return `() => goBack()`;
    case 'set_variable': {
      const varId = interaction.variableId || interaction.varId || interaction.variable || interaction.name;
      const op = interaction.operator || interaction.op || '=';
      const value = interaction.value;
      if (op === 'toggle') return `() => toggleVariable(${JSON.stringify(varId)})`;
      if (op === '+=' || op === 'add') return `() => incrementVariable(${JSON.stringify(varId)}, ${JSON.stringify(Number(value) || 1)})`;
      if (op === '-=' || op === 'sub') return `() => incrementVariable(${JSON.stringify(varId)}, ${JSON.stringify(-(Number(value) || 1))})`;
      return `() => setVariable(${JSON.stringify(varId)}, ${JSON.stringify(value)})`;
    }
    case 'toggle':
    case 'toggle_variable': {
      const varId = interaction.variableId || interaction.varId || interaction.variable;
      return `() => toggleVariable(${JSON.stringify(varId)})`;
    }
    case 'increment':
    case 'increment_variable': {
      const varId = interaction.variableId || interaction.varId || interaction.variable;
      const step = Number(interaction.step || 1);
      return `() => incrementVariable(${JSON.stringify(varId)}, ${JSON.stringify(step)})`;
    }
    default:
      return `() => { /* Interaction: ${action} */ }`;
  }
}

export class InteractionCompiler {
  constructor(document) {
    this.doc = document;
  }

  /**
   * Scans document for interactions and builds an interaction summary
   */
  analyzeInteractions() {
    const list = [];
    for (const page of this.doc.pages || []) {
      for (const [nid, node] of Object.entries(page.nodes || {})) {
        if (node.interactions && node.interactions.length > 0) {
          for (const inter of node.interactions) {
            list.push({
              sourceNodeId: nid,
              sourceNodeName: node.name,
              trigger: inter.trigger || 'click',
              action: inter.action || 'navigate',
              targetId: inter.targetId,
              animation: inter.animation || 'instant',
              compilable: isInteractionCompilable(inter)
            });
          }
        }
      }
    }
    return list;
  }

  /**
   * Generates a lightweight React interaction context helper that backs the
   * handlers compileInteractionHandler() emits: page navigation with back-
   * stack history, modal/overlay stacking, and simple reactive variables.
   */
  generateInteractionHelper() {
    return `import React, { createContext, useContext, useState, useCallback } from 'react';

interface InteractionContextType {
  activeModal: string | null;
  openModal: (modalId: string) => void;
  closeModal: () => void;
  currentPage: string;
  navigate: (pageId: string) => void;
  goBack: () => void;
  variables: Record<string, any>;
  setVariable: (id: string, value: any) => void;
  toggleVariable: (id: string) => void;
  incrementVariable: (id: string, step?: number) => void;
}

const InteractionContext = createContext<InteractionContextType>({
  activeModal: null,
  openModal: () => {},
  closeModal: () => {},
  currentPage: 'default',
  navigate: () => {},
  goBack: () => {},
  variables: {},
  setVariable: () => {},
  toggleVariable: () => {},
  incrementVariable: () => {},
});

export const InteractionProvider: React.FC<{ children: React.ReactNode; initialPage?: string }> = ({
  children,
  initialPage = 'default',
}) => {
  const [activeModal, setActiveModal] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState<string>(initialPage);
  const [history, setHistory] = useState<string[]>([]);
  const [variables, setVariables] = useState<Record<string, any>>({});

  const navigate = useCallback((pageId: string) => {
    setHistory((h) => [...h, currentPage]);
    setCurrentPage(pageId);
  }, [currentPage]);

  const goBack = useCallback(() => {
    setHistory((h) => {
      if (h.length === 0) return h;
      const next = [...h];
      const prev = next.pop();
      if (prev) setCurrentPage(prev);
      return next;
    });
  }, []);

  const setVariable = useCallback((id: string, value: any) => {
    setVariables((v) => ({ ...v, [id]: value }));
  }, []);

  const toggleVariable = useCallback((id: string) => {
    setVariables((v) => ({ ...v, [id]: !v[id] }));
  }, []);

  const incrementVariable = useCallback((id: string, step = 1) => {
    setVariables((v) => ({ ...v, [id]: (Number(v[id]) || 0) + step }));
  }, []);

  return (
    <InteractionContext.Provider
      value={{
        activeModal,
        openModal: (id) => setActiveModal(id),
        closeModal: () => setActiveModal(null),
        currentPage,
        navigate,
        goBack,
        variables,
        setVariable,
        toggleVariable,
        incrementVariable,
      }}
    >
      {children}
    </InteractionContext.Provider>
  );
};

export const useInteraction = () => useContext(InteractionContext);
`;
  }
}
