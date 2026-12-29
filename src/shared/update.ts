// What Docket and the helper write for each other (SPEC.md, R-074 to R-076). Docket writes only
// the folder `request`, and the helper only the folder `status`.
import { z } from 'zod';
import { VERSION } from './release.ts';

export const REQUEST_FILE = 'request.json';
export const READY_FILE = 'ready.json';
export const STATUS_FILE = 'status.json';

/** Without a newer sign of life, the helper does not run. */
export const LIFE = 2 * 60 * 1_000;
/** The helper starts no request that is older. Docket waits longer for it, for `LIFE`. */
export const REQUEST_LIFE = LIFE - 10_000;

const version = z.string().regex(VERSION);
const time = z.iso.datetime();
/** The time at which the owner asked, in milliseconds. */
const number = z.int().positive();

export const updateRequest = z.strictObject({ number, version, at: time });

/** The sign that a version is ready for requests, with the value that the helper made for it. */
export const readySign = z.strictObject({ version, start: z.string().max(64) });

/** Table 5. */
export const FAILURES = [
  'no_helper',
  'no_github',
  'refused',
  'download',
  'disk_full',
  'copy',
  'not_started',
  'interrupted',
] as const;
export type Failure = (typeof FAILURES)[number];

export const updateState = z.object({
  number,
  version,
  at: time,
  state: z.enum(['running', 'done', 'failed']),
  reason: z.enum(FAILURES).nullable(),
});
export type UpdateState = z.output<typeof updateState>;

export const helperStatus = z.object({
  alive: time,
  start: z.string().nullable(),
  update: updateState.nullable(),
});
export type HelperStatus = z.output<typeof helperStatus>;
