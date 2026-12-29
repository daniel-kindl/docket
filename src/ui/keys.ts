// The single keys (SPEC.md, R-080). The owner can turn all of them off.
import { createContext, use, useEffect } from 'react';

/** Where a letter is only text. */
const TEXT = 'input:not([type=checkbox], [type=radio]), textarea, select, [contenteditable]';

/** Whether the single keys work. Until the server said so, they do not. */
export const SingleKeysContext = createContext(false);

/** What a control says about its key. With the setting off, the key does nothing. */
export function useKeyName(key: string | undefined): string | undefined {
  return use(SingleKeysContext) ? key?.toUpperCase() : undefined;
}

/** This key does something on the page that is open. Without `onPress`, it does nothing now. */
export function useSingleKey(key: string, onPress: (() => void) | undefined): void {
  const isOn = use(SingleKeysContext);
  useEffect(() => {
    if (!isOn || onPress === undefined) {
      return undefined;
    }
    const press = (event: KeyboardEvent): void => {
      const { ctrlKey, metaKey, altKey, shiftKey, repeat, target } = event;
      // On some keyboards, such as the Czech one, a digit needs Shift. The place of the key counts.
      const isKey = event.key.toLowerCase() === key || (!shiftKey && event.code === `Digit${key}`);
      if (!isKey || ctrlKey || metaKey || altKey || repeat) {
        return;
      }
      const isText = target instanceof Element && target.closest(TEXT) !== null;
      if (isText || document.querySelector('dialog[open]') !== null) {
        return;
      }
      event.preventDefault();
      onPress();
    };
    window.addEventListener('keydown', press);
    return () => {
      window.removeEventListener('keydown', press);
    };
  }, [key, isOn, onPress]);
}
