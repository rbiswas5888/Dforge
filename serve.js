/**
 * DesignForge AI - Lightweight Local Development Server
 * Serves static files with correct MIME types for ES modules & sandboxed previews
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CollabHub } from './src/collab/server/collab_hub.js';
import { handleLlmGateway, publicProviderStatus } from './src/ai/server/llm_gateway.js';
import { createAiConnect } from './src/ai/server/setup.js';
import { createDesignFilesApi } from './src/engine/server/design_files.js';
import { handleSnapshotRequest } from './src/engine/importer/snapshot_proxy.js';
import { handleRenderRequest } from './src/engine/importer/snapshot_render.js';
import { createLocalMcp } from './src/mcp/agent/local.js';
import { createAgentPlatform } from './src/mcp/agent/platform.js';
import { createReviewApi } from './src/mcp/agent/review_api.js';
import { remoteConfigFromEnv, MCP_PATH } from './src/mcp/remote/config.js';
import { createRemoteMcp } from './src/mcp/remote/remote.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load local (gitignored) secrets — AI provider keys and endpoints — from
// .env.local, then .env, if present (see .env.example). Values already in the
// environment take precedence. Secrets are read only here, on the server; the
// browser is told whether a key is set, never its value.
for (const envFile of ['.env.local', '.env']) {
  const envPath = path.join(__dirname, envFile);
  if (fs.existsSync(envPath)) {
    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const k = line.slice(0, eq).trim();
      let v = line.slice(eq + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
      }
      if (process.env[k] === undefined) process.env[k] = v;
    }
  }
}


const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3001;
const HOST = process.env.HOST || '0.0.0.0';
// Production (NODE_ENV=production, e.g. the Docker image) serves the built
// app from dist/ and does not load Vite. Development compiles on request.
const PRODUCTION = process.env.NODE_ENV === 'production';
const STATIC_ROOT = PRODUCTION ? path.join(__dirname, 'dist') : __dirname;
if (PRODUCTION && !fs.existsSync(path.join(STATIC_ROOT, 'index.html'))) {
  console.error('dist/index.html is missing. Build the app first with "npm run build".');
  process.exit(1);
}
const vite = PRODUCTION ? null : await (await import('vite')).createServer({
  appType: 'custom',
  server: {
    middlewareMode: true,
    hmr: false,
    allowedHosts: true
  }
});
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf'
};

const previewSessions = new Map();

function serveStaticFile(req, res) {
  let reqPath = decodeURIComponent(req.url.split('?')[0]);
  if (reqPath === '/' || reqPath === '') {
    reqPath = '/index.html';
  }
  if (reqPath === '/preview' || reqPath === '/preview/') {
    reqPath = '/preview.html';
  }

  const filePath = path.join(STATIC_ROOT, reqPath);
  const resolvedDir = path.resolve(STATIC_ROOT);
  const resolvedFile = path.resolve(filePath);

  if (resolvedFile !== resolvedDir && !resolvedFile.startsWith(resolvedDir + path.sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('403 Forbidden');
    return;
  }

  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('404 Not Found');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';

    // Built assets have content hashes in their names, so they can be cached for good.
    const hashedAsset = PRODUCTION && reqPath.startsWith('/assets/');
    res.writeHead(200, {
      'Content-Type': contentType,
      ...(PRODUCTION ? { 'X-Content-Type-Options': 'nosniff' } : { 'Access-Control-Allow-Origin': '*' }),
      ...(hashedAsset
        ? { 'Cache-Control': 'public, max-age=31536000, immutable' }
        : { 'Cache-Control': 'no-cache, no-store, must-revalidate', 'Pragma': 'no-cache', 'Expires': '0' })
    });

    fs.createReadStream(filePath).pipe(res);
  });
}

function parseJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (body.length > 25 * 1024 * 1024) {
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      if (!body.trim()) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, data) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS'
  });
  res.end(JSON.stringify(data));
}

function sendJsonNoStore(res, statusCode, data) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

function redactSensitiveFields(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  const sanitized = Array.isArray(obj) ? [] : {};
  const SENSITIVE_KEYS = ['password', 'creditcard', 'cvv', 'cardnumber', 'ssn', 'secret', 'token', 'auth'];
  for (const [k, v] of Object.entries(obj)) {
    const lower = k.toLowerCase();
    if (SENSITIVE_KEYS.some(sk => lower.includes(sk))) {
      sanitized[k] = '[REDACTED]';
    } else if (typeof v === 'object' && v !== null) {
      sanitized[k] = redactSensitiveFields(v);
    } else {
      sanitized[k] = v;
    }
  }
  return sanitized;
}

const server = http.createServer(async (req, res) => {
  const pathOnly = req.url.split('?')[0];

  // Remote MCP (OAuth from your identity provider): see docs/agent-native/REMOTE_MCP.md.
  if (pathOnly === MCP_PATH) {
    if (remoteMcp) return remoteMcp.handle(req, res);
    return sendJsonNoStore(res, 404, { error: 'Remote MCP is off on this server. Agents on this machine use /api/mcp.' });
  }
  if (pathOnly.startsWith('/.well-known/oauth-protected-resource')) {
    if (remoteMcp?.isMetadataPath(pathOnly)) return remoteMcp.handleMetadata(req, res);
    return sendJsonNoStore(res, 404, { error: 'Not found' });
  }

  // CORS Preflight
  if (req.method === 'OPTIONS' && !req.url.startsWith('/api/llm/') && !req.url.startsWith('/api/snapshot') && !req.url.startsWith('/api/mcp') && !req.url.startsWith('/api/agents/') && !req.url.startsWith('/api/ai/') && !req.url.startsWith('/api/auth/') && !req.url.startsWith('/api/files')) {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS, PUT, DELETE'
    });
    res.end();
    return;
  }

  // Snapshot from URL: fetches a page's HTML for the browser to turn into layers.
  // Snapshot a website in a real browser (src/engine/importer/snapshot_render.js).
  if (req.url.startsWith('/api/snapshot/render') && await handleRenderRequest(req, res)) return;
  if (req.url === '/api/snapshot' || req.url.startsWith('/api/snapshot?') || req.url.startsWith('/api/snapshot/asset?') || req.url.startsWith('/api/snapshot/data?')) {
    return handleSnapshotRequest(req, res);
  }

  // Real-Time Multi-User Collaboration API Endpoints (Section 7)
  if (req.url.startsWith('/api/collab')) {
    const parsedUrl = new URL(req.url, `http://${req.headers.host || '127.0.0.1:3001'}`);
    let body = {};
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      body = await parseJsonBody(req).catch(() => ({}));
    }
    const result = collabHub.handleHttpRequest(req, res, parsedUrl.pathname, parsedUrl.searchParams, body);
    if (result) {
      return sendJson(res, result.status, result.body);
    }
    return sendJson(res, 404, { success: false, message: 'Collab endpoint not found' });
  }

  // Preview API Endpoints (Blueprint Section 11)
  if (req.url.startsWith('/api/preview')) {
    const parsedUrl = new URL(req.url, `http://${req.headers.host || '127.0.0.1:3001'}`);
    const pathname = parsedUrl.pathname;

    try {
      // POST /api/preview/session - Create new session
      if (pathname === '/api/preview/session' && req.method === 'POST') {
        const body = await parseJsonBody(req);
        const sessionId = 'prev_' + Math.random().toString(36).substring(2, 10);
        const token = 'tok_' + Math.random().toString(36).substring(2, 12);
        const ttlSeconds = body.ttlSeconds || 86400; // 24 hours default
        const expiresAt = Date.now() + ttlSeconds * 1000;

        const session = {
          sessionId,
          token,
          name: body.name || 'Untitled Mobile Preview',
          flowId: body.flowId || null,
          devicePreset: body.devicePreset || 'iphone_15_pro',
          documentSnapshot: body.documentSnapshot || null,
          revision: 1,
          createdAt: Date.now(),
          expiresAt,
          events: []
        };
        previewSessions.set(sessionId, session);

        return sendJson(res, 201, {
          success: true,
          sessionId,
          token,
          previewUrl: `/preview.html?session=${sessionId}&token=${token}`,
          expiresAt
        });
      }

      // Match /api/preview/session/:sessionId or /api/preview/:sessionId
      const sessionMatch = pathname.match(/^\/api\/preview\/(?:session\/)?([a-zA-Z0-9_-]+)(\/events)?$/);
      if (sessionMatch) {
        const sessionId = sessionMatch[1];
        const isEventsRoute = sessionMatch[2] === '/events';
        const session = previewSessions.get(sessionId);

        if (!session || session.expiresAt < Date.now()) {
          return sendJson(res, 404, { success: false, error: 'Session not found or expired' });
        }

        // Usability Events Route
        if (isEventsRoute) {
          if (req.method === 'POST') {
            const body = await parseJsonBody(req);
            const sanitized = redactSensitiveFields(body);
            sanitized.receivedAt = Date.now();
            session.events.push(sanitized);
            return sendJson(res, 200, { success: true, count: session.events.length });
          }
          if (req.method === 'GET') {
            return sendJson(res, 200, { success: true, sessionId, count: session.events.length, events: session.events });
          }
        }

        // Session Retrieval & Update
        if (req.method === 'GET') {
          return sendJson(res, 200, {
            success: true,
            session: {
              sessionId: session.sessionId,
              name: session.name,
              flowId: session.flowId,
              devicePreset: session.devicePreset,
              documentSnapshot: session.documentSnapshot,
              revision: session.revision,
              createdAt: session.createdAt,
              expiresAt: session.expiresAt
            }
          });
        }

        if (req.method === 'PUT') {
          const body = await parseJsonBody(req);
          if (body.documentSnapshot) session.documentSnapshot = body.documentSnapshot;
          if (body.flowId !== undefined) session.flowId = body.flowId;
          if (body.devicePreset) session.devicePreset = body.devicePreset;
          session.revision += 1;
          return sendJson(res, 200, { success: true, revision: session.revision });
        }
      }

      return sendJson(res, 404, { success: false, error: 'API route not found' });
    } catch (err) {
      return sendJson(res, 500, { success: false, error: err.message });
    }
  }

  // Streamable HTTP Gateway for DF-MCP Server (Specification Section 8)
  // MCP (official SDK, Streamable HTTP): this machine only; every write goes through the patch service.
  if (req.url === '/api/mcp' || req.url.startsWith('/api/mcp?')) {
    return localMcp.handle(req, res);
  }

  // Review of agent work by the file's owner (owner key + same origin).
  if (req.url.startsWith('/api/agents/') && await reviewApi(req, res)) return;

  // Sign-in (OIDC) and AI connections: keys, chat, models, token calculator,
  // OpenRouter OAuth. See src/ai/server/ai_api.js and identity.js.
  if (await aiConnect.identity.handle(req, res)) return;
  if (await aiConnect.api.handle(req, res)) return;
  // Design files saved to DF_DESIGN_FILES_DIR (src/engine/server/design_files.js).
  if (await designFiles.handle(req, res)) return;

  // Which AI providers have a key in .env.local (never the key or endpoint).
  if (req.url === '/api/ai/defaults') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ providers: publicProviderStatus(process.env) }));
    return;
  }

  // Hosted AI gateway (Anthropic, OpenAI, Gemini, Mistral, ...): attaches the
  // key from .env.local server-side. See src/ai/server/llm_gateway.js.
  if (req.url.startsWith('/api/llm/')) {
    try {
      if (await handleLlmGateway(req, res, { resolveCredentials: aiConnect.api.gatewayCredentials, onUsage: aiConnect.api.gatewayUsage })) return;
    } catch (err) {
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' });
      if (!res.writableEnded) res.end(JSON.stringify({ error: `AI gateway error: ${err.message}` }));
      return;
    }
  }

  const requestPath = req.url.split('?')[0];
  if (requestPath === '/') req.url = req.url.replace('/', '/index.html');
  if (requestPath === '/preview' || requestPath === '/preview/') {
    req.url = req.url.replace(requestPath, '/preview.html');
  }

  // Directly serve stylesheets and font/image assets so browser receives pure MIME types without Vite wrapping
  if (requestPath.endsWith('.css') || req.headers.accept?.includes('text/css') || requestPath.endsWith('.woff2') || requestPath.endsWith('.woff') || requestPath.endsWith('.png') || requestPath.endsWith('.svg') || requestPath.endsWith('.ico')) {
    serveStaticFile(req, res);
    return;
  }

  if (!vite) {
    serveStaticFile(req, res);
    return;
  }

  vite.middlewares(req, res, error => {
    if (error) {
      console.error('Vite middleware error:', error);
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain' });
      if (!res.writableEnded) res.end('Internal Server Error');
      return;
    }
    serveStaticFile(req, res);
  });
});

// Shared files, owner-key hashes and share links live in .collab-data/ (git-ignored).
// COLLAB_DATA_DIR moves it; COLLAB_DATA_DIR=off keeps everything in memory.
const collabDataDir = process.env.COLLAB_DATA_DIR === 'off' ? null : path.resolve(__dirname, process.env.COLLAB_DATA_DIR || '.collab-data');
const collabHub = new CollabHub(server, { path: '/ws/collab', dataDir: collabDataDir });
// AI keys (encrypted), built-in usage and sign-in sessions; keys never reach the browser.
const aiConnect = await createAiConnect({ dataDir: collabDataDir, rootDir: __dirname });
const designFiles = createDesignFilesApi({ rootDir: __dirname, identity: aiConnect.identity });
const agentPlatform = createAgentPlatform({ hub: collabHub });
const localMcp = createLocalMcp({ platform: agentPlatform });
const remoteConfig = remoteConfigFromEnv(process.env);
if (remoteConfig.enabled && remoteConfig.problems.length) {
  console.error(`Remote MCP is on (DF_REMOTE_MCP) but not set up:\n- ${remoteConfig.problems.join('\n- ')}`);
  process.exit(1);
}
const remoteMcp = remoteConfig.enabled ? createRemoteMcp({ platform: agentPlatform, config: remoteConfig }) : null;
const reviewApi = createReviewApi(agentPlatform, { remote: remoteMcp });
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    collabHub.flushAll();
    Promise.allSettled([localMcp.closeAll(), remoteMcp?.closeAll()]).finally(() => process.exit(0));
  });
}

let currentPort = PORT;

function startServer(portToTry) {
  currentPort = portToTry;
  server.listen(portToTry, HOST, () => {
    console.log(`⚡ DesignForge AI server running at http://localhost:${portToTry}/ and http://127.0.0.1:${portToTry}/${PRODUCTION ? ' (production build)' : ''}`);
    if (remoteMcp) console.log(`   Remote MCP: ${remoteConfig.resource} (identity provider: ${remoteConfig.issuer})`);
  });
}

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE' && !PRODUCTION) {
    currentPort += 1;
    console.warn(`⚠️ Port ${currentPort - 1} in use, trying port ${currentPort}...`);
    startServer(currentPort);
  } else {
    console.error('Server error:', err);
    if (PRODUCTION) process.exit(1);
  }
});

server.on('close', () => vite?.close());

startServer(currentPort);
