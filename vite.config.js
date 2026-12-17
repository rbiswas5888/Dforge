import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const root = fileURLToPath(new URL('.', import.meta.url));

// The shell and its UI kit (src/ui/kit) are plain ES modules: no JSX, no
// framework runtime to pre-bundle.
export default defineConfig({
  base: './',
  // Design files the app writes to disk (DF_DESIGN_FILES_DIR) are not source.
  server: { watch: { ignored: ['**/Application saved file and folder/**', '**/.collab-data/**'] } },
  build: {
    rollupOptions: {
      input: {
        main: resolve(root, 'index.html'),
        preview: resolve(root, 'preview.html')
      }
    }
  }
});
