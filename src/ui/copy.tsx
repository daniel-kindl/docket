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

/**
 * Copies a prompt for T3 Code (SPEC.md, R-089). Where the browser cannot copy, the button shows the
 * text, selected, and nothing says that it was copied.
 */
export function CopyPrompt({
  text,
  label,
  about,
  className = 'button',
}: {
  text: string;
  label: string;
  /** What tells the button from the others of the page. */
  about?: string;
  className?: string;
}): JSX.Element {
  const [state, setState] = useState<'copied' | 'shown'>();
  const copy = async (): Promise<void> => {
    try {
      // The types do not know that an address without HTTPS has none, which is an error here.
      await navigator.clipboard.writeText(text);
      setState('copied');
    } catch {
      setState('shown');
    }
  };
  return (
    <span className="copy-prompt">
      {state === 'shown' ? (
        <input
          readOnly
          autoFocus
          className="code"
          aria-label={about === undefined ? 'Prompt' : `Prompt for ${about}`}
          value={text}
          onFocus={({ currentTarget }) => {
            currentTarget.select();
          }}
          onBlur={() => {
            setState(undefined);
          }}
        />
      ) : (
        <button
          type="button"
          className={className}
          aria-label={about === undefined ? undefined : `${label}: ${about}`}
          onClick={() => {
            void copy();
          }}
          onBlur={() => {
            setState(undefined);
          }}
        >
          {state === 'copied' ? 'Copied' : label}
        </button>
      )}
      <span className="hidden-text" role="status">
        {state === 'copied' && 'Copied'}
      </span>
    </span>
  );
}
