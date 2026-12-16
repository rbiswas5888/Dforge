# Agent-native DesignForge: Phase 0 architecture audit and plan

Date: 4 December 2026
Branch: `feature/master-restoration-collaboration`
Scope: what exists today that the agent-native and remote MCP work can build on, what has to change, and the order of work.

## 1. Summary

DesignForge already has most of the parts the brief asks for. They are not wired together, and the MCP layer does not work with real clients.

- **The MCP servers cannot be used by any standard MCP client.** The official SDK client (v1.32.2) rejects both the STDIO and HTTP servers at `tools/list`: all 76 tools report `outputSchema: null`, which the protocol does not allow. Both servers are hand-written JSON-RPC that speaks protocol version `2024-11-05`.
- **The STDIO server edits a document nobody sees.** `bin/df-mcp.js` creates a fresh in-memory document at start-up. It is not connected to the open app, to saved files or to the server's project store.
- **The HTTP endpoint `/api/mcp` is open to the network and to any website.** It has no authentication, it answers every origin (`Access-Control-Allow-Origin: *`), and the server listens on all interfaces. It also edits its own private document, so writes are lost.
- **Some MCP "connectors" are mock-ups.** The filesystem connector serves hard-coded sample specs. `git_commit` returns a random commit id and `success: true` without touching git.
- **There is no server-side identity.** Sign-in (`src/engine/auth_service.js`) is client-side, with demo accounts whose passwords are in the source and a simulated SSO. OAuth for remote agents needs real accounts on the server.
- **The good news: a server-side document store already exists.** The collaboration hub (`src/collab/server/collab_hub.js`) keeps a versioned copy of every open project and saves it to disk (`COLLAB_DATA_DIR`). It applies layer-level patches (`applyDocPatch`) and broadcasts them to every open editor, which merges them without breaking undo (`src/engine/remote_edits.js`). The browser joins it automatically with the document's id. **This is the spine for both local and remote MCP:** an agent's change made through the hub appears live in any open canvas and is saved even if no canvas is open.

## 2. Inventory

| Area | Where | State | Reuse |
|---|---|---|---|
| Document model, `.dforge` | `src/engine/document.js`, `dforge_package.js`, `storage.js` | Mature; v2 packages validated by tests | Single source of truth, unchanged |
| Command engine | `src/engine/commands.js` (`CommandEngine`) | `execute`, `transact` (one undo step), undo/redo, subscribe; about 40 typed operations (add, delete, move, reparent, group, align, auto layout, components) | Basis of the shared command layer. It runs in Node too, which is how the MCP servers use it. |
| AI operations | `src/ai/operations.js`, `validator.js`, `types.js` | Typed operations (CreateNode, UpdateNode, CreatePage, CreatePrototypeConnection…), validated, executed as one undo step | Becomes the patch operation vocabulary; no second format |
| AI providers | `src/ai/providers/*`, `src/ai/server/llm_gateway.js` | Anthropic, OpenAI, Gemini behind a server gateway; keys only in `.env.local` | Provider-independent agent runtime |
| Agent workflows (in-app) | `src/ui/ai_agent_workflows.js` | Scoped edits, directions, comments for the agent, progress on canvas | Lead/specialist agents build on these |
| Collaboration hub | `src/collab/server/collab_hub.js`, `src/collab/client/*` | Rooms, roles (owner/lead/editor/viewer), owner key, invites, persisted project copy, doc versions, soft leases | Server document store, sync, roles |
| Comments | `doc.comments`, `src/ui/comment_threads.js` | Pinned to layers, replies, resolve | Feedback for agents (as untrusted data) |
| Version history | `src/engine/version_history.js` | Named versions | Checkpoints and restore |
| Prototype engine | `src/engine/prototype.js`, `prototyping/`, `editor-core/advanced-prototype-engine.js` | Interactions, flows, variables, conditions, overlays, player | Prototype tools |
| React compiler | `src/compiler/*` | Targets: `react-vite-ts`, `react-vite-js`, `react-cssmodules`, `react-tailwind`; plus SwiftUI and Compose compilers | Export tools. It does **not** target Next.js, React Query or Zustand, so the MCP will not claim them. |
| Linter | `src/engine/linter.js` | Design lint rules | Visual QA (rule part) |
| Renderer | `src/engine/renderer.js` (canvas 2D, browser) | Browser only | Screenshots need a headless browser on the server (Playwright is already a dev dependency) |
| MCP server | `src/mcp/server/design_server.js` (+ `df_mcp_extensions.js`, `ide_mcp_extensions.js`) | 76 tool definitions, resources, prompts, permission scopes, audit log | Tool logic is reusable. The protocol layer is replaced with the official SDK. |
| MCP transports | `bin/df-mcp.js`, `serve.js` `/api/mcp` | Hand-written; rejected by the official client | Replaced |
| MCP permissions/audit | `src/mcp/security/permissions.js`, `audit.js` | Scope model, in-memory audit | Scope names reused; audit made persistent |
| In-app MCP hub UI | `src/mcp/ui/hub.js` | Connects to servers through in-memory transports | Extended into the Connections panel |
| Sign-in | `src/engine/auth_service.js` | Client-side demo accounts, simulated SSO | Kept for the local app; remote needs real accounts |
| Hosting | `vercel.json` (static `dist/`), `serve.js` (Node, Vite middleware, WebSocket) | Vercel serves static files only; the collaboration hub, LLM gateway and MCP need `serve.js` running | The remote service must run where `serve.js` can run (not static hosting) |
| Language | Plain JavaScript ES modules, no build step for the server | No TypeScript in `src/` | See decision 3 |

## 3. Gaps against the brief

| Brief requirement | Gap |
|---|---|
| Real MCP connectivity (STDIO + Streamable HTTP) | Neither server passes the official client's handshake. No session ids, no `notifications/initialized` handling, no SSE/progress, old protocol version. |
| Local MCP connects to the running app | STDIO server uses a private in-memory document |
| One controlled execution layer | MCP writes call `CommandEngine` directly with no version check, approval, idempotency or attribution |
| Patches: base version, stale rejection, idempotency, rollback | Hub has a doc version but no per-patch base-version check; no idempotency keys |
| Suggest / Assisted / Autonomous modes, approval | Some tools set `requiresApproval`, but nothing stops them |
| Agent branches / proposals | None |
| Remote OAuth, tenants, revocation | No server-side accounts or tokens |
| Audit log | In memory only, lost at restart |
| Visual QA with real screenshots | Renderer is browser-only; no server capture |
| Agent workspace, connections, change review UI | Partial: AI panel and MCP hub exist; no review, attribution or activity timeline |
| Design-intent memory | `src/engine/learning.js` records preferences locally; not project-scoped, not reviewable |

## 4. Target architecture

```
External agents (Claude Code, Codex, Cursor, …)       DesignForge app (browser)
   │ STDIO               │ Streamable HTTP + OAuth            │ WebSocket (existing)
   ▼                     ▼                                    ▼
bin/df-mcp.js ──────► DesignForge server (serve.js, or standalone `server/` for cloud)
 (local: forwards to     ├─ MCP gateway (official SDK): tools · resources · prompts
  the local server with  ├─ Auth: accounts, OAuth 2.1 + PKCE, tokens, revocation
  a per-machine key)     ├─ Agent sessions, tasks (status, progress, cancel)
                         ├─ Patch service ◄── one entry point for every write
                         │    base version → validate → policy/approval → proposal or apply
                         │    → transaction → history + audit → broadcast
                         ├─ Project store (collab hub's persisted documents, per tenant)
                         ├─ Engines in Node: CommandEngine, AI operations, linter, compiler
                         └─ Screenshot worker (headless browser running the real renderer)
```

Principles kept from the brief:
- **One document.** Agents edit the hub's stored `.dforge` document; there is no second format.
- **One execution layer.** A single patch service handles writes from MCP, the in-app agents and bulk operations. Manual canvas edits keep using `CommandEngine`; they already reach the hub as patches.
- **Proposals are layers on the same document.** An agent proposal is a pending patch set, shown on the canvas as a preview; approval applies it as one undo step.
- **Local and remote share the same tool registry.** STDIO is a thin bridge to the local server, so there is one implementation.

## 5. Plan

Each phase ends with tests run against the official MCP SDK client, plus the existing unit and browser suites.

| Phase | Delivers | Proven by |
|---|---|---|
| 1. Close the open endpoint; patch service | `/api/mcp` limited to the same machine and same origin until auth exists. Patch service with base version, validation, idempotency key, all-or-nothing apply, attribution, persistent audit log; rollback via inverse patch. | Unit tests: stale patch rejected, retry not applied twice, failed op leaves document unchanged, rollback restores |
| 2. Real local MCP | Official SDK server; existing tools ported with valid schemas (Zod), pagination and depth limits; resources and prompts; STDIO bridge to the local server and the open project | Claude Code (or the SDK client) connects over STDIO, reads the open project, edits it, and the open canvas updates |
| 3. Proposals and review | Suggest/Assisted/Autonomous modes; proposals; approval for destructive ops; change review panel; attribution on canvas; activity history | Browser tests: approve, reject, revise, undo, restore |
| 4. Remote MCP | Streamable HTTP with sessions; accounts, OAuth 2.1 + PKCE (dynamic client registration), short-lived tokens, refresh rotation, revocation; tenant and project scopes; rate limits; Dockerfile; runs without any browser open | Protocol tests over HTTP; two tenants cannot see each other; expired/revoked tokens refused |
| 5. Agent workspace UI | Agent panel (chat, active agents, tasks, review, history); Connections settings with real verification | Browser tests |
| 6. Multi-agent | Lead agent and specialists (visual, system, layout, prototype, QA, engineering) using the existing providers; one combined proposal; design-intent memory (approved items only) | Workflow D run end-to-end with a stub provider; live provider once billing is restored |
| 7. Engine tools | Prototype, responsive, visual QA with real screenshots, compiler tools | Workflow E; screenshots in QA reports |
| 8. Production readiness | Security tests, load test, recovery, deployment and connection guides | Workflows A–F checklist |

### Honest limits to plan around
- **The Anthropic account has no credits**, so live multi-agent runs can't be verified until billing is restored. Logic is testable with a stub provider; another configured provider (OpenAI/Gemini) also works.
- **A cloud deployment can't be verified from here** without a host account. The service will be built and tested as a container locally; the final deploy needs your hosting choice and credentials.
- **Connecting Codex, Cursor or Antigravity** can only be documented from their published MCP configuration formats; only clients available on this machine can be tested.

## 6. Decisions (4 December 2026)

1. **Identity for remote agents: an external identity provider.** DesignForge validates tokens that the provider issues and acts as an OAuth protected resource. Which provider (Auth0, Clerk, WorkOS…) is still to be chosen before Phase 4.
2. **Hosting: a Docker container**, tested locally and deployable to any container host.
3. **Language: JavaScript with Zod schemas and type-checked JSDoc.** No server build step.
4. **`/api/mcp` locked now** to requests from the same machine and the app's own origin, until Phase 4 authentication replaces the lock.

## 7. Progress

### Phase 1: done (4 December 2026)

| Deliverable | Status | Where |
|---|---|---|
| `/api/mcp` limited to this machine and the app's origin | Implemented and tested. Requests from another origin, from a DNS-rebinding `Host`, or from a LAN address get 403; no CORS headers. | `src/mcp/security/local_guard.js`, `serve.js` |
| Patch schemas (Zod) for 19 operations | Implemented and tested | `src/engine/patch/schemas.js` |
| Operations run through the existing `CommandEngine` on a working copy | Implemented and tested | `src/engine/patch/apply_operations.js` |
| Integrity check (tree, cycles, positions, token references, prototype links); only new problems block a patch | Implemented and tested | `src/engine/patch/integrity.js` |
| Patch service: permissions, base version, idempotent retry, all-or-nothing, approval for destructive changes, history, rollback with conflict check | Implemented and tested | `src/engine/patch/patch_service.js` |
| Stores: memory, and the collaboration hub (saved to disk, sent live to open editors) | Implemented and tested | `src/engine/patch/stores.js`, `CollabHub.broadcastAgentPatch` |
| Persistent audit log with secret redaction | Implemented and tested | `src/engine/patch/audit_log.js` |
| Type checking of the new modules | `npm run typecheck` (TypeScript on `// @ts-check` files) | `tsconfig.check.json` |

Tests: `tests/test_patch_service.js` has 18 checks and is part of `npm test`. The full unit suite, `npm run typecheck` and the 74 browser checks pass.

The type check found a real defect during this phase. Reparenting would have written an undefined position, because `CommandEngine.reparentNodes` expects coordinates. It is fixed: layers now keep their place on the canvas. The integrity check also refuses any layer whose position or size is not a number.

**Known limits, to be closed in later phases:**
- **Nothing calls the patch service yet.** The MCP tools switch to it in Phase 2; the in-app AI and the review panel switch in Phase 3.
- **No approval path yet.** `approved: true` can only come from a person; the review panel that sends it is Phase 3.
- **The audit log is only read from memory.** Its files survive restarts, but entries from before a restart cannot be queried yet; that comes in Phase 4.
- **Rollback refuses rather than merges** when a later change touched the same layers.
- **Patch history is bounded** to the last 200 patches per project.

### Phase 2: done (4 December 2026)

| Deliverable | Status | Where |
|---|---|---|
| MCP server on the official SDK (`@modelcontextprotocol/sdk`), replacing the hand-written protocol layer | Implemented and tested with the SDK client | `src/mcp/agent/server.js` |
| Read tools with paging, and comment and layer text marked as untrusted content | 13 tools, 6 resources, 6 prompts | `src/mcp/agent/context.js`, `server.js` |
| Write tools on the patch service: `apply_design_patch`, one tool per operation, `create_frame`, `rollback_patch` | Implemented and tested | `server.js` |
| Code tools: `compile_react`, and `get_supported_technologies`, which names what is not supported (Next.js, React Router, React Query, Zustand) | Implemented | `server.js` |
| Streamable HTTP transport: sessions bound to the caller, size limit (413), idle expiry, session cap | Implemented and tested | `src/mcp/agent/http_transport.js` |
| `/api/mcp` edits the project open in the browser; the canvas updates live; the designer's undo leaves agent changes alone | Implemented; browser-tested | `src/mcp/agent/local.js`, `serve.js`, `tests/e2e/suites/agents.mjs` |
| `bin/df-mcp.js`: a STDIO bridge to the running server (no private in-memory document) | Implemented and tested | `bin/df-mcp.js` |

Verified with a real Claude Code client over STDIO: it listed the open project by name and version.

### Phase 3: done (4 December 2026)

| Deliverable | Status | Where |
|---|---|---|
| Execution modes per file: Suggest, Assisted (default), Autonomous. Deletes and token changes always wait for a person. | Implemented and tested | `src/engine/patch/proposals.js` |
| Proposals: an agent's change that waits for approval; approval rebases onto the current version or fails with a reason; revisions supersede; retries never double-propose | Implemented and tested | `proposals.js` |
| `get_proposals` tool: agents see their own proposals and the reason a person gave for rejecting them | Implemented and tested | `server.js` |
| Review API for people only: needs the file owner's key and the app's own origin | Implemented and tested | `src/mcp/agent/review_api.js` |
| Agents panel: mode switch; Approve, Reject (with reason), Keep, Revert, Show; activity; a badge with the count; live updates | Implemented; browser-tested in Chrome, Firefox and WebKit | `src/ui/agent_review_panel.js` |
| Canvas attribution: dashed outlines around layers agents changed that are still waiting for review | Implemented; browser-tested | `agent_review_panel.js` |
| Mode, proposals and decisions saved with the project; decisions in the audit log | Implemented and tested | `CollabHub` project file, audit log |

Tests: `tests/test_mcp_agent_server.js` (13 checks) and `tests/test_agent_review.js` (7 checks) are part of `npm test`. `npm run typecheck` is clean. All 77 browser checks pass in Chrome, Firefox and WebKit.

This phase fixed one existing defect. Pressing Escape anywhere hid the shared prompt dialog for the rest of the session, so later rename and URL prompts opened invisibly.

**Known limits:**
- **Only the file's owner can review.** That is the browser that first opened the file. People who joined from a share link see a message instead of the review list.
- **Undo is per person.** The designer's ⌘Z never undoes an agent's change. Revert in the Agents panel does.

### Phase 4: done (4 December 2026)

| Deliverable | Status | Where |
|---|---|---|
| Remote MCP endpoint `/mcp`, off unless `DF_REMOTE_MCP=on`; refuses to start when misconfigured | Implemented and tested | `src/mcp/remote/remote.js`, `config.js`, `serve.js` |
| OAuth token checks against any OIDC provider (Auth0, Clerk, WorkOS, ...): JWKS from discovery, issuer, audience, expiry, subject; public-key algorithms only | Implemented; tested with a local provider (real RSA keys, discovery, JWKS) | `src/mcp/remote/auth.js` |
| Protected-resource metadata (RFC 9728) and `401` with `WWW-Authenticate: resource_metadata` | Implemented and tested | `remote.js` |
| Per-project connection grants (a person, or everyone in an organization), created and revoked only by the owner; the token's scopes narrow a grant and never widen it; organizations kept apart | Implemented and tested | `src/mcp/remote/grants.js`, review API, Agents panel |
| Revocation on the next call; the person's open sessions are closed | Implemented and tested | `remote.js` |
| Sessions bound to the signed-in person; rate limits per caller and per address; allowed browser origins only (CORS) | Implemented and tested | `remote.js`, `rate_limit.js` |
| Audit of sign-in refusals, sessions and grant changes, without tokens | Implemented and tested | audit log |
| Production server without Vite (`NODE_ENV=production`, serves `dist/`), Dockerfile, `.dockerignore` | Implemented. Production build verified in Chrome with no errors; the Docker image was not built here (Docker is not installed) | `serve.js`, `Dockerfile` |
| Setup and connection guide | Written | `docs/agent-native/REMOTE_MCP.md` |

Tests: `tests/test_remote_mcp.js` (12 checks) is part of `npm test`. `npm run typecheck` is clean. All 78 browser checks pass in Chrome, Firefox and WebKit.

This phase fixed two existing defects:
- The production build requested the logo by its unhashed name, which returned 404.
- The review API answered 405 when two routes shared a path.

**Known limits:**
- **Not yet tried against a hosted identity provider.** The decision record names an external provider but not which one. The setup is generic OIDC, and `REMOTE_MCP.md` has notes for Auth0, Clerk and WorkOS.
- **Clients need a provider that supports their sign-in flow.** Most MCP clients expect dynamic client registration.
- **One server process.** Sessions and rate limits live in memory; running several replicas needs sticky sessions.
