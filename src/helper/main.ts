// The helper that installs new versions of Docket (SPEC.md, D-024). It runs on the server, outside
// the container, and opens no port.
import { mkdirSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { parseArgs } from 'node:util';
import { Compose } from './compose.ts';
import { Helper } from './helper.ts';

const USAGE = `docket-helper <compose file>

Installs a new version of Docket when the owner asks for it under Settings.

  --service <name>  The service in the compose file. Default: docket

STATE_DIRECTORY     The folder of the helper, for its progress and the copy of the data
`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { service: { type: 'string', default: 'docket' } },
});
const [file] = positionals;
const folder = process.env['STATE_DIRECTORY'];
if (file === undefined || !isAbsolute(file) || folder === undefined || !isAbsolute(folder)) {
  process.stderr.write(USAGE);
  process.exit(2);
}
mkdirSync(folder, { recursive: true, mode: 0o700 });
await new Helper(
  new Compose(file, values.service),
  folder,
  process.env['DOCKET_GITHUB_API'] ?? 'https://api.github.com',
).run();
