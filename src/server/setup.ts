// What a new agent needs to reach Docket: commands or a configuration with its key (SPEC.md, R-053).
import type { Client, SetupStep } from '../shared/schemas.ts';

const SKILLS = ['docket-work', 'docket-plan', 'docket-ideas'];

/** The address is an origin and a path, so it has no character that a shell reads. */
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
        text: `claude mcp add --scope user --transport http docket ${address} --header "Authorization: ${bearer}"`,
      },
    ],
    codex: [
      { name: 'Set before each start', text: `export DOCKET_KEY=${key}` },
      {
        name: 'Run once',
        text: `codex mcp add docket --url ${address} --bearer-token-env-var DOCKET_KEY`,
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
