import { chunk } from './chunk.tsx';

/** The tasks of a search, a view or a project. */
export const TaskResults = chunk('list', async () => (await import('./list.tsx')).ListView);
