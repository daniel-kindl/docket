// The menu with what the owner needs less often.
import { useState, type JSX, type ReactNode } from 'react';
import { Link } from 'wouter';
import { Dialog } from './parts.tsx';
import { keepInPage, usePopup } from './popup.tsx';

/** An entry of the menu: a link, a click or a dialog. */
export type MenuItem = { label: string; isLast?: boolean } & (
  | { href: string }
  | { onSelect: () => void }
  | { title: string; dialog: (close: () => void) => ReactNode }
);

/** What the owner needs less often. Escape or a click elsewhere closes it. */
export function MoreActions({
  items,
  label = 'More',
  name = 'More actions',
}: {
  items: MenuItem[];
  label?: string;
  /** What the button is called. It starts with the label, or the row says what it belongs to. */
  name?: string;
}): JSX.Element | null {
  const { areaRef, buttonRef, isOpen, setIsOpen } = usePopup();
  const [asked, setAsked] = useState<string>();
  if (items.length === 0) {
    return null;
  }
  return (
    <div className="more-actions" ref={areaRef}>
      <button
        ref={buttonRef}
        type="button"
        className="button quiet"
        aria-label={name}
        aria-expanded={isOpen}
        onClick={() => {
          setIsOpen(!isOpen);
        }}
      >
        {label}
      </button>
      {isOpen && (
        <div className="popup" ref={keepInPage}>
          {items.map((item) =>
            'href' in item ? (
              <Link key={item.label} href={item.href} className="button">
                {item.label}
              </Link>
            ) : (
              <button
                key={item.label}
                type="button"
                className="button"
                onClick={() => {
                  setIsOpen(false);
                  // The entry is gone when its dialog closes, so the focus returns to the menu.
                  buttonRef.current?.focus();
                  if ('dialog' in item) {
                    setAsked(item.label);
                  } else {
                    item.onSelect();
                  }
                }}
              >
                {item.label}
              </button>
            ),
          )}
        </div>
      )}
      {items.map(
        (item) =>
          'dialog' in item && (
            <Dialog
              key={item.label}
              title={item.title}
              isOpen={asked === item.label}
              onChange={(isAsked) => {
                setAsked(isAsked ? item.label : undefined);
              }}
            >
              {item.dialog}
            </Dialog>
          ),
      )}
    </div>
  );
}
