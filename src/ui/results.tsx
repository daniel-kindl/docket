// The tasks of a search or of a view. The list with its table has a chunk of its own.
import { lazy, Suspense, type ComponentProps, type JSX } from 'react';
import { Pending } from './parts.tsx';

const ListView = lazy(async () => {
  try {
    const list = await import('./list.tsx');
    return { default: list.ListView };
  } catch {
    const error = new Error('Docket does not answer. Load the page again.');
    return { default: () => <Pending error={error} /> };
  }
});

export function TaskResults(props: ComponentProps<typeof ListView>): JSX.Element {
  return (
    <Suspense fallback={<Pending error={null} />}>
      <ListView {...props} />
    </Suspense>
  );
}
