// A part of the UI with a file of its own, which the browser loads when the part opens.
import { useQuery } from '@tanstack/react-query';
import type { ComponentType, JSX } from 'react';
import { ApiError, LATE, LateError, send } from './api.ts';
import { Pending } from './parts.tsx';

/**
 * As a query, a part that did not load is tried again like the data of a page. The styles are not
 * in the file, because the browser would not try them again.
 */
export function chunk<Props extends object>(
  name: string,
  load: () => Promise<ComponentType<Props>>,
): ComponentType<Props> {
  return function Chunk(props: Props): JSX.Element {
    const { data, error } = useQuery({
      queryKey: ['chunk', name],
      queryFn: async () => {
        let timer: number | undefined;
        const late = new Promise<never>((_, reject) => {
          timer = window.setTimeout(() => {
            reject(new LateError());
          }, LATE);
        });
        try {
          return { Part: await Promise.race([load(), late]) };
        } catch (failure) {
          if (failure instanceof LateError) {
            throw failure;
          }
          // This fails when Docket does not answer.
          await send('GET', '/api/login');
          throw new ApiError(404, 'Docket has another version now. Load the page again.');
        } finally {
          window.clearTimeout(timer);
        }
      },
      // A single lost file is not another version yet.
      retry: (count, failure) => count < 2 && !(failure instanceof LateError),
      retryDelay: 1_000,
      staleTime: Infinity,
      gcTime: Infinity,
    });
    return data === undefined ? <Pending error={error} /> : <data.Part {...props} />;
  };
}
