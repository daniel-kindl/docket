// The button that opens the dialog of a view. The form has a chunk of its own.
import type { JSX } from 'react';
import type { ViewPage } from '../shared/schemas.ts';
import { chunk } from './chunk.tsx';
import { Icon } from './icons.tsx';
import { DialogButton } from './parts.tsx';

const ViewForm = chunk('view-form', async () => (await import('./view-form.tsx')).ViewForm);

export function ViewButton({
  view,
  className,
  onDone,
}: {
  /** The view to edit. Without it, a new one. */
  view?: ViewPage;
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
        <ViewForm
          {...(view === undefined ? {} : { view })}
          close={close}
          onDone={(number) => {
            close();
            onDone?.(number);
          }}
        />
      )}
    </DialogButton>
  );
}
