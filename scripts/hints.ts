// Fails on each suggestion that an editor shows, such as a deprecated call. `tsc` does not print them.
import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import ts from 'typescript';

const root = process.cwd();
let count = 0;

function check(project: string): void {
  const config = ts.getParsedCommandLineOfConfigFile(
    project,
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
        throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
      },
    },
  );
  if (config === undefined) {
    throw new Error(`${project} is missing.`);
  }
  const service = ts.createLanguageService({
    getScriptFileNames: () => config.fileNames,
    getScriptVersion: () => '1',
    getScriptSnapshot: (name) =>
      ts.sys.fileExists(name)
        ? ts.ScriptSnapshot.fromString(readFileSync(name, 'utf8'))
        : undefined,
    getCurrentDirectory: () => root,
    getCompilationSettings: () => config.options,
    getDefaultLibFileName: (options) => ts.getDefaultLibFilePath(options),
    fileExists: (...args) => ts.sys.fileExists(...args),
    readFile: (...args) => ts.sys.readFile(...args),
    readDirectory: (...args) => ts.sys.readDirectory(...args),
    directoryExists: (...args) => ts.sys.directoryExists(...args),
    getDirectories: (...args) => ts.sys.getDirectories(...args),
  });

  for (const name of config.fileNames) {
    for (const hint of service.getSuggestionDiagnostics(name)) {
      const line = hint.file.getLineAndCharacterOfPosition(hint.start).line + 1;
      const text = ts.flattenDiagnosticMessageText(hint.messageText, ' ');
      console.error(`${relative(root, name)}:${line} TS${hint.code} ${text}`);
      count++;
    }
  }
}

// The worker of the browser has other types than the pages.
check('tsconfig.json');
check('src/ui/worker/tsconfig.json');
if (count > 0) {
  process.exitCode = 1;
}
