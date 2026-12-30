// The head of the page "Plan" (DESIGN.md): the roadmap and the calendar, and what each one has.
import type { JSX, ReactNode, RefObject } from 'react';
import { Link } from 'wouter';
import { ApiError } from './api.ts';
import { Pending } from './parts.tsx';
import './head.css';

const LAYOUTS = {
  roadmap: { path: '/plan', name: 'Roadmap' },
  calendar: { path: '/plan/calendar', name: 'Calendar' },
} as const;
type PlanLayout = keyof typeof LAYOUTS;

export function PlanHead({
  layout,
  title = 'Plan',
  error,
  headingRef,
  children,
  action,
}: {
  layout: PlanLayout;
  title?: string;
  /** Why the data of before is still there. */
  error?: Error | null;
  headingRef?: RefObject<HTMLHeadingElement | null>;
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
        <h1 ref={headingRef} tabIndex={-1}>
          {title}
        </h1>
      </header>
      {/* The frame says it when Docket does not answer. */}
      {error instanceof ApiError && error.status !== 0 && <Pending error={error} />}
    </>
  );
}
