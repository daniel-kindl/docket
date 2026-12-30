// The login says why it does not let the owner in (SPEC.md, R-054 and R-086).
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, type JSX } from 'react';
import { Redirect } from 'wouter';
import { ApiError, client, leave, queries, send, setUndo } from '../api.ts';
import { Brand, Pending } from '../parts.tsx';

function LoginForm({
  wait,
  problem,
  onTry,
}: {
  wait: number;
  /** Why the wait could not be read again. */
  problem: Error | null;
  onTry: () => void;
}): JSX.Element {
  const fieldRef = useRef<HTMLInputElement>(null);
  const { mutate, isPending, error, reset } = useMutation({
    mutationFn: async (password: string) => send('POST', '/api/login', { password }),
    onSuccess: () => {
      // An offer of an earlier session can still be there.
      setUndo(undefined);
      leave('/login', `/${location.search}`, { replace: true });
    },
    onError: async (failure) => {
      fieldRef.current?.focus();
      fieldRef.current?.select();
      // The last wrong password can be one too many. A server that does not answer cannot say it.
      if (!(failure instanceof ApiError && failure.status === 0)) {
        await client.invalidateQueries(queries.login);
      }
    },
  });
  const minutes = Math.ceil(wait / 60);
  const isWaiting = wait > 0;
  // The minutes are old when Docket does not answer.
  const isStuck = isWaiting && problem !== null;
  const message = isStuck
    ? problem.message
    : isWaiting
      ? `Too many wrong passwords. Wait ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`
      : error?.message;
  // Not the password is wrong, but the server.
  const isLost = error instanceof ApiError && (error.status === 0 || error.status >= 500);
  // After the wait, the last error is over too.
  useEffect(() => (isWaiting ? reset : undefined), [isWaiting, reset]);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (isStuck) {
          onTry();
          return;
        }
        if (isPending || isWaiting) {
          return;
        }
        mutate(fieldRef.current?.value ?? '');
      }}
    >
      <div className="field">
        <label htmlFor="password">Password</label>
        <input
          ref={fieldRef}
          id="password"
          type="password"
          autoComplete="current-password"
          required
          readOnly={isPending || isWaiting}
          aria-invalid={message !== undefined && !isLost && !isWaiting}
          aria-describedby={message === undefined ? undefined : 'password-error'}
          onChange={() => {
            reset();
          }}
        />
        {message !== undefined && (
          <p id="password-error" className="danger" role="alert">
            {message}
          </p>
        )}
      </div>
      <button
        type="submit"
        className="button main"
        aria-disabled={isPending || (isWaiting && !isStuck)}
      >
        {isStuck || (isLost && !isWaiting) ? 'Try again' : 'Log in'}
      </button>
    </form>
  );
}

function NoAnswer({ error, onTry }: { error: Error; onTry: () => void }): JSX.Element {
  return (
    <>
      <p className="danger" role="alert">
        {error.message}
      </p>
      <button type="button" className="button main" onClick={onTry}>
        Try again
      </button>
    </>
  );
}

export function LoginPage(): JSX.Element {
  const { data, error, refetch } = useQuery({
    ...queries.login,
    // The form is open again when the wait is over.
    refetchInterval: ({ state }) => {
      const { wait = 0 } = state.data ?? {};
      return wait > 0 && Math.min(wait, 60) * 1_000;
    },
  });
  const onTry = (): void => {
    void refetch();
  };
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
        error === null ? (
          <Pending error={null} />
        ) : (
          <NoAnswer error={error} onTry={onTry} />
        )
      ) : data.password_set ? (
        <LoginForm wait={data.wait} problem={error} onTry={onTry} />
      ) : (
        <>
          <p>No password is set. Run this on the server.</p>
          <code className="command">docket set-password</code>
        </>
      )}
    </main>
  );
}
