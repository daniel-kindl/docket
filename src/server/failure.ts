// An error that nobody expected, or a full disk: what the log and the caller learn about it.

export const isDiskFull = (error: unknown): error is Error =>
  error instanceof Error &&
  'code' in error &&
  // Of the database, and of a file.
  (error.code === 'SQLITE_FULL' || error.code === 'ENOSPC');

interface Failure {
  status: 500 | 507;
  message: string;
  /** For the log. The text of an unexpected error can contain data, so it has its place only. */
  entry: { action: string; result: 'failed' | 'disk_full' };
}

export function describeFailure(error: unknown, action: string): Failure {
  if (isDiskFull(error)) {
    return {
      status: 507,
      message: 'The disk of the server is full, so nothing was saved.',
      entry: { action, result: 'disk_full' },
    };
  }
  const { stack = '', name } = error instanceof Error ? error : new Error('unknown');
  const place = stack.split('\n').find((line) => line.trimStart().startsWith('at '));
  return {
    status: 500,
    message: 'Docket has an internal error.',
    entry: { action: `error ${place?.trim() ?? name}`, result: 'failed' },
  };
}
