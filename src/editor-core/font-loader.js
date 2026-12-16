/**
 * Loads the fonts a document needs into the page, so the canvas draws them:
 *
 *  - from this computer, through the Local Font Access API (Chrome and Edge:
 *    `window.queryLocalFonts()`, which asks the person's permission once);
 *  - from Google Fonts, on request, for families published there;
 *  - from font files the person picks (.ttf, .otf, .woff, .woff2), kept in
 *    this browser (IndexedDB) so they load again on the next visit.
 *
 * Every loaded face is registered with `document.fonts` under the family name
 * the document uses, with the weight and style of the file, so canvas text
 * such as `600 12px "Open Sans"` picks it up.
 */

const DB_NAME = 'designforge-fonts';
const STORE = 'files';
const GOOGLE_KEY = 'designforge.googleFonts';

const WEIGHT_WORDS = [
  [/thin|hairline/i, 100], [/extra\s*-?light|ultra\s*-?light/i, 200], [/semi\s*-?bold|demi\s*-?bold/i, 600],
  [/extra\s*-?bold|ultra\s*-?bold/i, 800], [/black|heavy/i, 900], [/light/i, 300], [/medium/i, 500], [/bold/i, 700]
];

/** "SemiBold Italic" → { weight: 600, style: 'italic' }. */
export function faceFromStyleName(name = '') {
  let weight = 400;
  for (const [re, w] of WEIGHT_WORDS) if (re.test(name)) { weight = w; break; }
  return { weight, style: /italic|oblique/i.test(name) ? 'italic' : 'normal' };
}

const clean = family => String(family || '').split(',')[0].trim().replace(/^['"]+|['"]+$/g, '').trim();
const same = (a, b) => clean(a).toLowerCase() === clean(b).toLowerCase();
const compact = s => clean(s).toLowerCase().replace(/[\s_-]+/g, '');

/**
 * Weight and style stored in a TrueType/OpenType file (OS/2 usWeightClass and
 * fsSelection), or null for other formats (WOFF/WOFF2 are compressed).
 */
export function sfntFace(bytes) {
  if (!bytes || bytes.length < 12) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = view.getUint32(0);
  if (tag !== 0x00010000 && tag !== 0x4f54544f && tag !== 0x74727565) return null; // TrueType, 'OTTO', 'true'
  const tables = view.getUint16(4);
  for (let i = 0; i < tables; i++) {
    const rec = 12 + i * 16;
    if (rec + 16 > bytes.length) return null;
    if (view.getUint32(rec) !== 0x4f532f32) continue; // 'OS/2'
    const offset = view.getUint32(rec + 8);
    if (offset + 64 > bytes.length) return null;
    const weight = view.getUint16(offset + 4);
    const fsSelection = view.getUint16(offset + 62);
    return { weight: weight >= 1 && weight <= 1000 ? weight : 400, style: fsSelection & 1 ? 'italic' : 'normal' };
  }
  return null;
}

/** The face a font file holds: from its OS/2 table, else from its file name. */
export function faceOfFile(name, bytes) {
  return sfntFace(bytes) || faceFromStyleName(String(name || '').replace(/\.(ttf|otf|woff2?)$/i, ''));
}

/** Google Fonts CSS2 URL for a family and the weights a document uses. */
export function googleFontsUrl(family, weights = []) {
  const name = encodeURIComponent(clean(family)).replace(/%20/g, '+');
  const list = [...new Set(weights.map(w => Number(w) || 400))].sort((a, b) => a - b);
  const axis = list.length ? `:wght@${list.join(';')}` : '';
  return `https://fonts.googleapis.com/css2?family=${name}${axis}&display=swap`;
}

// ─── IndexedDB (uploaded font files) ─────────────────────────────────────────

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('This browser cannot store font files.')); return; }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function dbAll() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}
async function dbPut(record) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// ─── Loader ──────────────────────────────────────────────────────────────────

export class FontLoader {
  constructor({ fontSet = typeof document !== 'undefined' ? document.fonts : null } = {}) {
    this.fontSet = fontSet;
    this.loaded = new Map(); // lower-case family → source ('system' | 'google' | 'file')
  }

  /** Whether `window.queryLocalFonts` exists (Chrome and Edge on desktop). */
  get canReadSystemFonts() {
    return typeof window !== 'undefined' && typeof window.queryLocalFonts === 'function';
  }

  /** 'granted' | 'prompt' | 'denied' | 'unsupported' for local font access. */
  async systemPermission() {
    if (!this.canReadSystemFonts) return 'unsupported';
    try {
      const status = await navigator.permissions.query({ name: 'local-fonts' });
      return status.state;
    } catch {
      return 'prompt';
    }
  }

  sourceOf(family) { return this.loaded.get(clean(family).toLowerCase()) || null; }

  /** Whether a face for the family has been registered with the page. */
  hasFace(family) {
    if (this.loaded.has(clean(family).toLowerCase())) return true;
    if (!this.fontSet) return false;
    for (const face of this.fontSet) if (same(face.family, family)) return true;
    return false;
  }

  async addFace(family, source, descriptors) {
    if (typeof FontFace === 'undefined' || !this.fontSet) throw new Error('This browser cannot load fonts.');
    const face = new FontFace(clean(family), source, descriptors);
    await face.load();
    this.fontSet.add(face);
    return face;
  }

  /**
   * Loads the given families from this computer. Returns which were loaded and
   * which are not installed. Asks for permission the first time; call it from
   * a click when the permission is not yet granted.
   */
  async loadFromSystem(families) {
    const wanted = [...new Set(families.map(clean).filter(Boolean))];
    if (!this.canReadSystemFonts) {
      return { loaded: [], notFound: wanted, unsupported: true };
    }
    let fonts;
    try {
      fonts = await window.queryLocalFonts();
    } catch (err) {
      const denied = err?.name === 'NotAllowedError' || err?.name === 'SecurityError';
      return { loaded: [], notFound: wanted, denied, error: denied ? 'Font access was not allowed.' : String(err?.message || err) };
    }
    const loaded = [], notFound = [];
    for (const family of wanted) {
      // Families are matched by name; "OpenSans-SemiBold" style PostScript names too.
      const matches = fonts.filter(f => same(f.family, family) || compact(f.postscriptName).startsWith(`${compact(family)}-`) || compact(f.family) === compact(family));
      if (!matches.length) { notFound.push(family); continue; }
      let count = 0;
      for (const f of matches) {
        try {
          const bytes = await (await f.blob()).arrayBuffer();
          const face = faceOfFile(f.style, new Uint8Array(bytes));
          await this.addFace(family, bytes, { weight: String(face.weight), style: face.style });
          count++;
        } catch {
          // A face that cannot be read is skipped; the others still load.
        }
      }
      if (count) { this.loaded.set(family.toLowerCase(), 'system'); loaded.push(family); } else notFound.push(family);
    }
    return { loaded, notFound };
  }

  /** Loads a family from Google Fonts; the weights are the ones the document uses. */
  async loadFromGoogle(family, weights = []) {
    const name = clean(family);
    let css = null;
    for (const url of [googleFontsUrl(name, weights), googleFontsUrl(name)]) {
      try {
        const res = await fetch(url);
        if (res.ok) { css = await res.text(); break; }
      } catch {
        throw new Error('Google Fonts could not be reached. Check the connection and try again.');
      }
    }
    if (!css || !/@font-face/.test(css)) throw new Error(`"${name}" is not available on Google Fonts.`);
    if (typeof document !== 'undefined') {
      const style = document.createElement('style');
      style.dataset.googleFont = name;
      style.textContent = css;
      document.head.appendChild(style);
    }
    const list = weights.length ? [...new Set(weights)] : [400];
    await Promise.all(list.map(w => this.fontSet?.load(`${w} 16px "${name}"`).catch(() => null)));
    this.loaded.set(name.toLowerCase(), 'google');
    this.rememberGoogle(name);
    return { family: name };
  }

  rememberGoogle(family) {
    try {
      const list = new Set(JSON.parse(localStorage.getItem(GOOGLE_KEY) || '[]'));
      list.add(family);
      localStorage.setItem(GOOGLE_KEY, JSON.stringify([...list]));
    } catch { /* storage unavailable */ }
  }

  /**
   * Loads font files the person picked as the given family. Each file is one
   * face (weight and style read from the file); they are kept for next time.
   */
  async loadFiles(family, files) {
    const name = clean(family);
    const faces = [];
    for (const file of Array.from(files || [])) {
      if (!/\.(ttf|otf|woff2?)$/i.test(file.name)) throw new Error(`${file.name} is not a font file (.ttf, .otf, .woff or .woff2).`);
      if (file.size > 20 * 1024 * 1024) throw new Error(`${file.name} is larger than 20 MB.`);
      const bytes = new Uint8Array(await file.arrayBuffer());
      const face = faceOfFile(file.name, bytes);
      try {
        await this.addFace(name, bytes.buffer, { weight: String(face.weight), style: face.style });
      } catch {
        throw new Error(`${file.name} could not be read as a font.`);
      }
      faces.push({ file: file.name, ...face });
      try {
        await dbPut({ id: `${name.toLowerCase()}|${face.weight}|${face.style}|${file.name}`, family: name, weight: face.weight, style: face.style, name: file.name, bytes });
      } catch { /* the face still works for this session */ }
    }
    this.loaded.set(name.toLowerCase(), 'file');
    return { family: name, faces };
  }

  /**
   * On start: fonts uploaded earlier and Google families loaded earlier, plus
   * the document's families from this computer when access was already
   * granted (no prompt). Returns the families that were loaded.
   */
  async restore(documentFamilies = []) {
    const families = [];
    try {
      for (const rec of await dbAll()) {
        try {
          await this.addFace(rec.family, rec.bytes.buffer || rec.bytes, { weight: String(rec.weight), style: rec.style });
          this.loaded.set(rec.family.toLowerCase(), 'file');
          families.push(rec.family);
        } catch { /* skip unreadable records */ }
      }
    } catch { /* no IndexedDB */ }
    try {
      for (const family of JSON.parse(localStorage.getItem(GOOGLE_KEY) || '[]')) {
        if (!documentFamilies.some(f => same(f, family))) continue; // only what this document uses
        try { await this.loadFromGoogle(family); families.push(family); } catch { /* offline */ }
      }
    } catch { /* storage unavailable */ }
    if (documentFamilies.length && (await this.systemPermission()) === 'granted') {
      const pending = documentFamilies.filter(f => !this.hasFace(f));
      if (pending.length) families.push(...(await this.loadFromSystem(pending)).loaded);
    }
    return [...new Set(families)];
  }
}
