# Remote MCP: connecting agents from outside this machine

DesignForge has two MCP endpoints:

| Endpoint | Who uses it | How it decides who you are |
|---|---|---|
| `/api/mcp` (local) | Agents on the same computer: Claude Code, Cursor, `bin/df-mcp.js` | Only this machine and the app's own origin are allowed. The caller acts for the person at this computer. |
| `/mcp` (remote) | Agents elsewhere: claude.ai connectors, hosted agents, teammates' tools | An OAuth access token from your identity provider, plus a grant from the file's owner |

The remote endpoint is **off** unless you turn it on.

## How access works

1. **The agent signs in.** The MCP client asks for a token from your identity provider (IdP). DesignForge never sees a password.
2. **DesignForge checks the token on every request.** The token must be:
   - a JWT signed with one of the provider's published keys;
   - signed with a public-key algorithm (RS256, ES256, PS256 or EdDSA by default; HS256 and `none` are always refused);
   - issued by your issuer, for this server's audience;
   - not expired, and with a subject (`sub`).
3. **The token's scopes set the most it can do.**
   - `design:read` is required.
   - `design:write` lets the agent change files.
   - `design:destructive` is needed before the agent can even propose deletes.
   - Scopes can come from `scope`, `scp` or Auth0's `permissions` claim.
4. **The file's owner decides which files it can reach.**
   - The owner adds a connection in DesignForge: **Agents → Remote connections**.
   - A connection names one person (their `sub`), or everyone in one organization, and sets Can view, Can edit, or Can edit and delete.
   - What the agent may do is the connection's access *and* the token's scopes. A token never widens a connection.
5. **Changes follow the file's mode** (Suggest, Assisted or Autonomous). Deletes and token edits always wait for the owner's approval.

**Removing a connection takes effect on the agent's next call.** If it was that person's last connection, their open sessions are also closed. Every sign-in refusal, session, connection change and agent change is written to the audit log (`<data dir>/audit/`). Tokens are never logged.

### Organizations

Set `DF_OIDC_TENANT_CLAIM` to the claim that holds the organization id.
- Auth0 and WorkOS use `org_id`.
- Clerk's v2 session tokens use `o.id`: dots reach nested claims.

A connection is tied to one organization. The same user id signed in under another organization gets nothing. "Everyone in an organization" connections require the organization id.

## Settings

Put these in the environment, or in `.env.local` when running with `npm start`. Never commit them.

| Variable | Required | Meaning |
|---|---|---|
| `DF_REMOTE_MCP` | yes | `on` to enable `/mcp` |
| `DF_PUBLIC_URL` | yes | The address people use, e.g. `https://designforge.example.com`. Must be https; http is allowed only for localhost. |
| `DF_OIDC_ISSUER` | yes | Your provider's issuer, exactly as it appears in tokens' `iss` |
| `DF_OIDC_AUDIENCE` | no | Expected `aud`. Default: `DF_PUBLIC_URL` + `/mcp` |
| `DF_OIDC_JWKS_URI` | no | The provider's key set. Default: read from the issuer's discovery document. |
| `DF_OIDC_TENANT_CLAIM` | no | Organization claim. Default: `org_id` |
| `DF_OIDC_ALGORITHMS` | no | Accepted algorithms. Default: `RS256,ES256,PS256,EdDSA` |
| `DF_REMOTE_ALLOWED_ORIGINS` | no | Browser-based MCP clients allowed to call `/mcp` (CORS), comma separated |
| `DF_REMOTE_RATE_LIMIT` | no | Requests per minute per signed-in caller. Default: 120 |
| `DF_TRUST_PROXY` | no | `on` to read client addresses from `X-Forwarded-For`. Set it only behind your own proxy. |

If `DF_REMOTE_MCP=on` and a required setting is missing or unsafe, the server refuses to start and says which one.

The server publishes OAuth protected-resource metadata (RFC 9728) at `/.well-known/oauth-protected-resource/mcp`. A request without a token gets `401` with a `WWW-Authenticate` header that points there, so MCP clients can find your provider and sign the person in.

## Setting up your identity provider

Every provider needs the same four things:

1. **An API (resource)** whose identifier is your MCP URL (`https://designforge.example.com/mcp`), or set `DF_OIDC_AUDIENCE` to match whatever audience the provider puts in tokens.
2. **JWT access tokens.** Some providers issue opaque tokens by default; DesignForge can only check JWTs.
3. **The scopes** `design:read`, `design:write` and optionally `design:destructive`, defined on that API.
4. **A way for MCP clients to register.** Clients such as claude.ai and Claude Code expect dynamic client registration. If your provider does not offer it, pre-register a client and give its id to the people connecting.

Provider notes. These are starting points; check your provider's current documentation, because console names and options change.

- **Auth0.** Create an API with the MCP URL as its identifier, and add the three permissions. Enable RBAC and "Add Permissions in the Access Token". Enable dynamic client registration on the tenant if your clients need it. Issuer: `https://<tenant>.<region>.auth0.com/` (with the trailing slash). For organizations, use Auth0 Organizations; the claim is `org_id`.
- **WorkOS (AuthKit).** Supports MCP clients, including dynamic client registration. Use your AuthKit domain as the issuer and configure the audience to match the MCP URL. The organization claim is `org_id`.
- **Clerk.** Use Clerk's OAuth applications with dynamic client registration enabled, and choose JWT access tokens. For organizations, use `o.id` (session token v2) or `org_id`, whichever your tokens carry.
- **Okta, Keycloak, Entra ID and other OIDC providers.** Any provider that signs JWT access tokens with published keys works. Set `DF_OIDC_JWKS_URI` if its discovery document is not at `<issuer>/.well-known/openid-configuration`.

Status: this has been tested end to end against a local test provider, which uses real RSA keys, a discovery document and a JWKS (see `tests/test_remote_mcp.js`). It has not yet been run against a hosted Auth0, Clerk or WorkOS tenant.

## Running it

### Docker

```sh
npm run build            # optional locally; the image builds the app itself
docker build -t designforge .
docker run -p 3001:3001 -v designforge-data:/data --env-file .env.production designforge
```

- The image runs as an unprivileged user and serves the built app from `dist/`, without Vite.
- Files, grants and the audit log are kept in `/data`; mount a volume there.
- Secrets come from `--env-file` at run time and are never copied into the image (`.dockerignore` excludes `.env*`).
- Put the container behind your HTTPS proxy or load balancer, and set `DF_PUBLIC_URL` to the public https address.

**The local endpoint inside a container.** `/api/mcp` accepts only requests from inside the container itself, so agents on the host or the network are refused. Use `/mcp` for them.

**AI provider keys inside a container.** The server's AI keys are used only for requests from the same machine. Requests through Docker's network come from another address. If people reach the editor through the container, set `DF_ALLOW_REMOTE_SERVER_KEYS=1`, but only on a network you trust.

### Without Docker

```sh
npm run build
NODE_ENV=production node serve.js     # or: npm run start:prod
```

## Connecting an agent

Give people the MCP URL, `https://designforge.example.com/mcp`. Then the file's owner adds them under **Agents → Remote connections**.

- **Claude Code:** `claude mcp add --transport http designforge https://designforge.example.com/mcp`, then run `/mcp` in Claude Code to sign in.
- **claude.ai:** add a custom connector with the MCP URL, then sign in when asked.
- **Other MCP clients:** any client that supports Streamable HTTP and OAuth for MCP servers.

To find a person's user id, look in your provider's user list. It is the `sub` claim in their tokens; for Auth0, for example, `auth0|64f…`.

## What remote agents cannot do

- Grant themselves access, change a file's mode, or approve, keep or revert changes. Those actions need the owner's key, which only the owner's browser holds.
- Delete layers or change design tokens without the owner's approval, whatever their scopes.
- Reach a file, or another organization's file, that nobody granted them.
