# DesignForge AI — Professional AI-Native Design Platform & React Compiler

DesignForge AI is an advanced desktop-class visual design, prototyping, and design-to-code platform combining the object-level vector precision of Figma, the interactive website building and responsive animation of Framer, and an intelligent proprietary AI design engine that translates design intent directly into validated, editable document operations and production-grade React components.
https://github.com/rbiswas5888/Dforge/wiki


MVP1 - https://designforgeai.netlify.app/


---

## ⚡ Key Highlights

1. **Deterministic Canonical Scene Graph**
   - Strictly conforms to `document-v1.schema.json`.
   - Complete scene graph supporting Frames, Sections, Rectangles, Ellipses, Text, Vector paths, and Component instances.
   - Preserves stable UUIDs, parent-child relationships, typography, fill/stroke/shadow styling, and responsive layout configurations.

2. **60 FPS Infinite Canvas 2D Engine**
   - Infinite two-dimensional coordinate space with subpixel precision and `devicePixelRatio` scaling.
   - Smooth viewport pan and zoom (0.05× to 32×).
   - Real-time direct manipulation: selection bounding box with 8 interactive resize handles and rotation handle.
   - Smart alignment snapping guides (magenta snap lines for center, left, right, top, bottom edges).
   - Multi-selection marquee box.
   - Double-click inline text editing.

3. **Auto Layout & Responsive Flexbox Engine**
   - Horizontal and Vertical stacks with configurable gaps, padding (top, right, bottom, left), alignments (start, center, end), and justifications (start, center, space-between).
   - Real-time world bounds calculation and parent offset propagation.

4. **Cross-Platform Keyboard Shortcuts**
   - Full parity with standard industry workflows across macOS (`⌘`, `⌥`), Windows, and Linux (`Ctrl`, `Alt`).
   - `⌘Z` (Undo), `⌘⇧Z` (Redo), `⌘D` (Duplicate), `Del`/`Backspace` (Delete), `⌘A` (Select All), `⌘S` (Save Native `.dforge`), `⌘⇧E` (Export React), `⌘⇧K` (AI Assistant), `F` (Frame), `R` (Rectangle), `O` (Ellipse), `T` (Text), `V` (Select), `Space` (Hand Pan), `?` (Shortcut cheat sheet).

5. **Proprietary AI Design Engine**
   - Understands document context: selected objects, active tokens, page hierarchy.
   - Generates typed, structured `DesignPlan` operations (`createTree`, `updateNode`, `applyLayout`, `applyTheme`).
   - Supports natural language prompts:
     - *"Create a SaaS pricing table with 3 tiers"*
     - *"Create modern hero landing section with CTA"*
     - *"Create authentication login card with SSO"*
     - *"Apply dark theme tokens"*
     - *"Make layout vertical stack with 16px gap"*
     - *"Generate mobile responsive screen (375px)"*
   - Visual change diff preview before applying.
   - Zero-dependency local deterministic generator works 100% offline with zero cloud latency, plus optional cloud provider gateway.

6. **Deterministic Design-to-React Compiler**
   - Emits clean, production-ready React 18/19 + TypeScript (`.tsx`) components.
   - Generates `package.json`, `tsconfig.json`, `README.md`, `src/tokens/tokens.ts`, `src/App.tsx`, and component files.
   - Zero runtime dependency on DesignForge AI in exported projects.
   - **Embedded Live React Preview**: Renders compiled components in a sandboxed iframe inside the application!

7. **Framer-Inspired Prototype Simulator**
   - Interactive player with device bezels: Desktop (1440px), Tablet (768px), and Mobile (375px).
   - Real-time click/hover interactive feedback.

8. **Local-First Storage & Ownership**
   - Debounced autosave to local browser storage so work is never lost.
   - Native `.dforge` project file export and upload/import with 100% fidelity.

   [page@825f5485994a3beef4bbc5ce6a6de5ed.webm](https://github.com/user-attachments/assets/15d1a505-baaa-4a0b-a634-5e976ebf1996)


 <img width="1440" height="900" alt="24_editor_canvas_tools_verified" src="https://github.com/user-attachments/assets/8ef0001b-4720-4fd3-a9d4-da07feaf30ec" />
<img width="1440" height="900" alt="20_editor_canvas_loaded" src="https://github.com/user-attachments/assets/e5151da2-91df-40b1-a7a6-a3358748ceb3" />
<img width="1440" height="900" alt="19_project_settings_members_table" src="https://github.com/user-attachments/assets/b04d4e7e-2e2f-44bd-bab9-82c3ace4c799" />
<img width="1440" height="900" alt="16_workspace_projects_listing" src="https://github.com/user-attachments/assets/022f000c-89a3-4a41-9ff3-488b6a8563f1" />
<img width="390" height="844" alt="12_mobile_forgot_password_modal" src="https://github.com/user-attachments/assets/7bae8593-91a1-4749-b15f-5ffeb97e2617" />
<img width="390" height="844" alt="11_mobile_standard_login" src="https://github.com/user-attachments/assets/668b5949-6546-4dcc-af56-25dca450bad8" />
<img width="1440" height="900" alt="08_desktop_sign_out_complete" src="https://github.com/user-attachments/assets/e863d0c2-ff49-4733-b357-593af31669ca" />
<img width="1440" height="900" alt="06_desktop_credentials_filled" src="https://github.com/user-attachments/assets/34a1c546-614a-4a47-a6bd-3e9457d1b898" />
<img width="1440" height="900" alt="04_desktop_login_incorrect_password" src="https://github.com/user-attachments/assets/b1eadcd2-60b3-4d89-84f4-947b5d1e0d57" />
<img width="1440" height="900" alt="01_desktop_login_initial" src="https://github.com/user-attachments/assets/870fa9f7-6f40-4bcc-aba4-552752dfe651" />

---

## 🚀 Running DesignForge AI

From the repository root:

```bash
npm install
npm start      # http://localhost:3001
npm test
```

The `designforge-ai/` folder is an older copy of the app and is not the current version.

## 💾 Saving design files to a folder

The app saves as you work in the browser. To also keep every design file on
disk, set a folder in `.env.local` and restart:

```bash
DF_DESIGN_FILES_DIR="/path/to/Local storage"
```

Each file is written as `<Project>/<File>.dforge`, a few seconds after each
change. When the app opens, it reads the folder back: files that are newer there
(or new, such as a `.dforge` you copied in) appear in the workspace. A file open
in the editor is never replaced. Files deleted in the app move to `.deleted/`.
Settings shows **Saved to Local storage** when the folder is in use. On a shared
server, each signed-in person gets `users/<id>/` inside the folder.

## 🌐 Snapshot a website

**Snapshot from URL** opens the page in headless Chrome on the server, so its
scripts run. It then copies every box the browser draws into editable layers,
along with the page's fonts. This needs Playwright, which `npm install`
installs, and a browser: Google Chrome if it is installed, or else
`npx playwright install chromium`.

Every request the page makes goes through the server's guard. Private and
metadata addresses are blocked, WebSockets are closed, and each snapshot is
capped at 80 MB. Without a browser (for example in the Docker image), the
snapshot falls back to the page's HTML alone, and its scripts do not run.

## 🤖 Connecting AI

Every AI request goes through the server (`/api/ai/*` and `/api/llm/*`). Keys
never reach the browser. In **Settings › Security & AI › Choose your AI**, people
pick a vendor (OpenAI, Anthropic, Google DeepMind, Meta, Mistral, DeepSeek, xAI,
Cursor). Each card offers the real ways to sign in to that vendor; **Use** then
switches the AI designer to that vendor's best model on the live list.

OpenAI, Anthropic and Cursor have no "sign in with your account" for other apps
(ChatGPT and Claude subscriptions cover their own apps only). Their cards say
so, and offer GitHub Models or OpenRouter instead, or an API key under
**Advanced**.

| Way | How it works | Server setup |
| --- | --- | --- |
| **Sign in with Google** | Gemini, with the person's Google account (OAuth with PKCE; the token is refreshed before it expires and saved encrypted). | `GOOGLE_AI_OAUTH_CLIENT_ID` and `_SECRET` |
| **Sign in with GitHub** | GitHub Models: GPT, Llama, Mistral, DeepSeek and Grok through the person's GitHub account. | `GITHUB_MODELS_OAUTH_CLIENT_ID` and `_SECRET` (a GitHub App with Models: read) |
| **OpenRouter** | "Connect OpenRouter" runs OAuth with PKCE; the key it returns is saved encrypted for that person. One account reaches most models. | none |
| **Ollama** | Free, on the person's computer. Found automatically when `http://localhost:11434` answers within 1.5 s. | `OLLAMA_URL` if it runs elsewhere |
| **Built-in** | The server's own keys (`ANTHROPIC_API_KEY` and so on), capped at `BUILTIN_DAILY_LIMIT_USD` per person per UTC day (default $1; `0` turns them off). | keys in `.env.local` |
| **Paste a key** | Cleaned (spaces, quotes, `Bearer`, `NAME=`, invisible characters; each fix is listed), checked against the provider's key prefix, tested by listing models, then saved with AES-256-GCM. | `APP_SECRET` |

The order for each request: the person's own key, then the built-in key, else a
"Connect an account" message. Provider errors (bad key, no credit, unknown
model, rate limit, provider down, server not running) come back as plain
sentences with a link to fix them.

**Sign-in.** Keys belong to a person. On a shared server, set an OpenID Connect
provider (`DF_OIDC_ISSUER`, `DF_OIDC_CLIENT_ID`, and `APP_URL`; register
`APP_URL/api/auth/callback`). Without one, only the person at the computer
running the server (localhost) can connect, as the single user "This computer".

**Storage.** Encrypted keys and usage go to `.collab-data/ai-store.json`
(`DF_AI_STORE=file`, the default) or SQLite (`DF_AI_STORE=sqlite`, Node 22.5+).
You can also keep an encrypted copy in a Google Drive folder: set
`DF_AI_STORE_DRIVE_FOLDER` (the folder's link or id) and
`GOOGLE_SERVICE_ACCOUNT_FILE`, then share the folder with the service account's
e-mail as Editor. A new or empty server restores from that copy.

**Models, tokens and cost.** Model lists are loaded live from each provider
(`GET /api/ai/models`); only `DEFAULT_MODEL` and each provider's default are
named in code. `POST /api/ai/tokens` counts tokens **exactly** (the provider's
count endpoint), with a **tokenizer** (o200k_base for OpenAI-style models) or as
an **estimate**, and prices them from OpenRouter's price list (cached 6 hours;
override in `config/ai-prices.json`). The AI panel shows a live meter, the cost
of each reply and a running total; Settings has a calculator that compares
models.

All settings are in [`.env.example`](.env.example).
