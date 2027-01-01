// The way above the headline of a page below another one: Back, and the path (SPEC.md, R-085).
import type { JSX, ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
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
  children,
}: {
  steps: [Step, ...Step[]];
  here: string;
  /** What the line has after the path. */
  children?: ReactNode;
}): JSX.Element {
  return (
    <div className="way">
      <Back above={steps.at(-1) ?? steps[0]} />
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
  children,
}: {
  project: { key: string; name: string };
  /** What is below the project. Without it, the page is the project. */
  here?: string;
  children?: ReactNode;
}): JSX.Element {
  const plan = { name: 'Plan', href: '/' };
  const own = { name: project.name, href: `/projects/${project.key}` };
  return (
    <Way steps={here === undefined ? [plan] : [plan, own]} here={here ?? project.name}>
      {children}
    </Way>
  );
}
