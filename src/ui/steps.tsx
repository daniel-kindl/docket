// How to check a task. The steps of a list can be ticked, which only helps the owner to keep count.
import { fromMarkdown } from 'mdast-util-from-markdown';
import type { JSX } from 'react';
import { findDefinitions, Inline, Markdown, type MarkdownNode } from './parts.tsx';

interface Step {
  /** Where it is in the text. */
  at: number;
  /** Its first paragraph, and what is below that. */
  text: string;
  rest: string;
}

/** Each part of the text: a list of steps, or anything else as it is. */
type Part = { at: number } & ({ steps: Step[] } | { text: string });

interface Steps {
  parts: Part[];
  /** The places of all steps. */
  all: number[];
  definitions: string;
}

const startOf = ({ position }: MarkdownNode): number => position?.start.offset ?? 0;
const endOf = ({ position }: MarkdownNode): number => position?.end.offset ?? 0;

export function splitSteps(text: string): Steps {
  const { children } = fromMarkdown(text);
  const definitions = findDefinitions(children)
    .map((node) => text.slice(startOf(node), endOf(node)))
    .join('\n\n');
  const parts = children
    .filter(({ type }) => type !== 'definition')
    .map((node): Part => {
      const at = startOf(node);
      if (node.type !== 'list') {
        return { at, text: text.slice(at, endOf(node)) };
      }
      return {
        at,
        steps: node.children.map((item) => {
          const [first, ...more] = item.children;
          const isText = first?.type === 'paragraph' || first?.type === 'heading';
          const rest = isText ? more : item.children;
          const [start] = rest;
          // The lines of a step have its indent, which would make code of them.
          const indent = ' '.repeat((start?.position?.start.column ?? 1) - 1);
          const last = rest.at(-1);
          return {
            at: startOf(item),
            text: isText ? text.slice(startOf(first), endOf(first)) : 'Step',
            rest:
              start === undefined || last === undefined
                ? ''
                : text.slice(startOf(start), endOf(last)).replaceAll(`\n${indent}`, '\n'),
          };
        }),
      };
    });
  const all = parts.flatMap((part) => ('steps' in part ? part.steps.map(({ at }) => at) : []));
  return { parts, all, definitions };
}

export function StepList({
  steps: { parts, definitions },
  ticked,
  onTick,
}: {
  steps: Steps;
  ticked: ReadonlySet<number>;
  onTick: (at: number) => void;
}): JSX.Element {
  return (
    <>
      {parts.map((part) =>
        'steps' in part ? (
          <ol key={part.at} className="steps">
            {part.steps.map(({ at, text, rest }) => (
              <li key={at}>
                <label>
                  <input
                    type="checkbox"
                    checked={ticked.has(at)}
                    onChange={() => {
                      onTick(at);
                    }}
                  />
                  <span>
                    <Inline text={text} definitions={definitions} />
                  </span>
                </label>
                {rest !== '' && <Markdown text={`${rest}\n\n${definitions}`} />}
              </li>
            ))}
          </ol>
        ) : (
          <Markdown key={part.at} text={`${part.text}\n\n${definitions}`} />
        ),
      )}
    </>
  );
}
