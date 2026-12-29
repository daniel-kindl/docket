// The facts of the page About, and the report with them (SPEC.md, R-081).
import type { About } from '../shared/schemas.ts';
import type { Db } from './database.ts';

const COUNTS = `SELECT
  (SELECT count(*) FROM projects) AS projects,
  (SELECT count(*) FROM tasks) AS tasks,
  (SELECT count(*) FROM ideas) AS ideas,
  (SELECT coalesce(sum(size), 0) FROM images) + (SELECT coalesce(sum(size), 0) FROM idea_files)
    AS files`;

type Counts = Pick<About, 'projects' | 'tasks' | 'ideas' | 'files'>;

const toSwitch = (isOn: boolean): string => (isOn ? 'on' : 'off');

/** Only numbers, the version, times and the time zone. It has nothing that the owner wrote. */
function toReport(facts: Omit<About, 'report'>): string {
  const { version, since, zone, projects, tasks, ideas, database, files, online } = facts;
  return [
    `Docket ${version}`,
    `Running since: ${since}`,
    `Time zone: ${zone}`,
    `Projects: ${projects}`,
    `Tasks: ${tasks}`,
    `Ideas: ${ideas}`,
    `Database: ${database} bytes`,
    `Files: ${files} bytes`,
    `GitHub: ${toSwitch(online.github)}`,
    `New versions: ${toSwitch(online.versions)}`,
    `ntfy: ${toSwitch(online.ntfy)}`,
  ].join('\n');
}

export function readAbout(
  db: Db,
  about: Pick<About, 'version' | 'since' | 'zone' | 'online'>,
): About {
  const [counts] = db.prepare<[], Counts>(COUNTS).all();
  if (counts === undefined) {
    throw new Error('A count has no row.');
  }
  const pages = db.pragma('page_count', { simple: true }) as number;
  const size = db.pragma('page_size', { simple: true }) as number;
  const facts = { ...about, ...counts, database: pages * size };
  return { ...facts, report: toReport(facts) };
}
