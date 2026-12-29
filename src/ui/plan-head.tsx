// The head of the page "Plan" (DESIGN.md): the roadmap and the calendar, and what each one has.
import type { JSX, ReactNode } from 'react';
import { Link } from 'wouter';
import './head.css';

const LAYOUTS = {
  roadmap: { path: '/plan', name: 'Roadmap' },
  calendar: { path: '/plan/calendar', name: 'Calendar' },
} as const;
type PlanLayout = keyof typeof LAYOUTS;

export function PlanHead({
  layout,
  title = 'Plan',
  children,
  action,
}: {
  layout: PlanLayout;
  title?: string;
  /** What comes before the two pages. */
  children?: ReactNode;
  /** What comes after them. */
  action?: ReactNode;
}): JSX.Element {
  return (
    <>
      <title>{`${LAYOUTS[layout].name} · Docket`}</title>
      <div className="way">
        <span className="here">Plan</span>
        <span className="space" />
        {children}
        <div className="segments" role="group" aria-label="Page">
          {(Object.keys(LAYOUTS) as PlanLayout[]).map((other) => (
            <Link
              key={other}
              href={LAYOUTS[other].path}
              aria-current={other === layout ? 'true' : undefined}
            >
              {LAYOUTS[other].name}
            </Link>
          ))}
        </div>
        {action}
      </div>
      <header className="top">
        <h1>{title}</h1>
      </header>
    </>
  );
}
