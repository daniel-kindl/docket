// The tracked time (SPEC.md, R-033). The server says what each bar of the chart is.
import { useQuery } from '@tanstack/react-query';
import { useState, type CSSProperties, type JSX } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import type { Period, TimeKind, TimeMinutes, TimePage as Report } from '../../shared/schemas.ts';
import { queries } from '../api.ts';
import { dayFormat, formatDay, formatHours } from '../format.ts';
import '../head.css';
import { DialogButton, Field, Pending } from '../parts.tsx';
import '../time.css';
import { KINDS } from '../time.tsx';

const TOTALS: Record<TimeKind, string> = {
  working: 'Agents worked',
  review: 'Agents reviewed',
  timer: 'You worked',
  waiting: 'Waited for you',
};
/** The same in the head of the table, where there is less room. */
const COLUMNS: Record<TimeKind, string> = {
  working: 'Worked',
  review: 'Reviewed',
  timer: 'You',
  waiting: 'Waited',
};
/** What a bar has. The waiting goes on beside the work, so that a sum with it says nothing. */
const STACKED = ['working', 'review', 'timer'] as const;
/** With more bars than this, a bar has no value above it, and only some have a name. */
const MOST_NAMED = 12;
/** On the phone, there is room for this many names beside each other. */
const MOST_NAMES = 7;

const formatMonth = dayFormat({ month: 'long', year: 'numeric' });
const BAR_NAMES = {
  weekday: dayFormat({ weekday: 'short' }),
  day: dayFormat({ day: 'numeric' }),
  week: dayFormat({ day: 'numeric', month: 'short' }),
  month: dayFormat({ month: 'short' }),
  year: dayFormat({ year: 'numeric' }),
};

function Cells({ minutes }: { minutes: TimeMinutes }): JSX.Element {
  return (
    <>
      {KINDS.map((kind) => (
        <td key={kind}>{formatHours(minutes[kind])}</td>
      ))}
    </>
  );
}

function Chart({ bar, bars }: Pick<Report, 'bar' | 'bars'>): JSX.Element {
  const sums = bars.map(({ minutes }) => STACKED.reduce((sum, kind) => sum + minutes[kind], 0));
  const most = Math.max(...sums, 1);
  const name = BAR_NAMES[bar === 'day' && bars.length <= 7 ? 'weekday' : bar];
  const step = Math.ceil(bars.length / MOST_NAMES);
  return (
    <ol className={bars.length <= MOST_NAMES ? 'chart few' : 'chart'} aria-label="Time by date">
      {bars.map(({ from, to, minutes }, index) => {
        const sum = sums[index] ?? 0;
        const parts = STACKED.filter((kind) => minutes[kind] > 0);
        const says = parts.map((kind) => `${TOTALS[kind]} ${formatHours(minutes[kind])}`);
        const all = `${formatDay(from, to)}: ${says.length === 0 ? 'No time' : says.join(', ')}`;
        return (
          <li key={from} title={all}>
            <span className="hidden-text">{all}</span>
            {bars.length <= MOST_NAMED && sum > 0 && (
              <span className="value" aria-hidden="true">
                {formatHours(sum).replace('h\u00a0', 'h ')}
              </span>
            )}
            <span
              className="stack"
              style={{ '--share': sum / most, '--parts': parts.length } as CSSProperties}
            >
              {parts.map((kind) => (
                <span
                  key={kind}
                  data-kind={kind}
                  style={{ '--part': minutes[kind] } as CSSProperties}
                />
              ))}
            </span>
            <span className="name" aria-hidden="true">
              {index % step === 0
                ? name(from)
                : bars.length <= MOST_NAMED && <span className="wide-only">{name(from)}</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function Head({ report }: { report: Report }): JSX.Element {
  const [, navigate] = useLocation();
  const project = new URLSearchParams(useSearch()).get('project');
  const pathOf = ({ from, to }: Period): string =>
    `/time?${new URLSearchParams({ from, to, ...(project === null ? {} : { project }) }).toString()}`;
  const { from, to, span, week, month, previous, next } = report;
  return (
    <>
      <h1>{span === 'month' ? formatMonth(from) : formatDay(from, to)}</h1>
      <span className="space" />
      <div className="period-links" role="group" aria-label="Period">
        <Link href={pathOf(previous)} className="button">
          Previous
        </Link>
        <Link href={pathOf(next)} className="button">
          Next
        </Link>
      </div>
      <div className="segments" role="group" aria-label="Length">
        <Link href={pathOf(week)} aria-current={span === 'week' ? 'true' : undefined}>
          Week
        </Link>
        <Link href={pathOf(month)} aria-current={span === 'month' ? 'true' : undefined}>
          Month
        </Link>
        <DialogButton label="Dates" title="Dates" className="" isCurrent={span === 'dates'}>
          {(close) => (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                const day = (name: string): string => {
                  const value = form.get(name);
                  return typeof value === 'string' ? value : '';
                };
                close();
                navigate(pathOf({ from: day('from'), to: day('to') }));
              }}
            >
              <div className="pair">
                <Field label="From" name="from" type="date" defaultValue={from} />
                <Field label="To" name="to" type="date" defaultValue={to} />
              </div>
              <div className="buttons">
                <button type="submit" className="button main">
                  Show
                </button>
                <button type="button" className="button" onClick={close}>
                  Cancel
                </button>
              </div>
            </form>
          )}
        </DialogButton>
      </div>
    </>
  );
}

/** A project has its tasks below it, when the owner opens it. */
function ProjectTime({
  project,
  isAlone,
}: {
  project: Report['projects'][number];
  isAlone: boolean;
}): JSX.Element {
  // Until the owner opens or closes it, the period decides.
  const [chosen, setChosen] = useState<boolean>();
  const isOpen = chosen ?? isAlone;
  return (
    <tbody>
      <tr className="strong">
        <th scope="row">
          <button
            type="button"
            className="time-project"
            aria-expanded={isOpen}
            onClick={() => {
              setChosen(!isOpen);
            }}
          >
            {project.name}
          </button>
          {isOpen && (
            <Link href={`/projects/${project.key}`} className="time-link muted">
              Open project
            </Link>
          )}
        </th>
        <Cells minutes={project.minutes} />
      </tr>
      {isOpen &&
        project.tasks.map((task) => (
          <tr key={task.id} className="time-task">
            <th scope="row">
              <Link href={`/tasks/${task.id}`}>
                <span className="muted">{task.id}</span> {task.title}
              </Link>
            </th>
            <Cells minutes={task.minutes} />
          </tr>
        ))}
    </tbody>
  );
}

function Table({ from, to, projects }: Pick<Report, 'from' | 'to' | 'projects'>): JSX.Element {
  return (
    <table className="times">
      <thead>
        <tr>
          <th scope="col">
            <span className="hidden-text">Project</span>
          </th>
          {KINDS.map((kind) => (
            <th key={kind} scope="col">
              {COLUMNS[kind]}
            </th>
          ))}
        </tr>
      </thead>
      {projects.map((project) => (
        // What the owner opens or closes counts for one period.
        <ProjectTime
          key={`${project.key} ${from} ${to}`}
          project={project}
          isAlone={projects.length === 1}
        />
      ))}
    </table>
  );
}

export function TimePage(): JSX.Element {
  const { data, error } = useQuery(queries.time(useSearch()));
  return (
    <>
      <title>Time · Docket</title>
      <header className="top narrow">
        {data === undefined ? <h1>Time</h1> : <Head report={data} />}
      </header>
      {data === undefined ? (
        <>
          <Pending error={error} />
          {error !== null && (
            <Link href="/time" className="button">
              This week
            </Link>
          )}
        </>
      ) : data.projects.length === 0 ? (
        <p className="report muted">No time</p>
      ) : (
        <div className="report">
          <dl className="totals">
            {KINDS.map((kind) => (
              <div key={kind}>
                <dt data-kind={kind} className="muted">
                  {TOTALS[kind]}
                </dt>
                <dd>{formatHours(data.minutes[kind])}</dd>
              </div>
            ))}
          </dl>
          <Chart bar={data.bar} bars={data.bars} />
          <Table from={data.from} to={data.to} projects={data.projects} />
        </div>
      )}
    </>
  );
}
