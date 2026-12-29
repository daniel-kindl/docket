// A replacement for the helper on the server: it writes what the real one writes. The real one
// has its own tests, with real containers.
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { HelperStatus, UpdateState } from '../../src/shared/update.ts';
import type { Docket } from './docket.ts';

export interface Asked {
  number: number;
  version: string;
  at: string;
}

export class FakeHelper {
  readonly folder = mkdtempSync(join(tmpdir(), 'docket-update-'));

  constructor() {
    mkdirSync(join(this.folder, 'request'));
    mkdirSync(join(this.folder, 'status'));
  }

  get env(): Record<string, string> {
    return { DOCKET_UPDATE_DIR: this.folder };
  }

  /** A sign of life at this moment of the test. */
  write(docket: Docket, change: Partial<HelperStatus> = {}): void {
    const status = { alive: docket.now.toISOString(), start: null, update: null, ...change };
    const file = join(this.folder, 'status', 'status.json');
    writeFileSync(`${file}.next`, JSON.stringify(status));
    renameSync(`${file}.next`, file);
  }

  report(docket: Docket, change: Partial<UpdateState> = {}): void {
    const { number, version } = this.asked;
    const at = docket.now.toISOString();
    const update = { number, version, at, state: 'running' as const, reason: null, ...change };
    this.write(docket, { update });
  }

  get asked(): Asked {
    return this.read('request.json') as Asked;
  }

  read(name: string): unknown {
    return JSON.parse(readFileSync(join(this.folder, 'request', name), 'utf8'));
  }

  stop(): void {
    rmSync(this.folder, { recursive: true });
  }
}
