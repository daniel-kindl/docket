// The button that opens the dialog of a view. The form has a chunk of its own.
import { lazy, Suspense, type JSX } from 'react';
import type { ViewPage, ViewScope } from '../shared/schemas.ts';
import { Icon } from './icons.tsx';
import { DialogButton, Pending } from './parts.tsx';

const ViewForm = lazy(async () => {
  try {
    const form = await import('./view-form.tsx');
    return { default: form.ViewForm };
  } catch {
    const error = new Error('Docket does not answer. Load the page again.');
    return { default: () => <Pending error={error} /> };
  }
});

export function ViewButton({
  view,
  scope,
  className,
  onDone,
}: {
  /** The view to edit. Without it, a new one. */
  view?: ViewPage;
  /** What a new view from a board has. */
  scope?: ViewScope;
  className?: string;
  onDone?: (view: number) => void;
}): JSX.Element {
  const title = view === undefined ? 'New view' : 'Edit view';
  return (
    <DialogButton
      label={
        view === undefined ? (
          <>
            <Icon name="add" />
            {title}
          </>
        ) : (
          title
        )
      }
      title={title}
      {...(className === undefined ? {} : { className })}
    >
      {(close) => (
        <Suspense fallback={<Pending error={null} />}>
          <ViewForm
            {...(view === undefined ? {} : { view })}
            {...(scope === undefined ? {} : { scope })}
            close={close}
            onDone={(number) => {
              close();
              onDone?.(number);
            }}
          />
        </Suspense>
      )}
    </DialogButton>
  );
}
