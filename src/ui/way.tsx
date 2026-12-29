// The way above the headline of a page below another one: Back, and the path (SPEC.md, R-085).
import { useQuery } from '@tanstack/react-query';
import type { JSX, ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { queries } from './api.ts';
import { placeOf, useBefore } from './before.ts';
import { Icon } from './icons.tsx';

interface Step {
  name: string;
  href: string;
}

function Back({ above }: { above: Step }): JSX.Element {
  const [, navigate] = useLocation();
  const before = useBefore();
  const name = before?.name ?? above.name;
  const isAbove =
    before === undefined || before.path === placeOf(new URL(above.href, location.origin));
  return (
    <button
      type="button"
      className={`button back ${isAbove ? 'above' : ''}`}
      aria-label={`Back to ${name}`}
      onClick={() => {
        if (before === undefined) {
          navigate(above.href);
        } else {
          history.go(-before.steps);
        }
      }}
    >
      <Icon name="back" />
      <span className="cut">{name}</span>
    </button>
  );
}

export function Way({
  steps,
  here,
  above,
  children,
}: {
  steps: [Step, ...Step[]];
  here: string;
  /** The page above this one, when the path does not have it. */
  above?: Step | undefined;
  /** What the line has after the path. */
  children?: ReactNode;
}): JSX.Element {
  return (
    <div className="way">
      <Back above={above ?? steps.at(-1) ?? steps[0]} />
      <ol aria-label="Path">
        {steps.map(({ name, href }) => (
          <li key={href}>
            <Link href={href} className="cut">
              {name}
            </Link>
          </li>
        ))}
        <li aria-current="page">
          <span className="cut">{here}</span>
        </li>
      </ol>
      {children}
    </div>
  );
}

/** The way to a project, and to what is below it. */
export function ProjectWay({
  project,
  here,
  above,
  children,
}: {
  project: { key: string; name: string };
  /** What is below the project. Without it, the page is the project. */
  here?: string;
  above?: Step;
  children?: ReactNode;
}): JSX.Element {
  const { data } = useQuery(queries.projects);
  const all = [...(data?.projects ?? []), ...(data?.archived.projects ?? [])];
  const { workspace } = all.find(({ key }) => key === project.key) ?? {};
  // A workspace in the archive has no page.
  const group = data?.workspaces.find((one) => one.workspace === workspace);
  const first =
    group === undefined
      ? { name: 'Projects', href: '/projects' }
      : { name: group.name, href: `/projects?workspace=${group.workspace}` };
  const own = { name: project.name, href: `/projects/${project.key}/board` };
  return here === undefined ? (
    <Way steps={[first]} here={project.name}>
      {children}
    </Way>
  ) : (
    <Way steps={[first, own]} here={here} above={above}>
      {children}
    </Way>
  );
}
