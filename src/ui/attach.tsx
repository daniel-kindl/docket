// Files that the owner chooses, pastes or drops.
import { useEffect, useEffectEvent, type JSX } from 'react';
import { Icon } from './icons.tsx';

export function AddFiles({
  onFiles,
  disabled = false,
}: {
  onFiles: (files: File[]) => void;
  disabled?: boolean;
}): JSX.Element {
  return (
    <label className="drop file">
      <Icon name="link" />
      <span>
        Paste, drop or <u>choose files</u>
      </span>
      <input
        type="file"
        multiple
        disabled={disabled}
        onChange={({ target }) => {
          onFiles([...(target.files ?? [])]);
          // The same file can be selected again, also after an error.
          target.value = '';
        }}
      />
    </label>
  );
}

/**
 * The files of a paste. A program that copies text can add a picture of it, and then the text is
 * what the owner means.
 */
export function pastedFiles(data: DataTransfer): File[] {
  const files = [...data.files];
  const isText =
    data.getData('text/plain') !== '' && files.every(({ type }) => type.startsWith('image/'));
  return isText ? [] : files;
}

export const hasFiles = (data: DataTransfer): boolean => data.types.includes('Files');

/** A paste or a drop in a dialog is for the dialog. */
const isForPage = ({ target }: Event): boolean =>
  !(target instanceof Element && target.closest('dialog') !== null);

/** The files that the owner pastes or drops anywhere on a page. */
export function useGivenFiles(isActive: boolean, onFiles: (files: File[]) => void): void {
  const take = useEffectEvent(onFiles);

  useEffect(() => {
    if (!isActive) {
      return undefined;
    }
    const paste = (event: ClipboardEvent): void => {
      const added = event.clipboardData === null ? [] : pastedFiles(event.clipboardData);
      if (added.length > 0 && isForPage(event)) {
        event.preventDefault();
        take(added);
      }
    };
    const over = (event: DragEvent): void => {
      if (event.dataTransfer !== null && hasFiles(event.dataTransfer) && isForPage(event)) {
        event.preventDefault();
      }
    };
    const drop = (event: DragEvent): void => {
      if (event.dataTransfer !== null && hasFiles(event.dataTransfer) && isForPage(event)) {
        event.preventDefault();
        take([...event.dataTransfer.files]);
      }
    };
    window.addEventListener('paste', paste);
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('paste', paste);
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  }, [isActive]);
}
