// @ts-check
/**
 * Optional encrypted copy of the AI key store in a Google Drive folder.
 *
 *   DF_AI_STORE_DRIVE_FOLDER=<folder link or id>
 *   GOOGLE_SERVICE_ACCOUNT_FILE=/path/to/service-account.json   (or GOOGLE_SERVICE_ACCOUNT_JSON='{...}')
 *
 * A sharing link alone does not let a server write to a folder: share the
 * folder with the service account's e-mail address as an Editor.
 *
 * The whole store is encrypted again (AES-256-GCM, a key derived from
 * APP_SECRET for this purpose) before upload, so the Drive copy reveals
 * nothing, not even user ids, without APP_SECRET. On start, when the local
 * store is empty (a new machine or container), it is restored from Drive.
 */
import fs from 'node:fs';
import { SignJWT, importPKCS8 } from 'jose';
import { encrypt, decrypt } from './secrets.js';

const FILE_NAME = 'designforge-ai-store.enc';
const SCOPE = 'https://www.googleapis.com/auth/drive';
const DRIVE = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';

/** The folder id in a Drive link (`/folders/<id>`, `?id=<id>`), or the value itself. */
export function parseDriveFolderId(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  const fromPath = text.match(/\/folders\/([A-Za-z0-9_-]{10,})/);
  if (fromPath) return fromPath[1];
  try {
    const id = new URL(text).searchParams.get('id');
    if (id) return id;
  } catch { /* not a URL */ }
  return /^[A-Za-z0-9_-]{10,}$/.test(text) ? text : '';
}

/**
 * @param {Record<string, string|undefined>} env
 * @returns {{ folderId: string, credentials: { client_email: string, private_key: string, token_uri?: string } } | { problem: string } | null}
 */
export function driveConfigFromEnv(env) {
  const raw = String(env.DF_AI_STORE_DRIVE_FOLDER || '').trim();
  if (!raw) return null;
  const folderId = parseDriveFolderId(raw);
  if (!folderId) return { problem: 'DF_AI_STORE_DRIVE_FOLDER is not a Drive folder link or id.' };
  let json = String(env.GOOGLE_SERVICE_ACCOUNT_JSON || '').trim();
  if (!json && env.GOOGLE_SERVICE_ACCOUNT_FILE) {
    try { json = fs.readFileSync(env.GOOGLE_SERVICE_ACCOUNT_FILE, 'utf8'); } catch (err) { return { problem: `Cannot read GOOGLE_SERVICE_ACCOUNT_FILE: ${/** @type {Error} */ (err).message}` }; }
  }
  if (!json) return { problem: 'DF_AI_STORE_DRIVE_FOLDER is set but no service account is: set GOOGLE_SERVICE_ACCOUNT_FILE (a key file) and share the folder with its e-mail as Editor.' };
  try {
    const credentials = JSON.parse(json);
    if (!credentials.client_email || !credentials.private_key) throw new Error('client_email or private_key missing');
    return { folderId, credentials };
  } catch (err) {
    return { problem: `The Google service account JSON is not valid: ${/** @type {Error} */ (err).message}` };
  }
}

/**
 * @param {{ folderId: string, credentials: { client_email: string, private_key: string, token_uri?: string },
 *           encryptionKey: Buffer, fetchImpl?: typeof fetch }} options
 */
export function createDriveBackup({ folderId, credentials, encryptionKey, fetchImpl = globalThis.fetch }) {
  /** @type {{ token: string, exp: number } | null} */
  let cached = null;
  let fileId = '';

  async function accessToken() {
    if (cached && cached.exp - 60 > Date.now() / 1000) return cached.token;
    const tokenUri = credentials.token_uri || 'https://oauth2.googleapis.com/token';
    const key = await importPKCS8(credentials.private_key, 'RS256');
    const now = Math.floor(Date.now() / 1000);
    const assertion = await new SignJWT({ scope: SCOPE })
      .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
      .setIssuer(credentials.client_email).setAudience(tokenUri)
      .setIssuedAt(now).setExpirationTime(now + 3600).sign(key);
    const res = await fetchImpl(tokenUri, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) throw new Error(`Google sign-in for the service account failed (${res.status}): ${data.error_description || data.error || 'no token'}`);
    cached = { token: data.access_token, exp: now + Number(data.expires_in || 3600) };
    return cached.token;
  }

  async function call(url, init = {}) {
    const res = await fetchImpl(url, { ...init, headers: { ...(init.headers || {}), authorization: `Bearer ${await accessToken()}` } });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const hint = res.status === 404 ? ' Share the folder with the service account e-mail as Editor.' : '';
      throw new Error(`Google Drive answered ${res.status}.${hint} ${text.slice(0, 200)}`.trim());
    }
    return res;
  }

  async function findFile() {
    if (fileId) return fileId;
    const q = `'${folderId}' in parents and name = '${FILE_NAME}' and trashed = false`;
    const res = await call(`${DRIVE}/files?${new URLSearchParams({ q, fields: 'files(id,modifiedTime)', orderBy: 'modifiedTime desc', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true' })}`);
    const data = await res.json();
    fileId = data.files?.[0]?.id || '';
    return fileId;
  }

  return {
    folderId,
    /** Encrypts and uploads the snapshot, creating the file the first time. */
    async upload(snapshot) {
      const body = encrypt(encryptionKey, JSON.stringify(snapshot), FILE_NAME);
      const id = await findFile();
      if (id) {
        await call(`${UPLOAD}/files/${id}?uploadType=media&supportsAllDrives=true`, { method: 'PATCH', headers: { 'content-type': 'text/plain' }, body });
        return id;
      }
      const boundary = `df${Date.now().toString(36)}`;
      const multipart = [
        `--${boundary}`, 'Content-Type: application/json; charset=UTF-8', '',
        JSON.stringify({ name: FILE_NAME, parents: [folderId], mimeType: 'text/plain', description: 'DesignForge AI key store (encrypted with APP_SECRET)' }),
        `--${boundary}`, 'Content-Type: text/plain', '', body, `--${boundary}--`, ''
      ].join('\r\n');
      const res = await call(`${UPLOAD}/files?uploadType=multipart&supportsAllDrives=true&fields=id`, { method: 'POST', headers: { 'content-type': `multipart/related; boundary=${boundary}` }, body: multipart });
      fileId = (await res.json()).id || '';
      return fileId;
    },
    /** The snapshot stored in Drive, or null when there is none. */
    async download() {
      const id = await findFile();
      if (!id) return null;
      const res = await call(`${DRIVE}/files/${id}?alt=media&supportsAllDrives=true`);
      return JSON.parse(decrypt(encryptionKey, (await res.text()).trim(), FILE_NAME));
    }
  };
}

/**
 * Keeps a store mirrored to Drive: restores it on start when it is empty, then
 * uploads (debounced) after every change. Failures are logged, never thrown:
 * the local store stays the source of truth.
 * @param {import('./key_store.js').KeyStore} store
 * @param {ReturnType<typeof createDriveBackup>} backup
 * @param {{ delayMs?: number, log?: (m: string) => void }} [options]
 */
export async function mirrorStoreToDrive(store, backup, { delayMs = 2000, log = console.warn } = {}) {
  let restoring = false;
  if (await store.isEmpty()) {
    try {
      const snapshot = await backup.download();
      if (snapshot) {
        restoring = true;
        await store.importSnapshot(snapshot);
        restoring = false;
        log('AI key store restored from the Google Drive copy.');
      }
    } catch (err) {
      restoring = false;
      log(`Could not restore the AI key store from Google Drive: ${/** @type {Error} */ (err).message}`);
    }
  }
  /** @type {ReturnType<typeof setTimeout>|null} */
  let timer = null;
  let pending = Promise.resolve();
  const flush = () => {
    timer = null;
    pending = pending.then(async () => {
      try { await backup.upload(await store.exportSnapshot()); } catch (err) { log(`Could not update the Google Drive copy of the AI key store: ${/** @type {Error} */ (err).message}`); }
    });
    return pending;
  };
  store.onChange = () => {
    if (restoring) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, delayMs);
    timer.unref?.();
  };
  return { flush: () => { if (timer) clearTimeout(timer); return flush(); } };
}
