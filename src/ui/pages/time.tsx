// The tracked time (SPEC.md, R-033). The server says what each bar of the chart is.
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { useState, type CSSProperties, type JSX } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import type { Period, TimeMinutes, TimePage as Report } from '../../shared/schemas.ts';
import { client, queries } from '../api.ts';
import { dayFormat, formatDay, formatHours } from '../format.ts';
import '../head.css';
import { Form } from '../form.tsx';
import { useKeptFocus } from '../kept-focus.ts';
import { ActorLabel, DialogButton, Field, FormEnd, LaterError, Pending } from '../parts.tsx';
import '../time.css';

/** The waiting goes on beside the work, so that a sum with it says nothing. */
const KINDS = ['working', 'review', 'timer'] as const;
type Kind = (typeof KINDS)[number];
const TOTALS: Record<Kind, string> = {
  working: 'Agents worked',
  review: 'Agents reviewed',
  timer: 'You worked',
};
/** The same where there is less room. */
const NAMES: Record<Kind, string> = { working: 'Worked', review: 'Reviewed', timer: 'You' };
const CHARTS: Record<Report['bar'], string> = {
  day: 'Each day',
  week: 'Each week',
  month: 'Each month',
  year: 'Over the years',
};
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

function toHeadline({ working, review, timer }: TimeMinutes): string {
  const agents =
    working > 0
      ? `Agents worked ${formatHours(working)}`
      : review > 0
        ? `Agents reviewed ${formatHours(review)}`
        : '';
  if (timer === 0) {
    return agents === '' ? 'No work' : agents;
  }
  return agents === ''
    ? `You worked ${formatHours(timer)}`
    : `${agents}, you ${formatHours(timer)}`;
}

/** Without a time, the cell is empty. */
function Cell({ minutes }: { minutes: number }): JSX.Element {
  return <td>{minutes > 0 && formatHours(minutes)}</td>;
}

function Cells({ minutes, most }: { minutes: TimeMinutes; most?: number }): JSX.Element {
  return (
    <>
      <td className="share" aria-hidden="true">
        {most !== undefined && (
          <span>
            {KINDS.filter((kind) => minutes[kind] > 0).map((kind) => (
              <span
                key={kind}
                data-kind={kind}
                style={{ '--share': minutes[kind] / most } as CSSProperties}
              />
            ))}
          </span>
        )}
      </td>
      {KINDS.map((kind) => (
        <Cell key={kind} minutes={minutes[kind]} />
      ))}
    </>
  );
}

const sumOf = (minutes: TimeMinutes): number => KINDS.reduce((sum, kind) => sum + minutes[kind], 0);

function Chart({ bar, bars }: Pick<Report, 'bar' | 'bars'>): JSX.Element {
  const sums = bars.map(({ minutes }) => sumOf(minutes));
  const most = Math.max(...sums, 1);
  const name = BAR_NAMES[bar === 'day' && bars.length <= 7 ? 'weekday' : bar];
  const step = Math.ceil(bars.length / MOST_NAMES);
  return (
    <ol className={bars.length <= MOST_NAMES ? 'chart few' : 'chart'} aria-label="Time by date">
      {bars.map(({ from, to, minutes }, index) => {
        const sum = sums[index] ?? 0;
        const parts = KINDS.filter((kind) => minutes[kind] > 0);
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

/** Shows the days when Docket has them. Before that, the form stays, with what is wrong. */
function DatesForm({
  period: { from, to },
  searchOf,
  close,
}: {
  period: Period;
  searchOf: (period: Period) => string;
  close: () => void;
}): JSX.Element {
  const [, navigate] = useLocation();
  const { mutate, isPending, error } = useMutation({
    mutationFn: async (search: string) => client.query({ ...queries.time(search), retry: false }),
  });
  return (
    <Form
      error={error}
      isPending={isPending}
      onSend={(element) => {
        const form = new FormData(element);
        const day = (name: string): string => {
          const value = form.get(name);
          return typeof value === 'string' ? value : '';
        };
        mutate(searchOf({ from: day('from'), to: day('to') }), {
          // This does not run when the owner closed this form, so another page stays.
          onSuccess: (_report, search) => {
            close();
            navigate(`/time?${search}`);
          },
        });
      }}
    >
      <div className="pair">
        <Field label="From" name="from" type="date" defaultValue={from} />
        <Field label="To" name="to" type="date" defaultValue={to} />
      </div>
      <FormEnd label="Show" error={error} isPending={isPending} onCancel={close} />
    </Form>
  );
}

function Head({ report }: { report: Report }): JSX.Element {
  const project = new URLSearchParams(useSearch()).get('project');
  const searchOf = ({ from, to }: Period): string =>
    new URLSearchParams({ from, to, ...(project === null ? {} : { project }) }).toString();
  const pathOf = (period: Period): string => `/time?${searchOf(period)}`;
  const { from, to, span, week, month, previous, next } = report;
  return (
    <>
      <span className="here">{span === 'month' ? formatMonth(from) : formatDay(from, to)}</span>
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
          {(close) => <DatesForm period={report} searchOf={searchOf} close={close} />}
        </DialogButton>
      </div>
    </>
  );
}

/** A project has its tasks below it, when the owner opens it. */
function ProjectTime({
  project,
  isAlone,
  most,
}: {
  project: Report['projects'][number];
  isAlone: boolean;
  most: number;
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
        <Cells minutes={project.minutes} most={most} />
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
  const most = Math.max(...projects.map(({ minutes }) => sumOf(minutes)));
  return (
    <table className="times">
      <thead>
        <tr>
          <th scope="col">Project</th>
          <th className="share" aria-hidden="true" />
          {KINDS.map((kind) => (
            <th key={kind} scope="col">
              {NAMES[kind]}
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
          most={most}
        />
      ))}
    </table>
  );
}

function Agents({ agents }: Pick<Report, 'agents'>): JSX.Element {
  return (
    <table className="times">
      <thead>
        <tr>
          <th scope="col">Agent</th>
          <th scope="col">{NAMES.working}</th>
          <th scope="col">{NAMES.review}</th>
        </tr>
      </thead>
      <tbody>
        {agents.map(({ key, by, minutes }) => (
          <tr key={key}>
            <th scope="row">
              <ActorLabel actor={by} />
            </th>
            <Cell minutes={minutes.working} />
            <Cell minutes={minutes.review} />
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Totals({ minutes, typical_wait }: Pick<Report, 'minutes' | 'typical_wait'>): JSX.Element {
  return (
    <dl className="totals">
      {KINDS.filter((kind) => minutes[kind] > 0).map((kind) => (
        <div key={kind}>
          <dt data-kind={kind}>{NAMES[kind]}</dt>
          <dd>{formatHours(minutes[kind])}</dd>
        </div>
      ))}
      {typical_wait !== null && (
        <div>
          <dt>Typical wait for you</dt>
          <dd>{formatHours(typical_wait)}</dd>
        </div>
      )}
    </dl>
  );
}

export function TimePage(): JSX.Element {
  // The way to another period keeps the focus, because its links stay.
  const { data, error } = useQuery({
    ...queries.time(useSearch()),
    placeholderData: keepPreviousData,
  });
  const { headingRef, onFocus } = useKeptFocus();
  return (
    <div className="work-page time-page" onFocus={onFocus}>
      <title>Time · Docket</title>
      {data === undefined ? (
        <>
          <h1 ref={headingRef} tabIndex={-1} className="title">
            Time
          </h1>
          <Pending error={error} />
          {error !== null && (
            <Link href="/time" className="button">
              This week
            </Link>
          )}
        </>
      ) : (
        <>
          <div className="way">
            <Head report={data} />
          </div>
          <h1 ref={headingRef} tabIndex={-1} className="title">
            {toHeadline(data.minutes)}
          </h1>
          <LaterError error={error} />
          <Totals minutes={data.minutes} typical_wait={data.typical_wait} />
          {sumOf(data.minutes) > 0 && (
            <div className="columns">
              {data.projects.length > 0 && (
                <Table from={data.from} to={data.to} projects={data.projects} />
              )}
              <section>
                <h2>{CHARTS[data.bar]}</h2>
                <Chart bar={data.bar} bars={data.bars} />
                {data.agents.length > 0 && <Agents agents={data.agents} />}
              </section>
            </div>
          )}
        </>
      )}
    </div>
  );
}
