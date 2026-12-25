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
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 700,
    rolldownOptions: {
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
