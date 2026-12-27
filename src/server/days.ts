import type { Period } from '../shared/schemas.ts';

// Days and local times in the one time zone of Docket (SPEC.md, R-008).

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export class Days {
  private readonly format: Intl.DateTimeFormat;

  constructor(readonly zone: string) {
    this.format = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  }

  /** What a clock on the wall shows, as if it were UTC. */
  private wall(time: number): number {
    const parts = new Map(
      this.format.formatToParts(time).map(({ type, value }) => [type, Number(value)]),
    );
    const part = (type: Intl.DateTimeFormatPartTypes): number => parts.get(type) ?? 0;
    return Date.UTC(
      part('year'),
      part('month') - 1,
      part('day'),
      part('hour'),
      part('minute'),
      part('second'),
    );
  }

  private offset(time: number): number {
    return this.wall(time) - Math.floor(time / 1000) * 1000;
  }

  /** Such as 2027-01-04T10:00. */
  toLocal(at: string): string {
    return new Date(this.wall(Date.parse(at))).toISOString().slice(0, 16);
  }

  /**
   * The moment of a local time. In autumn, one hour comes twice, and this is the first one. In
   * spring, one hour is missing, and a time in it is an hour later.
   */
  fromLocal(local: string): number {
    const wall = Date.parse(`${local}Z`);
    const [before, after] = [this.offset(wall - DAY), this.offset(wall + DAY)];
    const first = wall - before;
    return this.offset(first) !== before && this.offset(wall - after) === after
      ? wall - after
      : first;
  }

  /** The first moment of a day. */
  startOf(day: string): number {
    return this.fromLocal(`${day}T00:00`);
  }

  add(day: string, count: number): string {
    return new Date(Date.parse(day) + count * DAY).toISOString().slice(0, 10);
  }

  /** From Monday to Sunday. */
  weekOf(at: string): Period {
    return this.weekAround(this.toLocal(at).slice(0, 10));
  }

  /** From the Monday to the Sunday around a day. */
  weekAround(day: string): Period {
    const from = this.add(day, -((new Date(day).getUTCDay() + 6) % 7));
    return { from, to: this.add(from, 6) };
  }

  /** A whole month, a number of months after the one of this day. */
  monthOf(day: string, shift: number): Period {
    const [year = 0, month = 0] = day.split('-').map(Number);
    const at = (months: number, date: number): string =>
      new Date(Date.UTC(year, month - 1 + months, date)).toISOString().slice(0, 10);
    return { from: at(shift, 1), to: at(shift + 1, 0) };
  }

  /** How many days a period has, with its first and its last one. */
  count({ from, to }: Period): number {
    return Math.round((Date.parse(to) - Date.parse(from)) / DAY) + 1;
  }
}
