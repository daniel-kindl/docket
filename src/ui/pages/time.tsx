// The tracked time (SPEC.md, R-033). The server says what each bar of the chart is.
import { useQuery } from '@tanstack/react-query';
import type { CSSProperties, JSX } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import type { Period, TimeKind, TimeMinutes, TimePage as Report } from '../../shared/schemas.ts';
import { queries } from '../api.ts';
import { dayFormat, formatDay, formatHours, TIME_KINDS } from '../format.ts';
import '../head.css';
import { Icon } from '../icons.tsx';
import { DialogButton, Field, Pending } from '../parts.tsx';
import '../time.css';
import { KINDS } from '../time.tsx';

/** The names of the totals. In the table, the head has shorter ones. */
const TOTALS: Record<TimeKind, string> = {
  working: 'Agents work',
  review: 'Agents review',
  timer: 'Your timer',
  waiting: 'Waiting for you',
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
    <ol className="chart" aria-label="Time by date">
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
      <div className="period-links" role="group" aria-label="Period">
        <Link href={pathOf(previous)} className="step" aria-label="Previous">
          <Icon name="back" />
        </Link>
        <h2>{span === 'month' ? formatMonth(from) : formatDay(from, to)}</h2>
        <Link href={pathOf(next)} className="step" aria-label="Next">
          <Icon name="open" />
        </Link>
      </div>
      <div className="chips few" role="group" aria-label="Length">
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

function Table({ projects }: Pick<Report, 'projects'>): JSX.Element {
  return (
    <table className="times">
      <thead>
        <tr>
          <th scope="col">Project</th>
          {KINDS.map((kind) => (
            <th key={kind} scope="col">
              {TIME_KINDS[kind]}
            </th>
          ))}
        </tr>
      </thead>
      {projects.map((project) => (
        <tbody key={project.key}>
          <tr className="strong">
            <th scope="row">
              <span className="dot" data-color={project.color} />
              <Link href={`/projects/${project.key}`}>{project.name}</Link>
            </th>
            <Cells minutes={project.minutes} />
          </tr>
          {project.tasks.map((task) => (
            <tr key={task.id} className="part">
              <th scope="row">
                <Link href={`/tasks/${task.id}`}>
                  {task.id} {task.title}
                </Link>
              </th>
              <Cells minutes={task.minutes} />
            </tr>
          ))}
        </tbody>
      ))}
    </table>
  );
}

export function TimePage(): JSX.Element {
  const { data, error } = useQuery(queries.time(useSearch()));
  return (
    <>
      <title>Time · Docket</title>
      <header className="top layouts">
        <h1>Time</h1>
        {data !== undefined && <Head report={data} />}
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
        <p className="pending muted">No time</p>
      ) : (
        <div className="report">
          <dl className="totals">
            {KINDS.map((kind) => (
              <div key={kind}>
                <dt data-kind={kind}>{TOTALS[kind]}</dt>
                <dd>{formatHours(data.minutes[kind])}</dd>
              </div>
            ))}
          </dl>
          <Chart bar={data.bar} bars={data.bars} />
          <Table projects={data.projects} />
        </div>
      )}
    </>
  );
}
