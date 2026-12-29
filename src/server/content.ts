// The parts of a task that people and agents edit: what an edit does to a checklist, and how a
// value looks in the history (SPEC.md, R-007 and R-017).
import type { ChecklistItem, TaskLink } from '../shared/schemas.ts';
import { Refusal } from './errors.ts';

export interface Checklist {
  items: ChecklistItem[];
  /** The highest ID so far. An ID is never used again. */
  lastItem: number;
}

interface EditedItem {
  id?: number | undefined;
  text: string;
  done?: boolean | undefined;
}

function refuseItem(task: string, field: string, id: number, problem: string): never {
  throw new Refusal(
    'invalid_input',
    `${field}: ${problem} ${id}.`,
    'Call get_task to see the checklist with its IDs.',
    task,
  );
}

/**
 * An item with its ID and the same text stays the same. Another text makes it a new, open one.
 * An item without an ID is new.
 */
export function editChecklist(task: string, before: Checklist, edited: EditedItem[]): Checklist {
  let { lastItem } = before;
  const seen = new Set<number>();

  const items = edited.map(({ id, text, done }): ChecklistItem => {
    if (id === undefined) {
      return { id: ++lastItem, text, done: done ?? false };
    }
    const old = before.items.find((item) => item.id === id);
    if (old === undefined) {
      return refuseItem(task, 'checklist', id, 'The task has no item');
    }
    if (seen.has(id)) {
      return refuseItem(task, 'checklist', id, 'The list has two items');
    }
    seen.add(id);
    return old.text === text
      ? { id, text, done: done ?? old.done }
      : { id: ++lastItem, text, done: false };
  });
  return { items, lastItem };
}

export function tickItems(task: string, items: ChecklistItem[], ticks: number[]): ChecklistItem[] {
  for (const id of ticks) {
    if (!items.some((item) => item.id === id)) {
      refuseItem(task, 'tick', id, 'The task has no item');
    }
  }
  return items.map((item) => (ticks.includes(item.id) ? { ...item, done: true } : item));
}

/** Both values for the history. The IDs show the difference when the texts are the same. */
export function checklistChange(
  old: ChecklistItem[],
  now: ChecklistItem[],
): { old: string; new: string } {
  const texts = { old: checklistText(old), new: checklistText(now) };
  const withIds = (items: ChecklistItem[]): string =>
    items.map((item) => `${item.id}. ${checklistText([item])}`).join('\n');
  return texts.old === texts.new ? { old: withIds(old), new: withIds(now) } : texts;
}

/** Whether a change of the history has another text, and not only a tick. */
export function isRewritten({ old, new: now }: { old: string; new: string }): boolean {
  const texts = (value: string): string => value.replaceAll(/^(?:\d+\. )?\[[x ]\] /gm, '');
  return texts(old) !== texts(now);
}

function checklistText(items: ChecklistItem[]): string {
  return items.map(({ text, done }) => `[${done ? 'x' : ' '}] ${text}`).join('\n');
}

export function uniqueLinks(links: TaskLink[]): TaskLink[] {
  return [...new Map(links.map((link) => [JSON.stringify([link.url, link.label]), link])).values()];
}

export function linksText(links: TaskLink[]): string {
  return links.map(({ url, label }) => (label === '' ? url : `${label}: ${url}`)).join('\n');
}

/** The way from a task back to itself, or nothing. */
export function findCycle(
  start: string,
  blockersOf: (task: string) => string[],
): string[] | undefined {
  const from = new Map<string, string>();
  const open = [start];
  for (let task = open.pop(); task !== undefined; task = open.pop()) {
    for (const blocker of blockersOf(task)) {
      if (blocker === start) {
        const path = [start];
        for (let step: string | undefined = task; step !== undefined; step = from.get(step)) {
          path.unshift(step);
        }
        return path;
      }
      if (!from.has(blocker)) {
        from.set(blocker, task);
        open.push(blocker);
      }
    }
  }
  return undefined;
}
