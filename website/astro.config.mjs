import { defineConfig } from 'astro/config';

export default defineConfig({
  site: 'https://daniel-kindl.github.io',
  base: '/docket',
  trailingSlash: 'always',
  // The icon must be a file, so that the browser can keep it.
  vite: { build: { assetsInlineLimit: 0 } },
});
