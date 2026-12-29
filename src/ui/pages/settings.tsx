// What belongs to the whole Docket (DESIGN.md): the keys, the connections, the archive and the
// session.
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState, type JSX, type ReactNode } from 'react';
import { Link } from 'wouter';
import type { Home, Key, NewKey, ProjectList } from '../../shared/schemas.ts';
import { openLogin, queries, send } from '../api.ts';
import { MoreActions } from '../decision.tsx';
import { formatDate, formatTime, GITHUB_PROBLEMS, UPDATE_FAILURES } from '../format.ts';
import { ActorLabel, DialogButton, Field, OutsideLink, Pending, SendForm } from '../parts.tsx';
import '../projects.css';
import '../settings.css';
import { ArchiveButton, Deleted, Section, WorkspaceActions } from '../structure.tsx';

function LogOut(): JSX.Element {
  const { mutate, isPending, error } = useMutation({
    mutationFn: async () => send('POST', '/api/logout'),
    onSuccess: openLogin,
  });
  return (
    <Section title="Session">
      <div className="buttons">
        <button
          type="button"
          className="button"
          disabled={isPending}
          onClick={() => {
            mutate();
          }}
        >
          Log out
        </button>
        {error !== null && (
          <span className="danger" role="alert">
            {error.message}
          </span>
        )}
      </div>
    </Section>
  );
}

/** A text to take along. Without a secure address, the browser has no button for it. */
function CopyField({ label, value }: { label: string; value: string }): JSX.Element {
  const [isCopied, setIsCopied] = useState(false);
  // The types do not know that an address without HTTPS has none.
  const clipboard = window.isSecureContext ? navigator.clipboard : undefined;
  return (
    <div className="copy">
      <input
        readOnly
        className="code"
        aria-label={label}
        value={value}
        onFocus={({ currentTarget }) => {
          currentTarget.select();
        }}
      />
      {clipboard !== undefined && (
        <button
          type="button"
          className="button"
          aria-label={`${isCopied ? 'Copied' : 'Copy'} ${label.toLowerCase()}`}
          onClick={() => {
            clipboard.writeText(value).then(
              () => {
                setIsCopied(true);
              },
              () => {
                setIsCopied(false);
              },
            );
          }}
        >
          {isCopied ? 'Copied' : 'Copy'}
        </button>
      )}
      <span className="hidden-text" role="status">
        {isCopied && `Copied ${label.toLowerCase()}`}
      </span>
    </div>
  );
}

function KeyRow({ entry }: { entry: Key }): JSX.Element {
  const { number, name, created_at, used_at, revoked_at } = entry;
  const path = `/api/keys/${number}`;
  return (
    <li>
      <div className="strong">
        <ActorLabel actor={{ kind: 'agent', name }} />
      </div>
      <span>
        {revoked_at !== null
          ? `Revoked ${formatTime(revoked_at)}`
          : used_at !== null
            ? `Used ${formatTime(used_at)}`
            : `Created ${formatTime(created_at)}`}
      </span>
      {revoked_at === null && (
        <MoreActions
          name={`More actions of ${name}`}
          items={[
            {
              label: 'Rename',
              title: `Rename ${name}`,
              dialog: (close) => (
                <SendForm method="PATCH" path={path} label="Save" onDone={close} onCancel={close}>
                  <Field label="New name" name="name" maxLength={40} defaultValue={name} />
                </SendForm>
              ),
            },
            {
              label: 'Revoke',
              title: `Revoke ${name}?`,
              dialog: (close) => (
                <SendForm
                  path={`${path}/revoke`}
                  label="Revoke key"
                  tone="danger"
                  onDone={close}
                  onCancel={close}
                />
              ),
            },
          ]}
        />
      )}
    </li>
  );
}

function Agents(): JSX.Element {
  const { data, error } = useQuery(queries.keys);
  const [created, setCreated] = useState<NewKey>();
  return (
    <Section title="Agents">
      <div className="stack">
        {data !== undefined && data.keys.length > 0 && (
          <ul aria-label="Keys">
            {data.keys.map((entry) => (
              <KeyRow key={entry.number} entry={entry} />
            ))}
          </ul>
        )}
        {created !== undefined && (
          <section className="new-key" aria-label="New key">
            <h3>{created.name}</h3>
            <CopyField key={created.number} label="Key" value={created.key} />
            <p role="status">Copy it now. Docket shows it only once.</p>
          </section>
        )}
        <div>
          <DialogButton label="New key" title="New key">
            {(close) => (
              <SendForm
                path="/api/keys"
                label="Create key"
                onCancel={close}
                onDone={(answer) => {
                  setCreated(answer as NewKey);
                  close();
                }}
              >
                <Field label="Name" name="name" maxLength={40} />
              </SendForm>
            )}
          </DialogButton>
        </div>
        {data === undefined ? (
          <Pending error={error} />
        ) : (
          <div className="addresses">
            <h3>Address for agents</h3>
            {data.addresses.map((address) => (
              <CopyField key={address} label={`Address ${address}`} value={address} />
            ))}
          </div>
        )}
      </div>
    </Section>
  );
}

function Connection({
  name,
  isBad,
  children,
  action,
}: {
  name: string;
  isBad: boolean;
  children: ReactNode;
  action?: ReactNode;
}): JSX.Element {
  return (
    <li>
      <h3>{name}</h3>
      <span role="status" aria-label={name} className={isBad ? 'danger' : ''}>
        {children}
      </span>
      {action}
    </li>
  );
}

function SendTest(): JSX.Element {
  const { mutate, isPending, isSuccess, error } = useMutation({
    mutationFn: async () => send('POST', '/api/notifications/test'),
  });
  return (
    <div className="test">
      <button
        type="button"
        className="button"
        disabled={isPending}
        onClick={() => {
          mutate();
        }}
      >
        Send a test
      </button>
      <span role="status">{isSuccess && 'Sent'}</span>
      {error !== null && (
        <span className="danger" role="alert">
          {error.message}
        </span>
      )}
    </div>
  );
}

function Connections({ home }: { home: Home }): JSX.Element {
  const { backup, github, notifications } = home;
  const last = backup === null || backup.at === null ? null : formatTime(backup.at);
  return (
    <ul className="connections" aria-label="Connections">
      <Connection name="Backup" isBad={backup?.failed === true}>
        {backup === null
          ? 'Off'
          : backup.failed
            ? `Failed${last === null ? '' : `. Last ${last}`}`
            : (last ?? 'None yet')}
      </Connection>
      <Connection name="GitHub" isBad={github !== null && github !== 'missing'}>
        {github === null ? 'No problem' : GITHUB_PROBLEMS[github]}
      </Connection>
      <Connection
        name="Notifications"
        isBad={notifications === 'failed'}
        action={notifications === 'off' ? undefined : <SendTest />}
      >
        {{ on: 'On', off: 'Off', failed: 'ntfy did not take the last message' }[notifications]}
      </Connection>
    </ul>
  );
}

function UpdateButton({ version, isAgain }: { version: string; isAgain: boolean }): JSX.Element {
  return (
    <DialogButton
      label={isAgain ? 'Try again' : 'Update'}
      title={`Update to ${version}?`}
      className="button main"
    >
      {(close) => (
        <SendForm path="/api/update" label="Update" onDone={close} onCancel={close}>
          <input type="hidden" name="version" value={version} />
        </SendForm>
      )}
    </DialogButton>
  );
}

function NotInstalled({ failed }: { failed: NonNullable<Home['update']['failed']> }): JSX.Element {
  return (
    <p className="danger">
      Failed {formatTime(failed.at)}. {UPDATE_FAILURES[failed.reason]}
    </p>
  );
}

function Versions({ home }: { home: Home }): JSX.Element {
  const { running, since, newer, check } = home.version;
  const { can, failed } = home.update;
  const isSame = failed !== null && failed.version === newer?.version;
  return (
    <ul className="versions" aria-label="Versions">
      <li>
        <div>
          <h3>{running}</h3>
          <p className="muted">Running since {formatDate(since)}</p>
          <p className="danger" role="status" aria-label="Check for a new version">
            {check?.failed === true &&
              `The check for a new version failed${
                check.at === null ? '' : `. Last good check ${formatTime(check.at)}`
              }`}
          </p>
        </div>
      </li>
      {failed !== null && !isSame && (
        <li>
          <div>
            <h3>{failed.version}</h3>
            <NotInstalled failed={failed} />
          </div>
        </li>
      )}
      {newer !== null && (
        <li>
          <div>
            <h3>{newer.version}</h3>
            {isSame ? (
              <NotInstalled failed={failed} />
            ) : (
              <p className="muted">Released {formatDate(newer.released_at)}</p>
            )}
          </div>
          <OutsideLink href={newer.notes}>Release notes</OutsideLink>
          {can && <UpdateButton version={newer.version} isAgain={isSame} />}
        </li>
      )}
    </ul>
  );
}

function Archive({ archived }: Pick<ProjectList, 'archived'>): JSX.Element {
  const { workspaces, projects } = archived;
  return (
    <Section title="Archive" id="archive">
      <ul aria-label="Archived">
        {workspaces.map((workspace) => (
          <li key={workspace.workspace}>
            <div>
              <span className="strong">{workspace.name}</span>
              <span className="muted">Workspace</span>
              <ActorLabel actor={workspace.created_by} />
            </div>
            <WorkspaceActions workspace={workspace} />
          </li>
        ))}
        {projects.map(({ key, name, open_tasks, workspace_name, actions }) => (
          <li key={key}>
            <div>
              <Link href={`/projects/${key}`} className="strong">
                {name}
              </Link>
              <span className="muted">Project in {workspace_name}</span>
              <span className="muted">{key}</span>
              <span className="muted">{open_tasks} open</span>
            </div>
            {actions.includes('restore') && (
              <ArchiveButton path={`/api/projects/${key}`} archive={false} name={name} />
            )}
          </li>
        ))}
      </ul>
    </Section>
  );
}

const KEYS = [
  ['Search or go to', 'Ctrl K'],
  ['New task', 'Alt N'],
  ['New idea', 'Alt I'],
] as const;

const SINGLE_KEYS = [
  ['Search', '/'],
  ['Next in the Inbox', 'J'],
  ['Previous in the Inbox', 'K'],
  ['Complete', 'C'],
  ['Send back', 'S'],
  ['Select an answer', '1 – 5'],
] as const;

function Keyboard({ isOn }: { isOn: boolean }): JSX.Element {
  const { mutate, isPending, error } = useMutation({
    mutationFn: async () => send('PATCH', '/api/settings', { single_keys: !isOn }),
  });
  return (
    <Section title="Keyboard" id="keyboard">
      <div>
        <button
          type="button"
          className="switch"
          role="switch"
          aria-checked={isOn}
          onClick={() => {
            if (!isPending) {
              mutate();
            }
          }}
        >
          Single-key shortcuts
        </button>
        {error !== null && (
          <span className="danger" role="alert">
            {error.message}
          </span>
        )}
        <dl className="keys">
          {[...KEYS, ...(isOn ? SINGLE_KEYS : [])].map(([name, key]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>
                <kbd>{key}</kbd>
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </Section>
  );
}

export function SettingsPage(): JSX.Element {
  const home = useQuery(queries.home);
  const projects = useQuery(queries.projects);
  const { archived, deleted } = projects.data ?? {};
  return (
    <>
      <title>Settings · Docket</title>
      <header className="top narrow">
        <h1>Settings</h1>
      </header>
      <div className="sections">
        <Agents />
        <Section title="Connections" id="connections">
          {home.data === undefined ? (
            <Pending error={home.error} />
          ) : (
            <Connections home={home.data} />
          )}
        </Section>
        {home.data !== undefined && (
          <Section title="Version" id="version">
            <Versions home={home.data} />
          </Section>
        )}
        {home.data !== undefined && <Keyboard isOn={home.data.single_keys} />}
        {projects.data === undefined && projects.error !== null && (
          <Pending error={projects.error} />
        )}
        {archived !== undefined && archived.workspaces.length + archived.projects.length > 0 && (
          <Archive archived={archived} />
        )}
        {deleted !== undefined && <Deleted entries={deleted} />}
        {home.data?.login === true && <LogOut />}
      </div>
    </>
  );
}
