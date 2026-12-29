// The page of one project (DESIGN.md), in sections. Its tasks are on its board.
import { useMutation, useQuery } from '@tanstack/react-query';
import type { JSX } from 'react';
import { Link } from 'wouter';
import type { ProjectPage as ProjectData } from '../../shared/schemas.ts';
import { ApiError, leave, queries, saveProject } from '../api.ts';
import { ChangeForm } from '../edit.tsx';
import { IDEA_STATE_NAMES } from '../format.ts';
import { ProjectMilestones } from '../milestones.tsx';
import { NewTask } from '../new-task.tsx';
import { ActorLabel, DialogButton, Markdown, OutsideLink, Pending, Time } from '../parts.tsx';
import '../projects.css';
import { ProjectStatuses } from '../statuses.tsx';
import { ArchiveButton, Deleted, DeleteForm, Section } from '../structure.tsx';
import { ProjectWay } from '../way.tsx';

function About({ project }: { project: ProjectData }): JSX.Element {
  const { key, workspace, description, repository, created_by } = project;
  return (
    <Section title="About">
      <div className="stack">
        {description !== '' && <Markdown text={description} />}
        <div className="facts muted">
          <span>
            {key}, {workspace.name}
          </span>
          <span className="fact">
            Created by <ActorLabel actor={created_by} />
          </span>
          {repository !== null && (
            <span className="address">
              <OutsideLink href={repository}>{repository.replace(/^https:\/\//, '')}</OutsideLink>
            </span>
          )}
        </div>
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
        <label className="switch">
          May complete tasks
          <input
            type="checkbox"
            role="switch"
            checked={isPending ? variables : project.agents_complete}
            onChange={({ target }) => {
              if (!isPending) {
                mutate(target.checked);
              }
            }}
          />
        </label>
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
        {ideas.map(({ number, title, state, by, at }) => (
          <li key={number}>
            <div>
              <Link href={`/dump/${number}`} className="strong">
                Idea {number} {title}
              </Link>
              <span className="muted">{IDEA_STATE_NAMES[state]}</span>
              <ActorLabel actor={by} />
            </div>
            <span>
              <Time at={at} />
            </span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function Actions({ project }: { project: ProjectData }): JSX.Element {
  const { key, name, description, repository, position, actions } = project;
  const path = `/api/projects/${key}`;
  return (
    <Section title="Project">
      <div className="buttons">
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
        <ArchiveButton path={path} archive={actions.includes('archive')} />
        {actions.includes('delete') && (
          <DialogButton label="Delete" title={`Delete ${key}`} className="button danger">
            {(close) => (
              <DeleteForm
                path={path}
                kind="project"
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
  // A project that was deleted a moment ago is still in the memory of the page.
  if (data === undefined || (error instanceof ApiError && error.status === 404)) {
    return <Pending error={error} />;
  }
  const { key, name, archived, milestones, statuses, ideas, deleted } = data;
  return (
    <>
      <title>{`${name} · Docket`}</title>
      <ProjectWay project={data} here="Project" />
      <header className="top narrow">
        <h1>{name}</h1>
        {archived && <span className="muted">Archived</span>}
        <span className="space" />
        <Link href={`/projects/${key}/board`} className="button">
          Board
        </Link>
        <NewTask project={key} opensTask />
      </header>
      <div className="sections">
        <About project={data} />
        <ProjectMilestones project={key} milestones={milestones} />
        <ProjectStatuses project={key} statuses={statuses} />
        <Agents project={data} />
        {ideas.length > 0 && <Ideas ideas={ideas} />}
        <Actions project={data} />
        <Deleted entries={deleted} />
      </div>
    </>
  );
}
