// Files that the owner chooses, pastes or drops.
import type { JSX } from 'react';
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
