/**
 * Live data: fill designs from a JSON API, a CSV file or a Google Sheet.
 *
 * Binding is by layer name, so it needs no setup beyond naming:
 *  - a text layer named `@title` shows the record's `title` field;
 *  - a text layer whose text contains `{{price}}` keeps its template and
 *    shows it filled ("From {{price}} / mo");
 *  - an image layer named `@avatar` shows the URL in `avatar`.
 * Nested fields use dots: `@author.name`.
 *
 * A frame (or Repeat Grid) holds the source in `dataSource: { url, path }`.
 * On a Repeat Grid each cell gets the next record and rows are added to fit;
 * on any other frame the first record fills it.
 */
import { fillGridLayer, isRepeatGrid, syncRepeatGrid } from './repeat_grid.js';

// --- parsing ------------------------------------------------------------------

/** RFC 4180 CSV → array of rows (arrays of strings). Handles quotes, escaped quotes and newlines in quotes. */
export function parseCsvRows(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  const s = String(text || '').replace(/^﻿/, '');
  const delim = (s.split('\n')[0].match(/\t/g) || []).length > (s.split('\n')[0].match(/,/g) || []).length ? '\t' : ',';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === delim) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some(v => v !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some(v => v !== '')) rows.push(row);
  return rows;
}

/** CSV with a header row → records. */
export function parseCsv(text) {
  const rows = parseCsvRows(text);
  if (rows.length < 2) return rows.length === 1 ? [] : [];
  const header = rows[0].map((h, i) => h.trim() || `column${i + 1}`);
  return rows.slice(1).map(r => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
}

/** Reads `a.b.0.c` from an object. */
export function getPath(obj, path) {
  if (!path) return obj;
  return String(path).split('.').filter(Boolean).reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

/** The list of records in a JSON value: the value itself, `path` inside it, or its first array. */
export function recordsFromJson(value, path = '') {
  let v = path ? getPath(value, path) : value;
  if (!Array.isArray(v) && v && typeof v === 'object') {
    const firstArray = Object.values(v).find(Array.isArray);
    v = firstArray || [v];
  }
  if (!Array.isArray(v)) return [];
  return v.map(r => (r && typeof r === 'object' ? r : { value: r }));
}

/** Parses fetched text as JSON or CSV/TSV (or one value per line). */
export function parseDataText(text, { path = '', contentType = '' } = {}) {
  const t = String(text || '').trim();
  if (/json/i.test(contentType) || /^[[{]/.test(t)) {
    try { return recordsFromJson(JSON.parse(t), path); } catch { /* not JSON after all */ }
  }
  const firstLine = t.split(/\r?\n/)[0] || '';
  if (/[,\t]/.test(firstLine)) return parseCsv(t);
  // Plain list: one value per line (XD's text-file drop).
  return t.split(/\r?\n/).map(v => v.trim()).filter(Boolean).map(value => ({ value }));
}

/**
 * Google Sheets share/edit links → their CSV export link (the sheet must be
 * shared as "Anyone with the link"). Other URLs come back unchanged.
 */
export function normalizeDataUrl(url) {
  const s = String(url || '').trim();
  const m = s.match(/^https:\/\/docs\.google\.com\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (!m || /\/export\?|output=csv|tqx=out:csv/.test(s)) return s;
  const gid = (s.match(/[#&?]gid=(\d+)/) || [])[1];
  return `https://docs.google.com/spreadsheets/d/${m[1]}/export?format=csv${gid ? `&gid=${gid}` : ''}`;
}

// --- binding ------------------------------------------------------------------

const FIELD_NAME = /^@([\w.$-]+)$/;
const TEMPLATE = /\{\{\s*([\w.$-]+)\s*\}\}/g;

const formatValue = v => (v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

/** Fills one layer subtree from a record. Returns how many layers changed. */
export function applyRecord(page, rootId, record, opts = {}) {
  let changed = 0;
  const walk = (id) => {
    const n = page.nodes[id];
    if (!n) return;
    const named = (n.name || '').match(FIELD_NAME)?.[1];
    if (n.text) {
      // Remember the original template once, so a refresh can re-fill it.
      if (!n.dataBinding && (named || TEMPLATE.test(n.text.content || ''))) n.dataBinding = { template: named ? `{{${named}}}` : n.text.content };
      TEMPLATE.lastIndex = 0;
      if (n.dataBinding?.template) {
        const next = n.dataBinding.template.replace(TEMPLATE, (_, f) => formatValue(getPath(record, f)));
        if (next !== n.text.content) { n.text.content = next; changed++; }
      }
    } else if (named) {
      const raw = formatValue(getPath(record, named));
      const url = opts.mapUrl ? opts.mapUrl(raw) : raw;
      if (/^(https?:|data:image\/|\/)/.test(raw)) {
        n.style ||= {};
        const fills = n.style.fills || (n.style.fills = []);
        const idx = fills.findIndex(f => f.type === 'image');
        if (idx >= 0) { if (fills[idx].url !== url) { fills[idx] = { ...fills[idx], url }; changed++; } }
        else { fills.unshift({ type: 'image', url, scaleMode: 'fill', opacity: 1 }); changed++; }
      }
    }
    (n.childIds || []).forEach(walk);
  };
  walk(rootId);
  return changed;
}

/** The fields a design asks for (from `@field` names and `{{field}}` templates). */
export function boundFields(page, rootId) {
  const fields = new Set();
  const walk = (id) => {
    const n = page.nodes[id];
    if (!n) return;
    const named = (n.name || '').match(FIELD_NAME)?.[1];
    if (named) fields.add(named);
    const tpl = n.dataBinding?.template || n.text?.content || '';
    for (const m of tpl.matchAll(TEMPLATE)) fields.add(m[1]);
    (n.childIds || []).forEach(walk);
  };
  walk(rootId);
  return [...fields];
}

/**
 * Applies records to a frame or Repeat Grid. On a grid, one record per cell
 * (rows grow to fit, and shrink to the data when `fit` is set).
 * @returns {{ layers: number, records: number, cells?: number }}
 */
export function applyRecords(page, frameId, records, makeId, { fit = true, mapUrl } = {}) {
  const frame = page.nodes[frameId];
  if (!frame || !records?.length) return { layers: 0, records: records?.length || 0 };
  if (isRepeatGrid(frame)) {
    const g = frame.repeatGrid;
    const rows = Math.ceil(records.length / g.cols);
    if (rows > g.rows || (fit && rows !== g.rows)) { g.rows = Math.max(1, rows); syncRepeatGrid(page, frameId, makeId); }
    let layers = 0;
    frame.childIds.forEach((cellId, i) => { if (records[i]) layers += applyRecord(page, cellId, records[i], { mapUrl }); });
    return { layers, records: records.length, cells: frame.childIds.length };
  }
  return { layers: applyRecord(page, frameId, records[0], { mapUrl }), records: records.length };
}

/** XD-style: a list of values dropped on one layer of a grid. */
export { fillGridLayer };
