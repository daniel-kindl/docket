/** One line for each change and each refused request, without any content (SPEC.md, R-068). */
interface LogEntry {
  actor: 'owner' | 'agent' | 'system' | 'unknown';
  /** The number and the name of the key. */
  key?: number | undefined;
  name?: string | undefined;
  claim?: number | undefined;
  action: string;
  id?: string | undefined;
  result: string;
  /** The comment or the image of the task, or the status of the project, that `id` names. */
  item?: string | undefined;
}

export type Log = (entry: LogEntry) => void;

export function createLog(now: () => Date): Log {
  return (entry) => {
    process.stdout.write(`${JSON.stringify({ time: now().toISOString(), ...entry })}\n`);
  };
}
