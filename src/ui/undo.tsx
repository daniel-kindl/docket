// The short offer to take the last change back (SPEC.md, R-078).
import { useMutation } from '@tanstack/react-query';
import { useEffect, type JSX } from 'react';
import { send, setUndo, useUndo } from './api.ts';

const SHOWN = 8_000;

export function UndoOffer(): JSX.Element {
  const offer = useUndo();
  const { mutate, reset, error, isPending } = useMutation({
    mutationFn: async (undo: string) => send('POST', '/api/undo', { undo }),
    onSuccess: (_, undo) => {
      // Another change can have its own offer by now.
      setUndo(undefined, undo);
    },
  });
  const word = offer?.word;
  useEffect(() => {
    reset();
    if (word === undefined) {
      return;
    }
    const timer = window.setTimeout(() => {
      setUndo(undefined, word);
    }, SHOWN);
    return () => {
      window.clearTimeout(timer);
    };
  }, [word, reset]);
  return (
    <div role="status" className="undo-place">
      {offer !== undefined && (
        <div className="undo">
          <span>{error?.message ?? offer.text}</span>
          {error === null && (
            <button
              type="button"
              disabled={isPending}
              onClick={() => {
                mutate(offer.word);
              }}
            >
              Undo
            </button>
          )}
        </div>
      )}
    </div>
  );
}
