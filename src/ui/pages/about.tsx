// What this Docket is, what it goes online for, and the facts for a report (SPEC.md, R-081).
import { useQuery } from '@tanstack/react-query';
import { useState, type JSX, type ReactNode } from 'react';
import type { About } from '../../shared/schemas.ts';
import '../about.css';
import { queries } from '../api.ts';
import { formatSize, formatTime } from '../format.ts';
import { Brand, OutsideLink, Pending } from '../parts.tsx';
import '../settings.css';
import { Section } from '../structure.tsx';

const REPOSITORY = 'https://github.com/daniel-kindl/docket';

const LINKS = [
  ['Website', 'daniel-kindl.github.io/docket', 'https://daniel-kindl.github.io/docket/'],
  ['Guides', 'Install, agents, backup', `${REPOSITORY}/tree/main/docs`],
  ['Releases', 'What changed', `${REPOSITORY}/releases`],
  ['Source', 'github.com/daniel-kindl/docket', REPOSITORY],
  ['Report a problem', '', `${REPOSITORY}/issues`],
] as const;

/** Copies the report. Where the browser cannot, the owner selects the text. */
function Report({ text }: { text: string }): JSX.Element {
  // The types do not know that an address without HTTPS has none.
  const clipboard = window.isSecureContext ? navigator.clipboard : undefined;
  // The facts can change after the copy.
  const [copied, setCopied] = useState<string>();
  const [hasFailed, setHasFailed] = useState(false);
  return (
    <>
      {clipboard !== undefined && (
        <div>
          <button
            type="button"
            className="button"
            onClick={() => {
              clipboard.writeText(text).then(
                () => {
                  setCopied(text);
                  setHasFailed(false);
                },
                () => {
                  setCopied(undefined);
                  setHasFailed(true);
                },
              );
            }}
          >
            Copy for a report
          </button>
          <span role="status">{copied === text && 'Copied'}</span>
        </div>
      )}
      {(clipboard === undefined || hasFailed) && (
        <textarea
          readOnly
          className="code"
          aria-label="Report"
          value={text}
          onFocus={({ currentTarget }) => {
            currentTarget.select();
          }}
        />
      )}
    </>
  );
}

function Rows({ rows }: { rows: [string, ReactNode][] }): JSX.Element {
  return (
    <ul>
      {rows.map(([name, value]) => (
        <li key={name}>
          <h3>{name}</h3>
          <span>{value}</span>
        </li>
      ))}
    </ul>
  );
}

function Facts({ about }: { about: About }): JSX.Element {
  const { since, zone, projects, tasks, ideas, database, files, report } = about;
  const facts = [
    ['Running since', formatTime(since)],
    ['Time zone', zone],
    ['Projects', projects],
    ['Tasks', tasks],
    ['Ideas', ideas],
    ['Database', formatSize(database)],
    ['Files', formatSize(files)],
  ] as const;
  return (
    <div className="stack">
      <dl className="about-facts">
        {facts.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <Report text={report} />
    </div>
  );
}

export function AboutPage(): JSX.Element {
  const { data: about, error } = useQuery(queries.about);
  return (
    <div className="about">
      <title>About · Docket</title>
      <h1 className="hidden-text">About Docket</h1>
      <div className="hero">
        <Brand />
        <p>{about?.version}</p>
      </div>
      {about === undefined ? (
        <Pending error={error} />
      ) : (
        <div className="sections halves">
          <div>
            <Section title="This Docket">
              <Facts about={about} />
            </Section>
            <Section title="Links">
              <ul>
                {LINKS.map(([name, detail, href]) => (
                  <li key={name}>
                    <OutsideLink href={href}>{name}</OutsideLink>
                    <span>{detail}</span>
                  </li>
                ))}
              </ul>
            </Section>
          </div>
          <div>
            <Section title="Goes online for">
              <Rows
                rows={[
                  ['GitHub', about.online.github ? 'Pull requests, each minute' : 'Off'],
                  ['New versions', about.online.versions ? 'Once a day' : 'Off'],
                  ['ntfy', about.online.ntfy ? 'A message for each question' : 'Off'],
                  ['Links in the Dump', 'The title, once'],
                ]}
              />
            </Section>
            <Section title="License">
              <Rows
                rows={[
                  ['Docket', 'Apache 2.0'],
                  ['Mona Sans', 'SIL Open Font License 1.1'],
                  ['Codex logo', 'MIT, Lobe Icons'],
                  [
                    'Packages',
                    <a key="packages" href="/licenses.txt">
                      All licenses
                    </a>,
                  ],
                ]}
              />
            </Section>
          </div>
        </div>
      )}
    </div>
  );
}
