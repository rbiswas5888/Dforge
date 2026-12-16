#!/usr/bin/env node
// @ts-check
/**
 * DesignForge MCP over STDIO, for clients that start a local process
 * (Claude Code, Claude Desktop, Cursor, VS Code).
 *
 * It does not hold a document of its own: it forwards every request to the
 * running DesignForge server's MCP endpoint (http://localhost:3001/api/mcp by
 * default; set DESIGNFORGE_URL to change it). So the agent works on the same
 * files you have open, through the same checks, and you see its changes live.
 *
 * Nothing but MCP messages is written to stdout; diagnostics go to stderr.
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  ListToolsRequestSchema, CallToolRequestSchema,
  ListResourcesRequestSchema, ListResourceTemplatesRequestSchema, ReadResourceRequestSchema,
  ListPromptsRequestSchema, GetPromptRequestSchema
} from '@modelcontextprotocol/sdk/types.js';

const BASE = (process.env.DESIGNFORGE_URL || 'http://localhost:3001').replace(/\/$/, '');
const ENDPOINT = new URL(`${BASE}/api/mcp`);
const log = (...a) => process.stderr.write(`[designforge-mcp] ${a.join(' ')}\n`);

/** @type {Client|null} */
let upstream = null;
/** @type {Promise<Client>|null} */
let connecting = null;

async function connectUpstream() {
  if (upstream) return upstream;
  if (connecting) return connecting;
  connecting = (async () => {
    const client = new Client({ name: 'designforge-stdio-bridge', version: '2.0.0' });
    client.onclose = () => { upstream = null; };
    try {
      await client.connect(new StreamableHTTPClientTransport(ENDPOINT));
    } catch (err) {
      throw new Error(`DesignForge is not reachable at ${BASE} (${err.message}). Start it with "npm start" in the DesignForge folder, or set DESIGNFORGE_URL.`);
    } finally {
      connecting = null;
    }
    upstream = client;
    log(`connected to ${ENDPOINT.href}`);
    return client;
  })();
  return connecting;
}

/** Runs a request upstream, reconnecting once if the session expired. */
async function forward(fn) {
  try {
    return await fn(await connectUpstream());
  } catch (err) {
    if (/session|404|closed/i.test(String(err?.message))) {
      upstream = null;
      return fn(await connectUpstream());
    }
    throw err;
  }
}

let instructions;
try {
  const c = await connectUpstream();
  instructions = c.getInstructions();
} catch (err) {
  log(err.message); // still start, so the client shows a clear error per request
}

const server = new Server(
  { name: 'designforge', version: '2.0.0' },
  { capabilities: { tools: {}, resources: {}, prompts: {} }, instructions }
);

server.setRequestHandler(ListToolsRequestSchema, (req) => forward(c => c.listTools(req.params)));
server.setRequestHandler(CallToolRequestSchema, (req) => forward(c => c.callTool(req.params)));
server.setRequestHandler(ListResourcesRequestSchema, (req) => forward(c => c.listResources(req.params)));
server.setRequestHandler(ListResourceTemplatesRequestSchema, (req) => forward(c => c.listResourceTemplates(req.params)));
server.setRequestHandler(ReadResourceRequestSchema, (req) => forward(c => c.readResource(req.params)));
server.setRequestHandler(ListPromptsRequestSchema, (req) => forward(c => c.listPrompts(req.params)));
server.setRequestHandler(GetPromptRequestSchema, (req) => forward(c => c.getPrompt(req.params)));

await server.connect(new StdioServerTransport());
const shutdown = async () => { try { await upstream?.close(); } finally { process.exit(0); } };
process.stdin.on('end', shutdown);
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
