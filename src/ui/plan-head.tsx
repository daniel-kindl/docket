// The head of the page "Plan" (DESIGN.md): the roadmap and the calendar, and what each one has.
import type { JSX, ReactNode } from 'react';
import { Link } from 'wouter';
import './head.css';
import { Icon } from './icons.tsx';

const LAYOUTS = {
  roadmap: { path: '/plan', name: 'Roadmap' },
  calendar: { path: '/plan/calendar', name: 'Calendar' },
} as const;
type PlanLayout = keyof typeof LAYOUTS;

export function PlanHead({
  layout,
  children,
}: {
  layout: PlanLayout;
  children?: ReactNode;
}): JSX.Element {
  return (
    <>
      <title>{`${LAYOUTS[layout].name} · Docket`}</title>
      <header className="top layouts">
        <h1>Plan</h1>
        <div className="segments" role="group" aria-label="Page">
          {(Object.keys(LAYOUTS) as PlanLayout[]).map((other) => (
            <Link
              key={other}
              href={LAYOUTS[other].path}
              aria-current={other === layout ? 'true' : undefined}
            >
              <Icon name={other} />
              {LAYOUTS[other].name}
            </Link>
          ))}
        </div>
        {children}
      </header>
    </>
  );
}
