/**
 * DesignForge AI - AI Engine Types & Operation Specifications
 * Typed design operations, tool definitions, schemas, and error definitions
 */

import { getHostedProvider } from './provider_catalog.js';

export const OPERATIONS = {
  CREATE_NODE: 'CreateNode',
  UPDATE_NODE: 'UpdateNode',
  DELETE_NODE: 'DeleteNode',
  MOVE_NODE: 'MoveNode',
  REORDER_CHILDREN: 'ReorderChildren',
  CREATE_COMPONENT: 'CreateComponent',
  CREATE_COMPONENT_INSTANCE: 'CreateComponentInstance',
  INSERT_COMPONENT: 'InsertComponent',
  CREATE_VARIANT: 'CreateVariant',
  UPDATE_TOKENS: 'UpdateTokens',
  CREATE_PROTOTYPE_CONNECTION: 'CreatePrototypeConnection',
  APPLY_LAYOUT: 'ApplyLayout',
  BATCH_OPERATIONS: 'BatchOperations',
  CREATE_PAGE: 'CreatePage'
};

export const PROVIDERS = {
  OPENAI: 'openai',
  GEMINI: 'gemini',
  AUTO: 'auto',
  DUAL: 'dual_reasoning',
  ANTHROPIC: 'anthropic'
};

export const PRIVACY_MODES = {
  ALLOW_HOSTED: 'allow_hosted',       // Allow remote API calls with explicit key
  REDACT_TEXT: 'redact_text'          // Mask sensitive text before sending
};

/**
 * Change-Risk Policy Classification (Blueprint Section 14, Agent Master Prompt Section 4)
 */
export const RISK_LEVELS = {
  LOW: 'low',       // Auto-apply when user settings permit
  MEDIUM: 'medium', // Preview or diff recommended
  HIGH: 'high'      // Explicit user approval required
};

/**
 * Validation Check Statuses (Agent Master Prompt Section 5)
 */
export const CHECK_STATUS = {
  PASSED: 'passed',
  FAILED: 'failed',
  NOT_CHECKED: 'not_checked'
};

/**
 * Agent Execution States (Agent Master Prompt Section 5)
 */
export const EXECUTION_STATUS = {
  SUCCEEDED: 'succeeded',
  PARTIAL: 'partial',
  BLOCKED: 'blocked',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
  PROPOSED: 'proposed',
  APPROVAL_REQUIRED: 'approval_required'
};


export class DesignForgeAIError extends Error {
  constructor(message, code = 'AI_ERROR', details = null) {
    super(message);
    this.name = 'DesignForgeAIError';
    this.code = code;
    this.details = details;
  }
}

export class ValidationError extends DesignForgeAIError {
  constructor(message, details = null) {
    super(message, 'VALIDATION_ERROR', details);
    this.name = 'ValidationError';
  }
}

function providerLabel(provider) {
  const label = getHostedProvider(provider)?.label;
  return label ? label.replace(/\s*\(.*\)$/, '') : provider || 'The AI provider';
}

/**
 * Turns what a provider sent back into one sentence a person can act on.
 * Unwraps SDK-style "400 {json}" strings and JSON bodies to the provider's own
 * message, then recognises billing, key, permission, rate-limit and outage
 * errors. Anything else is returned as the provider's own message.
 * @returns {{ message: string, raw: string, kind: string }}
 */
export function explainProviderError(message, provider, statusCode = null) {
  let raw = String(message ?? '').trim();
  let status = Number(statusCode) || null;
  const wrapped = raw.match(/^(\d{3})\s+(\{[\s\S]*\})$/);
  if (wrapped) status = status || Number(wrapped[1]);
  const json = wrapped ? wrapped[2] : raw.startsWith('{') ? raw : null;
  if (json) {
    try {
      const data = JSON.parse(json);
      const inner = data?.error?.message || (typeof data?.error === 'string' ? data.error : null) || data?.message;
      if (inner) raw = String(inner);
    } catch { /* not JSON after all */ }
  }
  const who = providerLabel(provider);
  const text = raw.toLowerCase();
  const say = (kind, sentence) => ({ kind, message: sentence, raw });
  // The gateway's own setup messages (no key, no endpoint) already say what to do.
  if (/^no api key|needs an endpoint|custom endpoint must/i.test(raw)) return say('setup', raw);

  if (/credit balance|insufficient[_ ]quota|exceeded your current quota|billing|payment required|purchase credits/.test(text) || status === 402) {
    return say('billing', `${who} turned the request down because the account has no credit left. Add credits or a payment method in that account's billing settings, then try again. The key itself is fine.`);
  }
  if (status === 401 || /invalid[_ ]?api[_ ]?key|api key not valid|authentication|incorrect api key/.test(text)) {
    return say('auth', `${who} did not accept the API key. Check the key in Settings › Security & AI (or .env.local) and try again.`);
  }
  if (status === 403 || /permission/.test(text)) {
    return say('permission', `This ${who} key is not allowed to make that request: ${raw}`);
  }
  if (status === 404 || /model.*not found|not_found/.test(text)) {
    return say('not-found', `${who} does not offer that model to this key. Pick another model in Settings › Security & AI.`);
  }
  if (status === 429 || /rate limit/.test(text)) {
    return say('rate-limit', `${who} is limiting how often this key can be used. Wait a minute and try again.`);
  }
  if (status === 529 || /overloaded/.test(text)) {
    return say('overloaded', `${who} is overloaded right now. Try again in a few minutes.`);
  }
  if (status && status >= 500) {
    return say('outage', `${who} had a problem answering (${status}). Try again in a few minutes.`);
  }
  return say('other', raw || `${who} returned an error${status ? ` (${status})` : ''}.`);
}

export class ProviderError extends DesignForgeAIError {
  constructor(message, provider, statusCode = null, details = null) {
    const explained = explainProviderError(message, provider, statusCode);
    super(explained.message, 'PROVIDER_ERROR', details);
    this.name = 'ProviderError';
    this.provider = provider;
    this.statusCode = statusCode;
    this.kind = explained.kind;
    /** The provider's own wording, for the Details line. */
    this.rawMessage = explained.raw;
  }
}

export class CancellationError extends DesignForgeAIError {
  constructor(message = 'AI generation cancelled by user') {
    super(message, 'CANCELLED');
    this.name = 'CancellationError';
  }
}

/** Node properties a design token can be bound to. */
export const TOKEN_BINDING_PATHS = [
  'style.fills.0.color', 'style.strokes.0.color', 'style.cornerRadius', 'text.color', 'text.fontFamily', 'text.fontSize',
  'layout.gap', 'layout.paddingTop', 'layout.paddingRight', 'layout.paddingBottom', 'layout.paddingLeft'
];

/**
 * Accepts token bindings as either { path: tokenId } or
 * [{ path, tokenId }] (the tool-call form) and returns the object form.
 */
export function normalizeTokenBindings(bindings) {
  if (!bindings) return {};
  if (Array.isArray(bindings)) {
    const out = {};
    for (const b of bindings) if (b && b.path && b.tokenId) out[b.path] = b.tokenId;
    return out;
  }
  return typeof bindings === 'object' ? { ...bindings } : {};
}

/**
 * Tool definitions exposed to LLM providers for structured function calling
 */
export const DESIGN_TOOLS_SCHEMA = [
  {
    name: OPERATIONS.CREATE_NODE,
    description: 'Creates a new design node (frame, text, rectangle, ellipse, button) and adds it to a page or parent container.',
    parameters: {
      type: 'object',
      required: ['type', 'name', 'transform'],
      properties: {
        id: { type: 'string', description: 'Your own short id for this node (e.g. "screen", "header"). Later operations use it as parentId.' },
        type: { type: 'string', enum: ['frame', 'rectangle', 'ellipse', 'text', 'section', 'group'] },
        name: { type: 'string', description: 'Semantic, human-readable name of the node' },
        parentId: { type: 'string', description: 'ID of the parent frame or null for root page element' },
        transform: {
          type: 'object',
          required: ['width', 'height'],
          properties: {
            x: { type: 'number' },
            y: { type: 'number' },
            width: { type: 'number', minimum: 1 },
            height: { type: 'number', minimum: 1 },
            rotation: { type: 'number' }
          }
        },
        layout: {
          type: 'object',
          properties: {
            mode: { type: 'string', enum: ['none', 'stack-horizontal', 'stack-vertical', 'grid', 'absolute'] },
            gap: { type: 'number' },
            paddingTop: { type: 'number' },
            paddingRight: { type: 'number' },
            paddingBottom: { type: 'number' },
            paddingLeft: { type: 'number' },
            alignItems: { type: 'string', enum: ['start', 'center', 'end', 'stretch'] },
            justifyContent: { type: 'string', enum: ['start', 'center', 'end', 'space-between'] }
          }
        },
        style: {
          type: 'object',
          properties: {
            fills: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  type: { type: 'string', enum: ['solid'] },
                  color: { type: 'string', pattern: '^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$' },
                  opacity: { type: 'number', minimum: 0, maximum: 1 }
                }
              }
            },
            cornerRadius: { type: 'number', minimum: 0 },
            strokes: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  color: { type: 'string' },
                  width: { type: 'number', minimum: 0 }
                }
              }
            }
          }
        },
        text: {
          type: 'object',
          properties: {
            content: { type: 'string' },
            fontSize: { type: 'number', minimum: 6 },
            fontWeight: { type: 'string', enum: ['400', '500', '600', '700', '800'] },
            color: { type: 'string' },
            textAlign: { type: 'string', enum: ['left', 'center', 'right'] }
          }
        },
        semanticTag: { type: 'string', enum: ['div', 'section', 'nav', 'header', 'footer', 'main', 'button', 'a', 'p', 'h1', 'h2', 'input'] },
        tokenBindings: {
          type: 'array',
          description: 'Bind properties to project design tokens, e.g. [{"path": "style.fills.0.color", "tokenId": "token_bg_surface"}, {"path": "text.color", "tokenId": "token_text_primary"}].',
          items: {
            type: 'object',
            required: ['path', 'tokenId'],
            properties: {
              path: { type: 'string', enum: TOKEN_BINDING_PATHS },
              tokenId: { type: 'string', description: 'Project token id from the design-system brief.' }
            }
          }
        }
      }
    }
  },
  {
    name: OPERATIONS.INSERT_COMPONENT,
    description: 'Places a real component from the project design system or a component library (Material UI, Mantine, AG Grid, Grafana UI, React Native Elements). Use this for every standard UI element instead of drawing it.',
    parameters: {
      type: 'object',
      required: ['componentRef'],
      properties: {
        id: { type: 'string', description: 'Your own short id for this component so later operations can reference it.' },
        componentRef: { type: 'string', description: 'Component reference from the design-system brief, e.g. "mui/button", "mantine/card", "ag-grid/data-grid", "grafana/stat", "project/<id>", "local/<id>".' },
        parentId: { type: 'string', description: 'Parent frame id (an existing node id or an id you gave earlier), or omit for a root element.' },
        name: { type: 'string', description: 'Layer name, e.g. "Sign in button".' },
        label: { type: 'string', description: 'Visible text for the component (button label, card title, input placeholder...).' },
        transform: {
          type: 'object',
          properties: {
            x: { type: 'number' },
            y: { type: 'number' },
            width: { type: 'number', minimum: 1 },
            height: { type: 'number', minimum: 1 }
          }
        }
      }
    }
  },
  {
    name: OPERATIONS.UPDATE_NODE,
    description: 'Modifies specific properties (transform, style, text, layout, semanticTag) of an existing node.',
    parameters: {
      type: 'object',
      required: ['nodeId', 'patch'],
      properties: {
        nodeId: { type: 'string', description: 'Stable ID of the target node' },
        patch: { type: 'object', description: 'Partial node object to merge' }
      }
    }
  },
  {
    name: OPERATIONS.DELETE_NODE,
    description: 'Safely removes a node and all its nested children from the active document.',
    parameters: {
      type: 'object',
      required: ['nodeId'],
      properties: {
        nodeId: { type: 'string' }
      }
    }
  },
  {
    name: OPERATIONS.APPLY_LAYOUT,
    description: 'Applies or updates auto-layout (Flexbox) properties on a container node.',
    parameters: {
      type: 'object',
      required: ['nodeId', 'mode'],
      properties: {
        nodeId: { type: 'string' },
        mode: { type: 'string', enum: ['none', 'stack-horizontal', 'stack-vertical', 'grid', 'absolute'] },
        gap: { type: 'number' },
        padding: { type: 'number' },
        alignItems: { type: 'string', enum: ['start', 'center', 'end', 'stretch'] },
        justifyContent: { type: 'string', enum: ['start', 'center', 'end', 'space-between'] }
      }
    }
  },
  {
    name: OPERATIONS.CREATE_PROTOTYPE_CONNECTION,
    description: 'Creates an interactive prototype transition link from a source element to a destination page or overlay.',
    parameters: {
      type: 'object',
      required: ['sourceNodeId', 'targetPageId'],
      properties: {
        sourceNodeId: { type: 'string' },
        targetPageId: { type: 'string' },
        trigger: { type: 'string', enum: ['click', 'hover'] },
        action: { type: 'string', enum: ['navigate', 'open-modal'] },
        animation: { type: 'string', enum: ['instant', 'fade', 'slide'] }
      }
    }
  },
  {
    name: OPERATIONS.UPDATE_TOKENS,
    description: 'Updates global design tokens (colors, typography, spacing) across the document.',
    parameters: {
      type: 'object',
      required: ['collectionId', 'tokenUpdates'],
      properties: {
        collectionId: { type: 'string' },
        tokenUpdates: {
          type: 'array',
          items: {
            type: 'object',
            required: ['tokenId', 'value'],
            properties: {
              tokenId: { type: 'string' },
              value: { type: ['string', 'number'] }
            }
          }
        }
      }
    }
  }  ,
  {
    name: OPERATIONS.CREATE_PAGE,
    description: 'Creates a new page (screen) in the document. Call once per screen BEFORE creating nodes on it. Tag all subsequent CreateNode calls with pageId matching this page id.',
    parameters: {
      type: 'object',
      required: ['pageName'],
      properties: {
        id:          { type: 'string', description: 'Short id for this page (e.g. "login", "home"). Referenced via pageId in CreateNode/InsertComponent calls.' },
        pageName:    { type: 'string', description: 'Human-readable screen name, e.g. "Login", "Home", "Checkout"' },
        route:       { type: 'string', description: 'URL route for this screen, e.g. "/login"' },
        background:  { type: 'string', description: 'Canvas background hex; defaults to #090d16' },
        isFlowStart: { type: 'boolean', description: 'True if this is the starting screen of the journey flow.' },
        flowName:    { type: 'string', description: 'Name of the user journey flow, e.g. "Onboarding Flow"' }
      }
    }
  }
];

/**
 * Tool definitions for one request: the static schema with InsertComponent's
 * componentRef restricted to the components this project actually has.
 * @param {{ componentRefs?: string[] }|null} designSystemContext
 */
export function buildDesignTools(designSystemContext = null) {
  const refs = designSystemContext?.componentRefs || [];
  return DESIGN_TOOLS_SCHEMA.map(tool => {
    if (tool.name !== OPERATIONS.INSERT_COMPONENT || refs.length === 0) return tool;
    const clone = JSON.parse(JSON.stringify(tool));
    clone.parameters.properties.componentRef.enum = [...refs];
    return clone;
  });
}

/**
 * Turns a function/tool call into a plan operation. CreateNode's arguments
 * carry the node's own `type` ("frame", "text"...), so they are nested under
 * `node` instead of being spread over the operation (which overwrote the
 * operation type and silently dropped every created node).
 */
export function toolCallToOperation(name, args = {}) {
  if (name === OPERATIONS.CREATE_NODE) return { type: name, node: { ...args } };
  const { type: _ignored, ...rest } = args || {};
  return { type: name, ...rest };
}
