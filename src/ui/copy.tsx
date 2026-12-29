import { useState, type JSX } from 'react';

/** A text to take along. Without a secure address, the browser has no button for it. */
export function CopyField({ label, value }: { label: string; value: string }): JSX.Element {
  const [isCopied, setIsCopied] = useState(false);
  // The types do not know that an address without HTTPS has none.
  const clipboard = window.isSecureContext ? navigator.clipboard : undefined;
  return (
    <div className="copy">
      <input
        readOnly
        className="code"
        aria-label={label}
        value={value}
        onFocus={({ currentTarget }) => {
          currentTarget.select();
        }}
      />
      {clipboard !== undefined && (
        <button
          type="button"
          className="button"
          aria-label={`${isCopied ? 'Copied' : 'Copy'} ${label.toLowerCase()}`}
          onClick={() => {
            clipboard.writeText(value).then(
              () => {
                setIsCopied(true);
              },
              () => {
                setIsCopied(false);
              },
            );
          }}
        >
          {isCopied ? 'Copied' : 'Copy'}
        </button>
      )}
      <span className="hidden-text" role="status">
        {isCopied && `Copied ${label.toLowerCase()}`}
      </span>
    </div>
  );
}
