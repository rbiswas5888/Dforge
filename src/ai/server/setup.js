// @ts-check
/**
 * Builds the AI connection services for serve.js: APP_SECRET, the key store
 * (with its optional Google Drive copy), sign-in, prices and the AI API.
 */
import path from 'node:path';
import { loadAppSecret, deriveKey } from './secrets.js';
import { createKeyStore } from './key_store.js';
import { createDriveBackup, driveConfigFromEnv, mirrorStoreToDrive } from './drive_backup.js';
import { createIdentity } from './identity.js';
import { createPricing } from './pricing.js';
import { createAiApi } from './ai_api.js';

/**
 * @param {{ env?: Record<string, string|undefined>, dataDir: string|null, rootDir: string,
 *           fetchImpl?: typeof fetch, log?: (m: string) => void }} options
 */
export async function createAiConnect({ env = process.env, dataDir, rootDir, fetchImpl = globalThis.fetch, log = console.warn }) {
  const secret = loadAppSecret(env, dataDir, { warn: log });
  const encryptionKey = deriveKey(secret, 'ai-key-encryption');
  const signingKey = deriveKey(secret, 'cookie-signing');
  const store = await createKeyStore({ env, dataDir, warn: log });

  let drive = null;
  const driveConfig = driveConfigFromEnv(env);
  if (driveConfig && 'problem' in driveConfig) log(`Google Drive copy of the AI key store is off: ${driveConfig.problem}`);
  else if (driveConfig) {
    const backup = createDriveBackup({ ...driveConfig, encryptionKey: deriveKey(secret, 'drive-backup'), fetchImpl });
    drive = await mirrorStoreToDrive(store, backup, { log });
  }

  const identity = createIdentity({ env, signingKey, fetchImpl });
  const overrides = env.DF_AI_PRICES_FILE ? path.resolve(rootDir, env.DF_AI_PRICES_FILE) : path.join(rootDir, 'config', 'ai-prices.json');
  const pricing = createPricing({ fetchImpl, overridesFile: overrides });
  const api = createAiApi({ env, store, identity, pricing, encryptionKey, signingKey, fetchImpl });
  return { store, identity, pricing, api, drive, storeKind: store.kind };
}
