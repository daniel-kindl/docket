import { join } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: 'src/ui',
  plugins: [react()],
  // Without the file and line of each element, which the development build does not need to
  // warn, its size stays under the limit and does not depend on the folder of the checkout.
  oxc: { jsx: { runtime: 'automatic', development: false } },
  build: {
    outDir: '../../dist/ui',
    emptyOutDir: true,
    license: { fileName: 'licenses.txt' },
    assetsInlineLimit: 0,
    // A browser does not load the styles of a part again after they failed once.
    cssCodeSplit: false,
    chunkSizeWarningLimit: 700,
    rolldownOptions: {
      input: {
        index: join(import.meta.dirname, 'src/ui/index.html'),
        worker: join(import.meta.dirname, 'src/ui/worker/worker.ts'),
      },
      output: {
        // The browser knows the worker by its address, and a worker is for the pages below it.
        entryFileNames: ({ name }) => (name === 'worker' ? 'worker.js' : 'assets/[name]-[hash].js'),
      },
      onLog: (level, log) => {
        // Libraries mark files for React servers. A build for the browser has only one side.
        const isServerMark = log.code === 'MODULE_LEVEL_DIRECTIVE';
        if (level === 'warn' && !isServerMark) {
          throw new Error(`The build has a warning: ${log.message}`);
        }
      },
    },
  },
});
