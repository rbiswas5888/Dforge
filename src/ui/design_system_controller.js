/**
 * Design System Studio › Tokens and Variables: the adapter the React views
 * (src/ui/kit/design-system-views.js) use. Every change goes through the
 * registry, so it is one undoable step, re-colours bound layers and is saved.
 */
import { TOKEN_CATEGORIES, VARIABLE_TYPES } from '../engine/design_system/types.js';

const COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

export function createDesignSystemController(app) {
  const reg = () => app.dsRegistry;
  const done = () => {
    app.renderer?.render?.();
    app.updateInspector?.();
    app.onDesignSystemSelectionChanged?.();
  };
  const attempt = (fn, success) => {
    try {
      const r = fn();
      done();
      if (success) app.showToast(success, 'success');
      return { ok: true, result: r };
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  };
  const validValue = (category, value) => {
    const v = String(value ?? '').trim();
    if (!v) return 'Enter a value.';
    if (category === 'color' && !COLOR_RE.test(v) && !/^(rgb|hsl)a?\(/i.test(v)) return 'Enter a colour such as #2563EB.';
    return null;
  };

  return {
    categories: Object.values(TOKEN_CATEGORIES),
    variableTypes: Object.values(VARIABLE_TYPES),
    activeMode: () => app.doc?.tokenModes?.active || null,

    tokens() {
      const r = reg();
      const collections = new Map((r.system.collections || []).map(c => [c.id, c.name]));
      return r.getAllTokens().map(t => ({
        id: t.id,
        name: t.name,
        category: t.category || t.type || 'color',
        type: t.type || t.category || 'color',
        value: String(t.value ?? ''),
        resolved: String(r.getResolvedTokenValue(t.id) ?? ''),
        tier: t.tier || (t.isSemantic ? 'semantic' : 'primitive'),
        collection: collections.get(t.collectionId) || 'General',
        description: t.description || '',
        modes: t.valuesByMode ? { ...t.valuesByMode } : null,
        usedBy: r.findTokenDependents(t.id).length
      }));
    },

    dependents: id => reg().findTokenDependents(id),

    addToken({ name, category, value, description }) {
      const n = String(name || '').trim();
      if (!n) return { ok: false, error: 'Enter a token name.' };
      const bad = validValue(category, value);
      if (bad) return { ok: false, error: bad };
      if (reg().findTokenByName(n)) return { ok: false, error: `A token named “${n}” already exists.` };
      return attempt(() => reg().addToken(category, n, String(value).trim(), { type: category, description: description || '' }), `Token “${n}” added`);
    },

    updateToken(id, patch) {
      const token = reg().system.tokens[id];
      if (!token) return { ok: false, error: 'That token no longer exists.' };
      const next = {};
      if (patch.name !== undefined) {
        const n = String(patch.name).trim();
        if (!n) return { ok: false, error: 'A token needs a name.' };
        const clash = reg().findTokenByName(n);
        if (clash && clash.id !== id) return { ok: false, error: `A token named “${n}” already exists.` };
        next.name = n;
      }
      if (patch.value !== undefined) {
        const bad = validValue(token.category || token.type, patch.value);
        if (bad) return { ok: false, error: bad };
        next.value = String(patch.value).trim();
      }
      if (patch.description !== undefined) next.description = String(patch.description);
      if (!Object.keys(next).length) return { ok: true };
      return attempt(() => {
        reg().updateToken(id, next);
        // Bound layers show the token's name too.
        if (next.name) {
          for (const page of app.doc.pages) for (const node of Object.values(page.nodes)) {
            for (const key of ['fills', 'strokes']) for (const p of node.style?.[key] || []) if (p.tokenId === id) p.tokenName = next.name;
          }
        }
      });
    },

    /** Delete; when layers use it, `replacementId` re-binds them first. */
    deleteToken(id, replacementId = null) {
      const name = reg().system.tokens[id]?.name;
      return attempt(() => reg().deleteToken(id, replacementId), `Token “${name}” deleted`);
    },

    variables() {
      const r = reg();
      const collections = new Map((r.system.collections || []).map(c => [c.id, c.name]));
      return r.getAllVariables().map(v => ({
        id: v.id,
        name: v.name,
        type: v.type || 'string',
        value: String(v.value ?? ''),
        linkedTokenId: v.linkedTokenId || null,
        linkedTokenName: v.linkedTokenId ? (r.system.tokens[v.linkedTokenId]?.name || 'Missing token') : null,
        scopes: Array.isArray(v.scopes) && v.scopes.length ? v.scopes : ['all'],
        collection: collections.get(v.collectionId) || 'General',
        boundProperty: v.boundProperty || ''
      }));
    },

    addVariable({ name, type, value, linkedTokenId }) {
      const n = String(name || '').trim();
      if (!n) return { ok: false, error: 'Enter a variable name.' };
      if (reg().getAllVariables().some(v => v.name.toLowerCase() === n.toLowerCase())) return { ok: false, error: `A variable named “${n}” already exists.` };
      const token = linkedTokenId ? reg().system.tokens[linkedTokenId] : null;
      const val = token ? token.value : String(value ?? '').trim();
      if (!token && type === 'color' && validValue('color', val)) return { ok: false, error: validValue('color', val) };
      return attempt(() => reg().addVariable(n, type, val, token ? { linkedTokenId: token.id } : {}), `Variable “${n}” added`);
    },

    updateVariable(id, patch) {
      const v = reg().system.variables[id];
      if (!v) return { ok: false, error: 'That variable no longer exists.' };
      const next = { ...patch };
      if (next.name !== undefined) {
        next.name = String(next.name).trim();
        if (!next.name) return { ok: false, error: 'A variable needs a name.' };
      }
      if (next.linkedTokenId !== undefined) {
        const token = next.linkedTokenId ? reg().system.tokens[next.linkedTokenId] : null;
        next.linkedTokenId = token ? token.id : null;
        if (token) next.value = token.value;
      }
      if (next.value !== undefined && (v.type === 'color') && !next.linkedTokenId && validValue('color', next.value)) return { ok: false, error: validValue('color', next.value) };
      return attempt(() => reg().updateVariable(id, next));
    },

    deleteVariable(id) {
      const name = reg().system.variables[id]?.name;
      return attempt(() => reg().deleteVariable(id), `Variable “${name}” deleted`);
    }
  };
}
