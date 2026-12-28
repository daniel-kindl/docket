import { useQuery } from '@tanstack/react-query';
import type { JSX } from 'react';
import { useLocation } from 'wouter';
import { queries } from '../api.ts';
import { Icon } from '../icons.tsx';
import { Field, Pending, SendForm } from '../parts.tsx';

export function LoginPage(): JSX.Element {
  const { data, error } = useQuery(queries.login);
  const [, navigate] = useLocation();
  return (
    <main className="login">
      <title>Log in · Docket</title>
      <h1>
        <span className="logo">
          <Icon name="check" />
        </span>
        Docket
      </h1>
      {data === undefined ? (
        <Pending error={error} />
      ) : data.password_set ? (
        <SendForm
          path="/api/login"
          label="Log in"
          onDone={() => {
            navigate(`/${location.search}`);
          }}
        >
          <Field label="Password" name="password" type="password" autoComplete="current-password" />
        </SendForm>
      ) : (
        <p>
          No password is set. Run <code>docket set-password</code> on the server.
        </p>
      )}
    </main>
  );
}
