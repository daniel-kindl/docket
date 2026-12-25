import { useQuery } from '@tanstack/react-query';
import { useState, type JSX } from 'react';
import type { Key, NewKey } from '../../shared/schemas.ts';
import { queries } from '../api.ts';
import { ActorIcon, DialogButton, Field, Pending, SendForm, Time } from '../parts.tsx';

function KeyRow({ entry }: { entry: Key }): JSX.Element {
  const { number, name, created_at: created, revoked_at: revoked } = entry;
  return (
    <tr>
      <td>
        <span className="actor">
          <ActorIcon actor={{ kind: 'agent', name }} />
          <span className="strong">{name}</span>
        </span>
      </td>
      <td className="muted wide-only">
        <Time at={created} />
      </td>
      <td>
        {revoked === null ? (
          <div className="buttons">
            <DialogButton label="Rename" name={`Rename ${name}`} title={`Rename ${name}`}>
              {(close) => (
                <SendForm
                  method="PATCH"
                  path={`/api/keys/${number}`}
                  label="Save"
                  onDone={close}
                  onCancel={close}
                >
                  <Field label="New name" name="name" maxLength={40} defaultValue={name} />
                </SendForm>
              )}
            </DialogButton>
            <DialogButton label="Revoke" name={`Revoke ${name}`} title={`Revoke ${name}?`}>
              {(close) => (
                <SendForm
                  path={`/api/keys/${number}/revoke`}
                  label="Revoke key"
                  tone="danger"
                  onDone={close}
                  onCancel={close}
                />
              )}
            </DialogButton>
          </div>
        ) : (
          <span className="muted">Revoked</span>
        )}
      </td>
    </tr>
  );
}

export function KeysPage(): JSX.Element {
  const { data, error } = useQuery(queries.keys);
  const [created, setCreated] = useState<NewKey>();
  return (
    <>
      <title>Keys · Docket</title>
      <header className="top">
        <h1>Keys</h1>
      </header>
      <div className="content page">
        <SendForm
          path="/api/keys"
          label="Create key"
          onDone={(answer) => {
            setCreated(answer as NewKey);
          }}
        >
          <Field label="Name" name="name" maxLength={40} />
        </SendForm>
        {created !== undefined && (
          <label className="field">
            New key
            <input
              readOnly
              className="code"
              value={created.key}
              onFocus={(event) => {
                event.currentTarget.select();
              }}
            />
            <span className="muted">Copy it now. Docket shows it only once.</span>
          </label>
        )}
        {data === undefined ? (
          <Pending error={error} />
        ) : (
          data.keys.length > 0 && (
            <table>
              <thead>
                <tr>
                  <th scope="col">Agent</th>
                  <th scope="col" className="wide-only">
                    Created
                  </th>
                  <th scope="col">Access</th>
                </tr>
              </thead>
              <tbody>
                {data.keys.map((entry) => (
                  <KeyRow key={entry.number} entry={entry} />
                ))}
              </tbody>
            </table>
          )
        )}
      </div>
    </>
  );
}
