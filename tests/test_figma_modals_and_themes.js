import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

console.log('--- 🧪 DesignForge AI: Figma Web Modal & Multi-Theme Verification Suite ---');

// 1. Verify index.html contains Figma Modals & Prompts
console.log('  ✓ 1. Validating Figma Universal Modal elements in index.html...');
const htmlPath = path.join(rootDir, 'index.html');
const html = fs.readFileSync(htmlPath, 'utf8');

assert(!html.includes('id="figmaPromptModal"'), 'Prompts are MUI dialogs now: the legacy #figmaPromptModal markup must stay removed');
assert(html.includes('id="figmaAiFloatingBar"'), 'Must have #figmaAiFloatingBar for floating AI prompt bar');
assert(!html.includes('id="figmaToastContainer"'), 'Toasts are rendered by the MUI ToastHost, not static markup');
assert(html.includes('data-tool="ai"'), 'Must have the AI assistant button in the tool dock (⌘J opens the prompt bar)');
assert(!html.includes('id="btnOpenFigmaAiPrompt"'), 'Duplicate "Prompt AI" entry must stay removed');
assert(html.includes('figma_modals.css'), 'Must link figma_modals.css');

// 2. Verify figma_modals.css
console.log('  ✓ 2. Validating Figma modal styles in figma_modals.css...');
const modalCssPath = path.join(rootDir, 'src', 'styles', 'figma_modals.css');
assert(fs.existsSync(modalCssPath), 'figma_modals.css must exist');
const modalCss = fs.readFileSync(modalCssPath, 'utf8');

assert(modalCss.includes('.figma-ai-floating-bar'), 'Must style .figma-ai-floating-bar');
assert(!modalCss.includes('.figma-prompt-dialog') && !modalCss.includes('.figma-toast'), 'Legacy prompt/toast styles must stay removed');

// 2b. Prompt and toast are UI kit overlays (src/ui/kit/overlays.js).
const overlaysJs = fs.readFileSync(path.join(rootDir, 'src', 'ui', 'kit', 'overlays.js'), 'utf8');
assert(/presets = \[\]/.test(overlaysJs) && overlaysJs.includes("id: 'df-prompt-input'"), 'promptDialog must support presets and expose #df-prompt-input');
assert(overlaysJs.includes("'aria-live': 'polite'") && overlaysJs.includes("'figmaToastContainer'"), 'The toast host must be a polite live region');

// 3. Verify Light, Dark & High Contrast theme coverage in designforge.css
console.log('  ✓ 3. Validating comprehensive multi-theme variables in designforge.css...');
const dfCssPath = path.join(rootDir, 'src', 'styles', 'designforge.css');
const dfCss = fs.readFileSync(dfCssPath, 'utf8');

assert(dfCss.includes('body.theme-axiom-dark,') && dfCss.includes('body.theme-dark'), 'Must define dark theme classes');
assert(dfCss.includes('body.theme-axiom-light,') && dfCss.includes('body.theme-light'), 'Must define light theme classes');
assert(dfCss.includes('body.theme-high-contrast'), 'Must define high contrast theme');

// Check that light theme provides light input backgrounds & dark text
assert(dfCss.includes('--bg-input: #FFFFFF;'), 'Light theme must set white input background');
assert(dfCss.includes('--text-main: #0F172A;'), 'Light theme must set dark primary text');
assert(dfCss.includes('--surface-canvas-chrome: #E4E4E7;'), 'Light theme must set light canvas chrome');

// 4. Verify Renderer Canvas theme responsiveness
console.log('  ✓ 4. Validating CanvasRenderer dynamic theme adaptation in renderer.js...');
const rendererPath = path.join(rootDir, 'src', 'engine', 'renderer.js');
const rendererCode = fs.readFileSync(rendererPath, 'utf8');

assert(rendererCode.includes('theme-axiom-light') && rendererCode.includes('theme-light'), 'Renderer must detect light mode');
assert(rendererCode.includes('theme-high-contrast'), 'Renderer must detect high contrast mode');
// A colour the user picked is kept; the default page background follows the editor theme.
assert(rendererCode.includes("const themeCanvas = isHighContrast ? '#000000' : (isLight ? '#F0F0F2' : '#0D0D0F');"), 'Canvas background must adapt to theme');
assert(rendererCode.includes('!DEFAULT_PAGE_BACKGROUNDS.has(String(page.background).toLowerCase()) ? page.background : themeCanvas'), 'Canvas background must preserve page overrides');

// 5. Verify Controller methods in app.js
console.log('  ✓ 5. Validating Controller wiring in src/app.js...');
const appPath = path.join(rootDir, 'src', 'app.js');
const appCode = fs.readFileSync(appPath, 'utf8');

assert(appCode.includes('initFigmaModals()'), 'app.js must implement initFigmaModals');
assert(appCode.includes('showPromptModal('), 'app.js must implement showPromptModal');
assert(appCode.includes('showToast('), 'app.js must implement showToast');
assert(appCode.includes('openFigmaAiPromptBar('), 'app.js must implement openFigmaAiPromptBar');
assert(appCode.includes('addNewPage('), 'app.js must implement addNewPage');

console.log('\n🎉 ALL FIGMA MODAL & MULTI-THEME ACCEPTANCE CHECKS PASSED!\n');
