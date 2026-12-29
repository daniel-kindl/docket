// Builds docket-helper as one program for Linux, with Node.js inside: dist/docket-helper.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'vite';

const folder = mkdtempSync(join(tmpdir(), 'docket-program-'));
try {
  await build({
    configFile: false,
    logLevel: 'warn',
    ssr: { noExternal: true },
    build: {
      ssr: 'src/helper/main.ts',
      outDir: folder,
      emptyOutDir: true,
      rolldownOptions: { output: { entryFileNames: 'main.mjs' } },
    },
  });
  const config = join(folder, 'program.json');
  writeFileSync(
    config,
    JSON.stringify({
      main: join(folder, 'main.mjs'),
      mainFormat: 'module',
      output: 'dist/docket-helper',
      disableExperimentalSEAWarning: true,
    }),
  );
  mkdirSync('dist', { recursive: true });
  const { status } = spawnSync(process.execPath, [`--build-sea=${config}`], { stdio: 'inherit' });
  process.exitCode = status ?? 1;
} finally {
  rmSync(folder, { recursive: true });
}
