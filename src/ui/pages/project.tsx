// The page of one project (DESIGN.md), in sections. Its tasks are on its board.
import { useMutation, useQuery } from '@tanstack/react-query';
import type { JSX } from 'react';
import { Link } from 'wouter';
import type { ProjectPage as ProjectData } from '../../shared/schemas.ts';
import '../about.css';
import { ApiError, leave, queries, saveProject } from '../api.ts';
import { ChangeForm } from '../edit.tsx';
import { IDEA_STATE_NAMES } from '../format.ts';
import { useKeptFocus } from '../kept-focus.ts';
import { ProjectMilestones } from '../milestones.tsx';
import { ActorLabel, DialogButton, LaterError, Markdown, OutsideLink, Pending } from '../parts.tsx';
import '../projects.css';
import '../settings.css';
import { ProjectStatuses } from '../statuses.tsx';
import { ArchiveButton, Deleted, DeleteForm, Section, Switch } from '../structure.tsx';
import { ProjectWay } from '../way.tsx';

function Edit({ project }: { project: ProjectData }): JSX.Element {
  const { key, name, description, repository, position } = project;
  return (
    <DialogButton label="Edit" title={`Edit ${name}`}>
      {(close) => (
        <ChangeForm
          save={async (changes) => saveProject(key, changes)}
          close={close}
          fields={[
            { name: 'name', label: 'Name', value: name, maxLength: 100 },
            {
              name: 'description',
              label: 'Description',
              value: description,
              maxLength: 30_000,
              isLong: true,
            },
            {
              name: 'repository',
              label: 'Repository',
              value: repository ?? '',
              required: false,
              placeholder: 'https://github.com/owner/repository',
            },
            {
              name: 'position',
              label: 'Place',
              value: String(position),
              type: 'number',
              min: 1,
            },
          ]}
        />
      )}
    </DialogButton>
  );
}

function About({ project }: { project: ProjectData }): JSX.Element {
  const { key, workspace, description, repository, created_by } = project;
  return (
    <Section title="About">
      <div className="stack">
        {description !== '' && <Markdown text={description} />}
        <dl className="about-facts project-facts">
          <div>
            <dt>Key</dt>
            <dd>{key}</dd>
          </div>
          <div>
            <dt>Workspace</dt>
            <dd>{workspace.name}</dd>
          </div>
          {repository !== null && (
            <div>
              <dt>Repository</dt>
              <dd className="address">
                <OutsideLink href={repository}>{repository.replace(/^https:\/\//, '')}</OutsideLink>
              </dd>
            </div>
          )}
          <div>
            <dt>Created</dt>
            <dd>
              <ActorLabel actor={created_by} />
            </dd>
          </div>
        </dl>
        <Edit project={project} />
      </div>
    </Section>
  );
}

function Agents({ project }: { project: ProjectData }): JSX.Element {
  const { mutate, isPending, variables, error } = useMutation({
    mutationFn: async (allowed: boolean) => saveProject(project.key, { agents_complete: allowed }),
  });
  return (
    <Section title="Agents">
      <div>
        <Switch
          name="May complete tasks"
          isOn={isPending ? variables : project.agents_complete}
          onChange={(allowed) => {
            if (!isPending) {
              mutate(allowed);
            }
          }}
        />
        {error !== null && (
          <p className="danger" role="alert">
            {error.message}
          </p>
        )}
      </div>
    </Section>
  );
}

/** What the Dump has for the project. */
function Ideas({ ideas }: Pick<ProjectData, 'ideas'>): JSX.Element {
  return (
    <Section title="Ideas">
      <ul aria-label="Ideas">
        {ideas.map(({ number, title, state, by }) => (
          <li key={number}>
            <div>
              <Link href={`/dump/${number}`} className="strong">
                {title}
              </Link>
              <ActorLabel actor={by} />
            </div>
            <span>{IDEA_STATE_NAMES[state]}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function Actions({ project }: { project: ProjectData }): JSX.Element {
  const { key, name, actions } = project;
  const path = `/api/projects/${key}`;
  return (
    <Section title="Project">
      <div className="buttons">
        <ArchiveButton path={path} archive={actions.includes('archive')} />
        {actions.includes('delete') && (
          <DialogButton label="Delete" title={`Delete ${name}?`} className="button quiet danger">
            {(close) => (
              <DeleteForm
                path={path}
                kind="project"
                typed={key}
                close={close}
                onDone={() => {
                  leave(`/projects/${key}`, '/projects');
                }}
              />
            )}
          </DialogButton>
        )}
      </div>
    </Section>
  );
}

export function ProjectPage({ projectKey }: { projectKey: string }): JSX.Element {
  const { data, error } = useQuery(queries.project(projectKey));
  const { headingRef, onFocus } = useKeptFocus();
  // A project that was deleted a moment ago is still in the memory of the page.
  if (data === undefined || (error instanceof ApiError && error.status === 404)) {
    return <Pending error={error} />;
  }
  const { key, name, archived, milestones, statuses, ideas, deleted } = data;
  return (
    <div className="parts" onFocus={onFocus}>
      <title>{`${name} · Docket`}</title>
      <ProjectWay project={data} here="Project">
        <span className="space" />
        <Link href={`/projects/${key}/board`} className="button">
          Board
        </Link>
      </ProjectWay>
      <header className="top">
        <h1 ref={headingRef} tabIndex={-1}>
          {name}
        </h1>
        {archived && <span className="muted">Archived</span>}
      </header>
      <LaterError error={error} />
      <div className="sections halves">
        <div>
          <About project={data} />
          <ProjectMilestones project={key} milestones={milestones} />
          {ideas.length > 0 && <Ideas ideas={ideas} />}
        </div>
        <div>
          <ProjectStatuses project={key} statuses={statuses} />
          <Agents project={data} />
          <Actions project={data} />
          <Deleted entries={deleted} />
        </div>
      </div>
    </div>
  );
}
