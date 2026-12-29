// The latest release of Docket. The server looks for it (SPEC.md, R-073), and so does the helper
// before it installs one (R-075). The request says nothing about the owner: it has no token, and
// GitHub sees only the address of the server.
import { z } from 'zod';

export const REPOSITORY = 'daniel-kindl/docket';
const TIMEOUT = 10_000;
/** The notes of a release are in the answer too. */
const LIMIT = 1_000_000;

const NUMBER = '(?:0|[1-9]\\d{0,8})';
export const VERSION = new RegExp(`^${NUMBER}\\.${NUMBER}\\.${NUMBER}$`);

const answer = z.object({
  tag_name: z
    .string()
    .startsWith('v')
    .transform((tag) => tag.slice(1))
    .pipe(z.string().regex(VERSION)),
  published_at: z.iso.datetime(),
  draft: z.boolean(),
  prerelease: z.boolean(),
});

interface Release {
  version: string;
  releasedAt: string;
}

export function isHigher(version: string, other: string): boolean {
  const others = other.split('.').map(Number);
  const steps = version.split('.').map((number, place) => Number(number) - (others[place] ?? 0));
  return (steps.find((step) => step !== 0) ?? 0) > 0;
}

/** Ends the connection at the first byte over the limit. */
async function readText(response: Response): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.length;
    if (size > LIMIT) {
      throw new Error('The answer of GitHub is too large.');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Without a full release, null. When GitHub does not name one, this throws. */
export async function readLatest(api: string, stop?: AbortSignal): Promise<Release | null> {
  const timeout = AbortSignal.timeout(TIMEOUT);
  const response = await fetch(`${api}/repos/${REPOSITORY}/releases/latest`, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'docket' },
    redirect: 'error',
    signal: stop === undefined ? timeout : AbortSignal.any([stop, timeout]),
  });
  if (response.status !== 200) {
    await response.body?.cancel();
    throw new Error('GitHub did not name a release.');
  }
  const { tag_name, published_at, draft, prerelease } = answer.parse(
    JSON.parse(await readText(response)),
  );
  return draft || prerelease
    ? null
    : { version: tag_name, releasedAt: new Date(published_at).toISOString() };
}
