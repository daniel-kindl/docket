// What a new agent needs to reach Docket: commands or a configuration with its key (SPEC.md, R-053).
import type { Client, SetupStep } from '../shared/schemas.ts';

const SKILLS = ['docket-work', 'docket-plan', 'docket-ideas'];

/** For a shell, such as the brackets of an IPv6 address. Most addresses need no quotes. */
const quoted = (text: string): string =>
  /^[\w.:/-]+$/.test(text) ? text : `'${text.replaceAll("'", `'\\''`)}'`;

export function toSetup(
  client: Client,
  address: string,
  key: string,
  version: string,
): SetupStep[] {
  const bearer = `Bearer ${key}`;
  const steps: Record<Client, SetupStep[]> = {
    claude: [
      {
        name: 'Run once',
        text: `claude mcp add --scope user --transport http docket ${quoted(address)} --header "Authorization: ${bearer}"`,
      },
    ],
    codex: [
      { name: 'Set before each start', text: `export DOCKET_KEY=${key}` },
      {
        name: 'Run once',
        text: `codex mcp add docket --url ${quoted(address)} --bearer-token-env-var DOCKET_KEY`,
      },
    ],
    antigravity: [
      {
        name: '~/.gemini/config/mcp_config.json',
        text: JSON.stringify({
          mcpServers: { docket: { serverUrl: address, headers: { Authorization: bearer } } },
        }),
      },
    ],
    other: [
      { name: 'Address', text: address },
      { name: 'Key', text: key },
    ],
  };
  const skills = SKILLS.map((skill) => `--skill ${skill}`).join(' ');
  return [
    ...steps[client],
    { name: 'Skills', text: `npx skills add daniel-kindl/docket@v${version} ${skills} --global` },
  ];
}
