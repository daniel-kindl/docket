import { useQuery } from '@tanstack/react-query';
import type { JSX } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import type { Period, TimeMinutes } from '../../shared/schemas.ts';
import { queries } from '../api.ts';
import { formatWork, TIME_KINDS } from '../format.ts';
import { Field, Pending } from '../parts.tsx';
import { KINDS } from '../time.tsx';

function Cells({ minutes }: { minutes: TimeMinutes }): JSX.Element {
  return (
    <>
      {KINDS.map((kind) => (
        <td key={kind}>{formatWork(minutes[kind])}</td>
      ))}
    </>
  );
}

export function TimePage(): JSX.Element {
  const search = useSearch();
  const [, navigate] = useLocation();
  const { data, error } = useQuery(queries.time(search));
  const project = new URLSearchParams(search).get('project');
  const periodPath = ({ from, to }: Period): string =>
    `/time?${new URLSearchParams({ from, to, ...(project === null ? {} : { project }) })}`;
  return (
    <>
      <title>Time · Docket</title>
      <header className="top">
        <h1>Time</h1>
        {data !== undefined && (
          <>
            <span className="space" />
            <Link href={periodPath(data.previous)} className="button">
              Previous
            </Link>
            <Link href={periodPath(data.next)} className="button">
              Next
            </Link>
            <form
              key={periodPath(data)}
              className="period"
              onSubmit={(event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                const day = (name: string): string => {
                  const value = form.get(name);
                  return typeof value === 'string' ? value : '';
                };
                navigate(periodPath({ from: day('from'), to: day('to') }));
              }}
            >
              <Field label="From" name="from" type="date" defaultValue={data.from} />
              <Field label="To" name="to" type="date" defaultValue={data.to} />
              <button type="submit" className="button">
                Show
              </button>
            </form>
          </>
        )}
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
          {data.projects.map((project) => (
            <tbody key={project.key}>
              <tr className="strong">
                <th scope="row">
                  <Link href={`/projects/${project.key}`}>{project.name}</Link>
                </th>
                <Cells minutes={project.minutes} />
              </tr>
              {project.tasks.map((task) => (
                <tr key={task.id}>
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
          <tfoot>
            <tr className="strong">
              <th scope="row">Total</th>
              <Cells minutes={data.minutes} />
            </tr>
          </tfoot>
        </table>
      )}
    </>
  );
}
