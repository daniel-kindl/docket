// What belongs to the whole Docket (DESIGN.md): the keys, the connections, the archive and the
// session.
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState, type JSX, type ReactNode } from 'react';
import { Link } from 'wouter';
import type {
  Client,
  Connections as ConnectionFacts,
  Home,
  Key,
  NewKey,
  ProjectList,
} from '../../shared/schemas.ts';
import { openLogin, queries, send } from '../api.ts';
import { CopyField } from '../copy.tsx';
import {
  BACKUP_PROBLEMS,
  formatDate,
  formatMinutes,
  formatSize,
  formatTime,
  GITHUB_PROBLEMS,
  UPDATE_FAILURES,
} from '../format.ts';
import { useKeptFocus } from '../kept-focus.ts';
import { ActorLabel, DialogButton, Field, OutsideLink, Pending, SendForm } from '../parts.tsx';
import '../projects.css';
import '../settings.css';
import { ArchiveButton, Deleted, Section, Switch, WorkspaceActions } from '../structure.tsx';

function LogOut(): JSX.Element {
  const { mutate, isPending, error } = useMutation({
    mutationFn: async () => send('POST', '/api/logout'),
    onSuccess: openLogin,
  });
  return (
    <>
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
    </>
  );
}

function Access({ of: { login, addresses } }: { of: ConnectionFacts }): JSX.Element {
  return (
    <Section title="Access">
      <ul className="access" aria-label="Access">
        <li>
          <h3>Login</h3>
          <span>{login ? 'On' : 'Off, open to the whole network'}</span>
          {login && <LogOut />}
        </li>
        {addresses.map((address) => (
          <li key={address}>
            <CopyField label={`Address ${address}`} value={address} />
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** The key can be revoked in the same dialog, after a second question. */
function EditKey({ entry, close }: { entry: Key; close: () => void }): JSX.Element {
  const [isRevoking, setIsRevoking] = useState(false);
  const path = `/api/keys/${entry.number}`;
  return isRevoking ? (
    <SendForm
      key="revoke"
      path={`${path}/revoke`}
      label="Revoke key"
      tone="danger"
      onDone={close}
      onCancel={close}
    >
      <p>Revoke the key of {entry.name}?</p>
    </SendForm>
  ) : (
    <SendForm
      key="rename"
      method="PATCH"
      path={path}
      label="Save"
      onDone={close}
      onCancel={close}
      extra={
        <button
          type="button"
          className="button danger revoke"
          onClick={() => {
            setIsRevoking(true);
          }}
        >
          Revoke
        </button>
      }
    >
      <Field label="Name" name="name" maxLength={40} defaultValue={entry.name} />
    </SendForm>
  );
}

function KeyRow({ entry }: { entry: Key }): JSX.Element {
  const { name, idle } = entry;
  return (
    <li>
      <div className="strong">
        <ActorLabel actor={{ kind: 'agent', name }} />
      </div>
      <span>{idle === null ? 'Never used' : `${formatMinutes(idle)} ago`}</span>
      <DialogButton label="Edit" name={`Edit ${name}`} title={name} className="button quiet">
        {(close) => <EditKey entry={entry} close={close} />}
      </DialogButton>
    </li>
  );
}

const CLIENTS: { client: Client; name: string; short: string }[] = [
  { client: 'claude', name: 'Claude Code', short: 'Claude' },
  { client: 'codex', name: 'Codex', short: 'Codex' },
  { client: 'antigravity', name: 'Antigravity', short: 'Antigravity' },
  { client: 'other', name: 'Other', short: 'Agent' },
];

function ConnectForm({
  addresses,
  onDone,
  onCancel,
}: {
  addresses: string[];
  onDone: (made: NewKey) => void;
  onCancel: () => void;
}): JSX.Element {
  // The name follows the product, until the owner writes their own.
  const [name, setName] = useState('Claude laptop');
  const [isOwn, setIsOwn] = useState(false);
  return (
    <SendForm
      path="/api/keys"
      label="Create key"
      onCancel={onCancel}
      onDone={(answer) => {
        onDone(answer as NewKey);
      }}
    >
      <div className="clients" role="radiogroup" aria-label="Agent">
        {CLIENTS.map((one, index) => (
          <label key={one.client}>
            <input
              type="radio"
              name="client"
              value={one.client}
              data-fills={isOwn ? undefined : 'name'}
              defaultChecked={index === 0}
              onChange={() => {
                if (!isOwn) {
                  setName(`${one.short} laptop`);
                }
              }}
            />
            {one.client !== 'other' && (
              <span className="icon agent" data-product={one.client} aria-hidden="true" />
            )}
            {one.name}
          </label>
        ))}
      </div>
      <Field
        label="Name"
        name="name"
        maxLength={40}
        value={name}
        onChange={({ currentTarget }) => {
          setName(currentTarget.value);
          setIsOwn(true);
        }}
      />
      <Field label="Address" name="address">
        <select name="address">
          {addresses.map((address) => (
            <option key={address}>{address}</option>
          ))}
        </select>
      </Field>
    </SendForm>
  );
}

/** The key and its commands. The server does not have them any more. */
function Created({
  made,
  name,
  isUsed,
  onClose,
}: {
  made: NewKey;
  /** Its name now, also after a new one. */
  name: string;
  isUsed: boolean;
  onClose: () => void;
}): JSX.Element {
  return (
    <section className="new-key" aria-label="New key">
      <header>
        <h3>
          <ActorLabel actor={{ kind: 'agent', name }} />
        </h3>
        <span className="muted">Shown once</span>
      </header>
      {made.setup.map((step) => (
        <div key={step.name}>
          <h4>{step.name}</h4>
          <CopyField label={step.name} value={step.text} />
        </div>
      ))}
      <footer>
        <span role="status" className="muted">
          {isUsed ? 'Connected' : 'Waits for the first call'}
        </span>
        <button type="button" className="button" onClick={onClose}>
          Done
        </button>
      </footer>
    </section>
  );
}

function Agents(): JSX.Element {
  const { data, error } = useQuery(queries.keys);
  const [made, setMade] = useState<NewKey>();
  const { headingRef, onFocus } = useKeptFocus();
  if (data === undefined) {
    return (
      <Section title="Agents">
        <Pending error={error} />
      </Section>
    );
  }
  const { keys, revoked, addresses } = data;
  // The list can be older than the new key.
  const entry = keys.find(({ number }) => number === made?.number);
  return (
    <Section title="Agents" headingRef={headingRef}>
      <div className="stack" onFocus={onFocus}>
        {made !== undefined && (entry?.revoked_at ?? null) === null && (
          <Created
            key={made.number}
            made={made}
            name={entry?.name ?? made.name}
            isUsed={(entry?.idle ?? null) !== null}
            onClose={() => {
              setMade(undefined);
            }}
          />
        )}
        {keys.length > revoked && (
          <ul className="keys-list" aria-label="Keys">
            {keys.map(
              (entry) => entry.revoked_at === null && <KeyRow key={entry.number} entry={entry} />,
            )}
          </ul>
        )}
        <div>
          <DialogButton label="Connect an agent" title="Connect an agent">
            {(close) => (
              <ConnectForm
                addresses={addresses}
                onCancel={close}
                onDone={(answer) => {
                  setMade(answer);
                  close();
                }}
              />
            )}
          </DialogButton>
        </div>
        {revoked > 0 && (
          <details className="revoked">
            <summary>
              Revoked <span>{revoked}</span>
            </summary>
            <ul aria-label="Revoked keys">
              {keys.map(
                ({ number, name, revoked_at }) =>
                  revoked_at !== null && (
                    <li key={number}>
                      <div>{name}</div>
                      <span>{formatDate(revoked_at)}</span>
                    </li>
                  ),
              )}
            </ul>
          </details>
        )}
      </div>
    </Section>
  );
}

const DOCS = 'https://github.com/daniel-kindl/docket/blob/main/docs/settings.md';

/** Once true, it stays so: what is first keeps its place while the owner looks at the answer. */
function useOnce(isNow: boolean): boolean {
  const [was, setWas] = useState(isNow);
  if (isNow && !was) {
    setWas(true);
  }
  return isNow || was;
}

/** A connection opens. With a problem, it is open already, and stays so when the problem ends. */
function Connection({
  name,
  state,
  isBad,
  children,
}: {
  name: string;
  state: string;
  isBad: boolean;
  children: ReactNode;
}): JSX.Element {
  const [isOpen, setIsOpen] = useState(isBad);
  const [wasBad, setWasBad] = useState(isBad);
  if (isBad !== wasBad) {
    setWasBad(isBad);
    setIsOpen(isOpen || isBad);
  }
  return (
    <li>
      <details
        open={isOpen}
        onToggle={({ currentTarget }) => {
          setIsOpen(currentTarget.open);
        }}
      >
        <summary>
          <h3>{name}</h3>
          <span role="status" className={isBad ? 'danger' : 'muted'}>
            {state}
          </span>
        </summary>
        <div className="more">{children}</div>
      </details>
    </li>
  );
}

function Facts({ facts }: { facts: [string, string | null][] }): JSX.Element {
  return (
    <dl className="connection-facts">
      {facts.map(
        ([name, value]) =>
          value !== null && (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ),
      )}
    </dl>
  );
}

/** A connection that is off names the setting that turns it on. */
function TurnOn({ setting, guide }: { setting: string; guide: string }): JSX.Element {
  return (
    <>
      <CopyField label={`Setting ${setting}`} value={setting} />
      <div>
        <OutsideLink href={`${DOCS}#${guide}`}>Guide</OutsideLink>
      </div>
    </>
  );
}

/** Asks the server to do something with a connection now, and says how it went. */
function Try({
  path,
  label,
  done,
  children,
}: {
  path: string;
  label: string;
  done: string;
  children?: ReactNode;
}): JSX.Element {
  const { mutate, isPending, isSuccess, error } = useMutation({
    mutationFn: async () => send('POST', path),
  });
  return (
    <div className="test">
      <button
        type="button"
        className="button"
        aria-disabled={isPending}
        onClick={() => {
          // A button that is disabled loses the focus.
          if (!isPending) {
            mutate();
          }
        }}
      >
        {label}
      </button>
      {children}
      <span role="status">{isSuccess && done}</span>
      {error !== null && (
        <span className="danger" role="alert">
          {error.message}
        </span>
      )}
    </div>
  );
}

function GitHubConnection({ of }: { of: ConnectionFacts['github'] }): JSX.Element {
  const { problem, read_at, open } = of;
  const isMissing = problem === 'missing';
  const connected = read_at === null ? 'Not read yet' : 'Connected';
  return (
    <Connection
      name="GitHub"
      state={problem === null ? connected : GITHUB_PROBLEMS[problem]}
      isBad={problem !== null && !isMissing}
    >
      {isMissing ? (
        <TurnOn setting="DOCKET_GITHUB_TOKEN_FILE=/run/secrets/github" guide="connect-github" />
      ) : (
        <Facts
          facts={[
            ['Last read', read_at === null ? 'None yet' : formatTime(read_at)],
            ['Open pull requests', String(open)],
          ]}
        />
      )}
      <Try path="/api/github/check" label="Check now" done="Checked">
        <OutsideLink href="https://github.com/settings/personal-access-tokens">
          Tokens on GitHub
        </OutsideLink>
      </Try>
    </Connection>
  );
}

function NotificationConnection({
  state,
}: {
  state: ConnectionFacts['notifications'];
}): JSX.Element {
  return (
    <Connection
      name="Notifications"
      state={{ on: 'On', off: 'Off', failed: 'ntfy did not take the last message' }[state]}
      isBad={state === 'failed'}
    >
      {state === 'off' ? (
        <TurnOn setting="DOCKET_NTFY_FILE=/run/secrets/ntfy" guide="messages-on-your-phone" />
      ) : (
        <Try path="/api/notifications/test" label="Send a test" done="Sent" />
      )}
    </Connection>
  );
}

function BackupConnection({ of }: { of: ConnectionFacts['backup'] }): JSX.Element {
  if (of === null) {
    return (
      <Connection name="Backup" state="Off" isBad={false}>
        <TurnOn setting="DOCKET_BACKUP=/backup" guide="settings" />
      </Connection>
    );
  }
  const { at, failed, reason, next, size, folder } = of;
  const last = at === null ? 'None yet' : formatTime(at);
  return (
    <Connection name="Backup" state={failed ? 'Failed' : last} isBad={failed}>
      <Facts
        facts={[
          ['Last copy', last],
          ['Size', size === null ? null : formatSize(size)],
          ['Reason', reason === null ? null : BACKUP_PROBLEMS[reason]],
          [failed ? 'Next try' : 'Next copy', formatTime(next)],
          ['Folder', folder],
        ]}
      />
    </Connection>
  );
}

function ConnectionsList({
  of: { github, notifications, backup },
}: {
  of: ConnectionFacts;
}): JSX.Element {
  const isBad = {
    github: github.problem !== null && github.problem !== 'missing',
    notifications: notifications === 'failed',
    backup: backup?.failed === true,
  };
  const wasBad = {
    github: useOnce(isBad.github),
    notifications: useOnce(isBad.notifications),
    backup: useOnce(isBad.backup),
  };
  const rows = {
    github: <GitHubConnection key="github" of={github} />,
    notifications: <NotificationConnection key="notifications" state={notifications} />,
    backup: <BackupConnection key="backup" of={backup} />,
  };
  /** A problem is first, and then what had one while the page was open. */
  const rank = (name: keyof typeof rows): number => (isBad[name] ? 0 : wasBad[name] ? 1 : 2);
  const names = ['github', 'notifications', 'backup'] as const;
  return (
    <ul className="connections" aria-label="Connections">
      {/* One list, so that a connection keeps its answer when it moves. */}
      {names.toSorted((a, b) => rank(a) - rank(b)).map((name) => rows[name])}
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
  ['Move', 'M'],
] as const;

function Keyboard({ isOn }: { isOn: boolean }): JSX.Element {
  const { mutate, isPending, error } = useMutation({
    mutationFn: async () => send('PATCH', '/api/settings', { single_keys: !isOn }),
  });
  return (
    <Section title="Keyboard" id="keyboard">
      <div>
        <Switch
          name="Single-key shortcuts"
          isOn={isOn}
          onChange={() => {
            if (!isPending) {
              mutate();
            }
          }}
        />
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

const LIST = new Intl.ListFormat('en-GB');

/** What the owner needs to know first (SPEC.md, R-084). */
function toHeadline(home: Home): string {
  const { github, notifications, backup, version, update, counts } = home;
  const bad = [
    ...(github !== null && github !== 'missing' ? ['GitHub'] : []),
    ...(notifications === 'failed' ? ['Notifications'] : []),
    ...(backup?.failed === true ? ['Backup'] : []),
  ];
  if (bad.length > 0) {
    const isOne = bad.length === 1 && notifications !== 'failed';
    return `${LIST.format(bad)} ${isOne ? 'needs' : 'need'} you`;
  }
  if (update.failed !== null) {
    return `${update.failed.version} was not installed`;
  }
  if (version.newer !== null) {
    return `${version.newer.version} is ready`;
  }
  return counts.keys === 0
    ? 'No agent connected'
    : `${counts.keys} ${counts.keys === 1 ? 'agent' : 'agents'} connected`;
}

export function SettingsPage(): JSX.Element {
  const { data: home, error } = useQuery(queries.home);
  const connections = useQuery(queries.connections);
  const projects = useQuery(queries.projects);
  const { archived, deleted } = projects.data ?? {};
  const hasProblem = useOnce((home?.problems ?? 0) > 0);
  const hasVersion = home !== undefined && (home.version.newer ?? home.update.failed) !== null;
  const version = home !== undefined && (
    <Section key="version" title="Version" id="version">
      <Versions home={home} />
    </Section>
  );
  const agents = <Agents key="agents" />;
  const linked = (
    <Section key="connections" title="Connections" id="connections">
      {connections.data === undefined ? (
        <Pending error={connections.error} />
      ) : (
        <ConnectionsList of={connections.data} />
      )}
    </Section>
  );
  return (
    <>
      <title>Settings · Docket</title>
      <div className="way">
        <span className="here">Settings</span>
      </div>
      <header className="top">
        <h1>{home === undefined ? 'Settings' : toHeadline(home)}</h1>
      </header>
      {home === undefined && error !== null && <Pending error={error} />}
      <div className="sections halves">
        <div>
          {hasProblem && linked}
          {hasVersion && version}
          {agents}
          {!hasProblem && linked}
        </div>
        <div>
          {!hasVersion && version}
          {connections.data !== undefined && <Access of={connections.data} />}
          {home !== undefined && <Keyboard isOn={home.single_keys} />}
          {projects.data === undefined && projects.error !== null && (
            <Pending error={projects.error} />
          )}
          {archived !== undefined && archived.workspaces.length + archived.projects.length > 0 && (
            <Archive archived={archived} />
          )}
          {deleted !== undefined && <Deleted entries={deleted} />}
        </div>
      </div>
    </>
  );
}
