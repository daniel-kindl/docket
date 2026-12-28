// A menu below its button. Escape or a click elsewhere closes it.
import { useEffect, useRef, useState, type RefObject } from 'react';

export function usePopup(): {
  areaRef: RefObject<HTMLDivElement | null>;
  buttonRef: RefObject<HTMLButtonElement | null>;
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
} {
  const areaRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }
    const closeOutside = ({ target }: Event): void => {
      if (target instanceof Node && areaRef.current?.contains(target) !== true) {
        setIsOpen(false);
      }
    };
    const closeOnEscape = ({ key }: KeyboardEvent): void => {
      // A dialog that the menu opened takes the key.
      if (key === 'Escape' && document.querySelector('dialog[open]') === null) {
        setIsOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('focusin', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('focusin', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [isOpen]);
  return { areaRef, buttonRef, isOpen, setIsOpen };
}
