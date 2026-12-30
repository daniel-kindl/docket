// The owner's password and sessions, and the keys of agents.
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { Key, NewKey } from '../shared/schemas.ts';
import type { Clock } from './clock.ts';
import type { Db } from './database.ts';
import { Refusal, WrongFields } from './errors.ts';
import { isDiskFull } from './failure.ts';
import { minutesBetween } from './view.ts';

const MINUTE = 60_000;
const LOGIN_WINDOW = 15 * MINUTE;
const LOGIN_TRIES = 5;
/** An agent makes many calls in a row, and not each one is worth a change of the database. */
const USE_STEP = 60_000;
const SESSION_IDLE = 30 * 24 * 60 * MINUTE;
const PASSWORD_LENGTH = 12;
const SCRYPT = { N: 2 ** 16, r: 8, p: 1, maxmem: 2 ** 27 };

/** On a full disk, the owner and the agents can still read. The last use is not worth a refusal. */
function unlessFull(write: () => void): void {
  try {
    write();
  } catch (error) {
    if (!isDiskFull(error)) {
      throw error;
    }
  }
}

/** For random secrets only. A password needs scrypt. */
export function hashSecret(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}

export function newSecret(prefix: string): string {
  return prefix + randomBytes(32).toString('base64url');
}

/** A key can be revoked while its upload runs. Call it in the step that stores the file. */
export function requireWorkingKey(db: Db, { number }: AgentKey, task?: string): void {
  const working = db.prepare('SELECT 1 FROM keys WHERE number = ? AND revoked_at IS NULL');
  if (working.get(number) === undefined) {
    throw new Refusal('not_found', 'This address does not work any more.', '', task);
  }
}

export interface AgentKey {
  number: number;
  name: string;
}

export class Access {
  constructor(
    private readonly db: Db,
    private readonly now: Clock,
    /** After the stored last use of a key has changed. */
    private readonly onUse: () => void = () => undefined,
  ) {}

  setPassword(password: string): void {
    if (password.length < PASSWORD_LENGTH) {
      throw new Error(`The password needs at least ${PASSWORD_LENGTH} characters.`);
    }
    const salt = randomBytes(16);
    const hash = scryptSync(password, salt, 32, SCRYPT);
    const value = `${salt.toString('hex')}:${hash.toString('hex')}`;
    this.db
      .transaction(() => {
        this.db
          .prepare(
            `INSERT INTO settings (name, value) VALUES ('password', ?)
             ON CONFLICT (name) DO UPDATE SET value = excluded.value`,
          )
          .run(value);
        this.db.prepare('DELETE FROM sessions').run();
        this.db.prepare('DELETE FROM login_failures').run();
      })
      .immediate();
  }

  private storedPassword(): string | undefined {
    return this.db
      .prepare<[], string>(`SELECT value FROM settings WHERE name = 'password'`)
      .pluck()
      .get();
  }

  hasPassword(): boolean {
    return this.storedPassword() !== undefined;
  }

  /**
   * Returns the token of a new session. The transaction keeps parallel tries within the limit,
   * and a password that changes at the same time ends this session too.
   */
  login(password: string, origin: string): { token: string } | 'wrong' | 'limited' {
    return this.db.transaction(() => this.tryLogin(password, origin)).immediate();
  }

  private tryLogin(password: string, origin: string): { token: string } | 'wrong' | 'limited' {
    const now = this.now();
    this.db
      .prepare('DELETE FROM login_failures WHERE at <= ?')
      .run(new Date(now.getTime() - LOGIN_WINDOW).toISOString());
    const { failures } = this.failed(now);
    if (failures >= LOGIN_TRIES) {
      return 'limited';
    }
    if (!this.isPassword(password)) {
      this.db.prepare('INSERT INTO login_failures (at) VALUES (?)').run(now.toISOString());
      if (failures + 1 >= LOGIN_TRIES) {
        this.db.prepare('UPDATE login_failures SET at = ?').run(now.toISOString());
      }
      return 'wrong';
    }
    this.db.prepare('DELETE FROM login_failures').run();
    const token = newSecret('');
    this.db
      .prepare('INSERT INTO sessions (token_hash, origin, used_at) VALUES (?, ?, ?)')
      .run(hashSecret(token), origin, now.toISOString());
    return { token };
  }

  /** The seconds until the login takes a password again. */
  readWait(): number {
    const now = this.now();
    const { failures, first } = this.failed(now);
    return failures < LOGIN_TRIES || first === null
      ? 0
      : Math.ceil((Date.parse(first) + LOGIN_WINDOW - now.getTime()) / 1_000);
  }

  /** The limit lasts 15 minutes from the fifth failure, and a failure counts for 15 minutes. */
  private failed(now: Date): { failures: number; first: string | null } {
    return (
      this.db
        .prepare<[string], { failures: number; first: string | null }>(
          'SELECT count(*) AS failures, min(at) AS first FROM login_failures WHERE at > ?',
        )
        .get(new Date(now.getTime() - LOGIN_WINDOW).toISOString()) ?? { failures: 0, first: null }
    );
  }

  private isPassword(password: string): boolean {
    const [salt, hash] = (this.storedPassword() ?? '').split(':');
    if (salt === undefined || hash === undefined) {
      return false;
    }
    const actual = scryptSync(password, Buffer.from(salt, 'hex'), 32, SCRYPT);
    return timingSafeEqual(actual, Buffer.from(hash, 'hex'));
  }

  /** A session is valid for the address on which it began, and only there. */
  useSession(token: string, origin: string): boolean {
    const now = this.now();
    const isValid = this.hasSession(token, origin, now);
    unlessFull(() => {
      this.db
        .prepare('DELETE FROM sessions WHERE used_at <= ?')
        .run(new Date(now.getTime() - SESSION_IDLE).toISOString());
      if (isValid) {
        this.db
          .prepare('UPDATE sessions SET used_at = ? WHERE token_hash = ?')
          .run(now.toISOString(), hashSecret(token));
      }
    });
    return isValid;
  }

  /** Unlike `useSession`, this does not extend the session. */
  hasSession(token: string, origin: string, now = this.now()): boolean {
    const oldest = new Date(now.getTime() - SESSION_IDLE).toISOString();
    return (
      this.db
        .prepare('SELECT 1 FROM sessions WHERE token_hash = ? AND origin = ? AND used_at > ?')
        .get(hashSecret(token), origin, oldest) !== undefined
    );
  }

  logout(token: string): void {
    this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashSecret(token));
  }

  findKey(key: string): AgentKey | undefined {
    const found = this.db
      .prepare<[string], AgentKey>(
        'SELECT number, name FROM keys WHERE key_hash = ? AND revoked_at IS NULL',
      )
      .get(hashSecret(key));
    if (found !== undefined) {
      const now = this.now();
      const step = new Date(now.getTime() - USE_STEP).toISOString();
      unlessFull(() => {
        const { changes } = this.db
          .prepare('UPDATE keys SET used_at = ? WHERE number = ? AND ifnull(used_at, ?) <= ?')
          .run(now.toISOString(), found.number, '', step);
        if (changes > 0) {
          this.onUse();
        }
      });
    }
    return found;
  }

  listKeys(): Key[] {
    const now = this.now().toISOString();
    return this.db
      .prepare<[], Omit<Key, 'idle'>>(
        'SELECT number, name, created_at, used_at, revoked_at FROM keys ORDER BY number',
      )
      .all()
      .map((key) => ({
        ...key,
        idle: key.used_at === null ? null : minutesBetween(key.used_at, now),
      }));
  }

  createKey(name: string): Pick<NewKey, 'number' | 'name' | 'key'> {
    this.refuseUsedName(name);
    const key = newSecret('dkt_');
    const { lastInsertRowid } = this.db
      .prepare('INSERT INTO keys (name, key_hash, created_at) VALUES (?, ?, ?)')
      .run(name, hashSecret(key), this.now().toISOString());
    return { number: Number(lastInsertRowid), name, key };
  }

  renameKey(number: number, name: string): void {
    this.refuseUsedName(name, number);
    const { changes } = this.db
      .prepare('UPDATE keys SET name = ? WHERE number = ?')
      .run(name, number);
    this.refuseMissing(changes, number);
  }

  revokeKey(number: number): void {
    const { changes } = this.db
      .prepare('UPDATE keys SET revoked_at = coalesce(revoked_at, ?) WHERE number = ?')
      .run(this.now().toISOString(), number);
    this.refuseMissing(changes, number);
  }

  private refuseUsedName(name: string, except = 0): void {
    const used = this.db
      .prepare('SELECT 1 FROM keys WHERE name = ? AND number <> ?')
      .get(name, except);
    if (used !== undefined) {
      const problem = `A key named "${name}" exists already.`;
      throw new WrongFields([{ field: 'name', problem }], 'Use another name.', {
        code: 'conflict',
        message: problem,
      });
    }
  }

  private refuseMissing(changes: number, number: number): void {
    if (changes === 0) {
      throw new Refusal('not_found', `Key ${number} does not exist.`, 'Load the list of keys.');
    }
  }
}
