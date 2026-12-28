// What belongs to the whole Docket (DESIGN.md): the keys, the connections and the archive.
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState, type JSX, type ReactNode } from 'react';
import { Link } from 'wouter';
import type { Home, Key, NewKey, Workspace } from '../../shared/schemas.ts';
import { openLogin, queries, send } from '../api.ts';
import { MoreActions } from '../decision.tsx';
import { formatTime, GITHUB_PROBLEMS } from '../format.ts';
import '../head.css';
import { Icon } from '../icons.tsx';
import { ActorIcon, ActorLabel, DialogButton, Field, Pending, SendForm } from '../parts.tsx';
import '../projects.css';
import '../settings.css';
import { ArchiveButton, Deleted, WorkspaceActions } from '../structure.tsx';

const TABS = {
  agents: { path: '/settings', name: 'Agents' },
  connections: { path: '/settings/connections', name: 'Connections' },
  archive: { path: '/settings/archive', name: 'Archive' },
} as const;
type Tab = keyof typeof TABS;

function LogOut(): JSX.Element {
  const { mutate, isPending, error } = useMutation({
    mutationFn: async () => send('POST', '/api/logout'),
    onSuccess: openLogin,
  });
  return (
    <>
      {error !== null && (
        <span className="danger" role="alert">
          {error.message}
        </span>
      )}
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
    </>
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
          aria-label={`Copy ${label.toLowerCase()}`}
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
          <Icon name={isCopied ? 'check' : 'copy'} />
        </button>
      )}
      <span className="hidden-text" role="status">
        {isCopied && 'Copied'}
      </span>
    </div>
  );
}

function KeyRow({ entry }: { entry: Key }): JSX.Element {
  const { number, name, created_at, used_at, revoked_at } = entry;
  const path = `/api/keys/${number}`;
  return (
    <li>
      <ActorIcon actor={{ kind: 'agent', name }} />
      <div className="wide">
        <div className={revoked_at === null ? 'strong' : 'muted strong'}>{name}</div>
        <div className="facts muted">
          <span>Created {formatTime(created_at)}</span>
          {used_at !== null && <span>Used {formatTime(used_at)}</span>}
          {revoked_at !== null && <span>Revoked {formatTime(revoked_at)}</span>}
        </div>
      </div>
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
    <>
      <div className="heading">
        <h2>Keys</h2>
        <DialogButton
          label={
            <>
              <Icon name="add" />
              New key
            </>
          }
          title="New key"
          className="button main"
        >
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
      {created !== undefined && (
        <section className="new-key" aria-label="New key">
          <h3>{created.name}</h3>
          <CopyField key={created.number} label="Key" value={created.key} />
          <p role="status">Copy it now. Docket shows it only once.</p>
        </section>
      )}
      {data === undefined ? (
        <Pending error={error} />
      ) : (
        <>
          {data.keys.length > 0 && (
            <ul className="records" aria-label="Keys">
              {data.keys.map((entry) => (
                <KeyRow key={entry.number} entry={entry} />
              ))}
            </ul>
          )}
          <h2 className="next">Address for agents</h2>
          {data.addresses.map((address) => (
            <CopyField key={address} label={`Address ${address}`} value={address} />
          ))}
        </>
      )}
    </>
  );
}

const SIGNS = { good: 'check', off: 'minus', bad: 'warning' } as const;

function Connection({
  name,
  state,
  children,
  action,
}: {
  name: string;
  state: keyof typeof SIGNS;
  children: ReactNode;
  action?: ReactNode;
}): JSX.Element {
  return (
    <li>
      <span className="sign" data-state={state}>
        <Icon name={SIGNS[state]} />
      </span>
      <div className="wide">
        <h2>{name}</h2>
        <div role="status" aria-label={name} className={state === 'bad' ? 'danger' : 'muted'}>
          {children}
        </div>
      </div>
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
    <ul className="records" aria-label="Connections">
      <Connection
        name="Backup"
        state={backup === null ? 'off' : backup.failed ? 'bad' : last === null ? 'off' : 'good'}
      >
        {backup === null
          ? 'Off'
          : backup.failed
            ? `Failed${last === null ? '' : `. Last ${last}`}`
            : (last ?? 'None yet')}
      </Connection>
      <Connection
        name="GitHub"
        state={github === null ? 'good' : github === 'missing' ? 'off' : 'bad'}
      >
        {github === null ? 'No problem' : GITHUB_PROBLEMS[github]}
      </Connection>
      <Connection
        name="Notifications"
        state={({ on: 'good', off: 'off', failed: 'bad' } as const)[notifications]}
        action={notifications === 'off' ? undefined : <SendTest />}
      >
        {{ on: 'On', off: 'Off', failed: 'ntfy did not take the last message' }[notifications]}
      </Connection>
    </ul>
  );
}

function ArchivedWorkspace({ workspace }: { workspace: Workspace }): JSX.Element {
  return (
    <li>
      <div className="wide">
        <div className="strong">{workspace.name}</div>
        <div className="facts muted">
          Workspace <ActorLabel actor={workspace.created_by} />
        </div>
      </div>
      <WorkspaceActions workspace={workspace} />
    </li>
  );
}

function Archive(): JSX.Element {
  const { data, error } = useQuery(queries.projects);
  if (data === undefined) {
    return <Pending error={error} />;
  }
  const { archived, deleted } = data;
  return (
    <>
      <h2>Archived</h2>
      {archived.workspaces.length + archived.projects.length === 0 ? (
        <p className="muted">Nothing</p>
      ) : (
        <ul className="records" aria-label="Archived">
          {archived.workspaces.map((workspace) => (
            <ArchivedWorkspace key={workspace.workspace} workspace={workspace} />
          ))}
          {archived.projects.map(({ key, name, color, open_tasks, workspace_name, actions }) => (
            <li key={key}>
              <span className="dot" data-color={color} />
              <div className="wide">
                <Link href={`/projects/${key}`} className="strong">
                  {name}
                </Link>
                <div className="facts muted">
                  <span>{key}</span>
                  <span>{open_tasks} open</span>
                  <span>{workspace_name}</span>
                </div>
              </div>
              {actions.includes('restore') && (
                <ArchiveButton path={`/api/projects/${key}`} archive={false} name={name} />
              )}
            </li>
          ))}
        </ul>
      )}
      <Deleted entries={deleted} />
    </>
  );
}

export function SettingsPage({ tab }: { tab: Tab }): JSX.Element {
  const { data, error } = useQuery(queries.home);
  return (
    <>
      <title>Settings · Docket</title>
      <header className="top layouts">
        <h1>Settings</h1>
        <div className="segments" role="group" aria-label="Page">
          {(Object.keys(TABS) as Tab[]).map((other) => (
            <Link
              key={other}
              href={TABS[other].path}
              aria-current={other === tab ? 'true' : undefined}
            >
              {TABS[other].name}
            </Link>
          ))}
        </div>
        <span className="space" />
        {data?.login === true && <LogOut />}
      </header>
      <div className="panel">
        <div className="settings">
          {tab === 'agents' && <Agents />}
          {tab === 'connections' &&
            (data === undefined ? <Pending error={error} /> : <Connections home={data} />)}
          {tab === 'archive' && <Archive />}
        </div>
      </div>
    </>
  );
}
