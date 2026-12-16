// @ts-check
/**
 * Server secrets: the APP_SECRET, keys derived from it, AES-256-GCM
 * encryption for stored API keys, and signed values for cookies.
 *
 * APP_SECRET comes from the environment. When it is not set, a random one is
 * created once in the data folder (mode 0600) so a local install works out of
 * the box; set APP_SECRET on any shared server so the keys stay readable after
 * the data folder is moved or restored.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const SALT = 'designforge-ai-connect';

/**
 * @param {Record<string, string|undefined>} env
 * @param {string|null} dataDir
 * @param {{ warn?: (message: string) => void }} [options]
 * @returns {string}
 */
export function loadAppSecret(env, dataDir, { warn = console.warn } = {}) {
  const fromEnv = String(env.APP_SECRET || '').trim();
  if (fromEnv) {
    if (fromEnv.length < 16) warn('APP_SECRET is shorter than 16 characters; use a long random value.');
    return fromEnv;
  }
  if (!dataDir) return crypto.randomBytes(32).toString('base64url');
  const file = path.join(dataDir, 'app-secret');
  try {
    return fs.readFileSync(file, 'utf8').trim();
  } catch {
    fs.mkdirSync(dataDir, { recursive: true });
    const secret = crypto.randomBytes(32).toString('base64url');
    fs.writeFileSync(file, `${secret}\n`, { mode: 0o600 });
    warn(`APP_SECRET is not set: created one in ${file}. Set APP_SECRET on shared servers.`);
    return secret;
  }
}

/**
 * A 32-byte key for one purpose (HKDF-SHA256), so the encryption key and the
 * cookie-signing key are never the same.
 * @param {string} secret
 * @param {string} purpose
 */
export function deriveKey(secret, purpose) {
  return Buffer.from(crypto.hkdfSync('sha256', Buffer.from(secret, 'utf8'), SALT, purpose, 32));
}

/**
 * AES-256-GCM. `aad` binds the ciphertext to its owner and provider, so a
 * record copied to another user or provider does not decrypt.
 * @param {Buffer} key
 * @param {string} plaintext
 * @param {string} [aad]
 * @returns {string} `v1.<base64url(iv | tag | ciphertext)>`
 */
export function encrypt(key, plaintext, aad = '') {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  if (aad) cipher.setAAD(Buffer.from(aad, 'utf8'));
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return `v1.${Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url')}`;
}

/**
 * Throws when the value was changed, encrypted with another key (for example
 * after APP_SECRET changed) or bound to another owner.
 * @param {Buffer} key
 * @param {string} value
 * @param {string} [aad]
 */
export function decrypt(key, value, aad = '') {
  const [version, data] = String(value || '').split('.');
  if (version !== 'v1' || !data) throw new Error('Unknown ciphertext format');
  const raw = Buffer.from(data, 'base64url');
  if (raw.length < 28) throw new Error('Ciphertext too short');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
  if (aad) decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}

/**
 * `<payload>.<hmac>` for cookies. The payload is readable, not secret.
 * @param {Buffer} key
 * @param {unknown} value
 */
export function sign(key, value) {
  const payload = Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
  const mac = crypto.createHmac('sha256', key).update(payload).digest('base64url');
  return `${payload}.${mac}`;
}

/**
 * The signed value, or null when the signature does not match or `exp`
 * (seconds) has passed.
 * @param {Buffer} key
 * @param {string|undefined|null} token
 * @param {number} [nowSeconds]
 * @returns {any}
 */
export function verify(key, token, nowSeconds = Math.floor(Date.now() / 1000)) {
  const [payload, mac] = String(token || '').split('.');
  if (!payload || !mac) return null;
  const expected = crypto.createHmac('sha256', key).update(payload).digest();
  const given = Buffer.from(mac, 'base64url');
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  try {
    const value = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (value && typeof value.exp === 'number' && value.exp < nowSeconds) return null;
    return value;
  } catch {
    return null;
  }
}

/** RFC 7636 S256 code challenge. */
export function pkceChallenge(verifier) {
  return crypto.createHash('sha256').update(verifier).digest('base64url');
}

/** A 32-byte verifier (43 base64url characters). */
export function pkceVerifier() {
  return crypto.randomBytes(32).toString('base64url');
}

// ------------------------------------------------------------------ cookies

/** @param {string|undefined} header */
export function parseCookies(header) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const part of String(header || '').split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    try { out[name] = decodeURIComponent(part.slice(eq + 1).trim()); } catch { /* malformed */ }
  }
  return out;
}

/**
 * @param {string} name
 * @param {string} value
 * @param {{ maxAge?: number, path?: string, secure?: boolean, sameSite?: 'Lax'|'Strict' }} [options]
 */
export function cookie(name, value, { maxAge, path: cookiePath = '/', secure = false, sameSite = 'Lax' } = {}) {
  return [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${cookiePath}`,
    'HttpOnly',
    `SameSite=${sameSite}`,
    secure ? 'Secure' : '',
    maxAge !== undefined ? `Max-Age=${Math.max(0, Math.floor(maxAge))}` : ''
  ].filter(Boolean).join('; ');
}

/** Adds a Set-Cookie header without dropping ones already set. */
export function appendCookie(res, value) {
  const prev = res.getHeader('Set-Cookie');
  res.setHeader('Set-Cookie', prev ? [...(Array.isArray(prev) ? prev : [String(prev)]), value] : [value]);
}
