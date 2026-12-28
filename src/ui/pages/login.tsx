import { useQuery } from '@tanstack/react-query';
import type { JSX } from 'react';
import { Redirect } from 'wouter';
import { leave, queries } from '../api.ts';
import { Brand, Field, Pending, SendForm } from '../parts.tsx';

export function LoginPage(): JSX.Element {
  const { data, error } = useQuery(queries.login);
  if (data?.logged_in === true) {
    return <Redirect to={`/${location.search}`} replace />;
  }
  return (
    <main className="login">
      <title>Log in · Docket</title>
      <h1>
        <Brand />
      </h1>
      {data === undefined ? (
        <Pending error={error} />
      ) : data.password_set ? (
        <SendForm
          path="/api/login"
          label="Log in"
          onDone={() => {
            leave('/login', `/${location.search}`, { replace: true });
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
