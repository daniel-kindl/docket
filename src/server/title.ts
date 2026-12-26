// Finds the title and the charset of a page. The page comes from anywhere, so the scan goes
// through it once and never goes back (SPEC.md, R-051).

/** The most characters of a title. */
const TITLE_LENGTH = 200;

/** Their content is text, also where it looks like a tag. */
const TEXT_ELEMENTS = new Set([
  'iframe',
  'noembed',
  'noframes',
  'noscript',
  'script',
  'style',
  'textarea',
  'title',
  'xmp',
]);

const NAMED = new Map([
  ['amp', '&'],
  ['apos', "'"],
  ['bull', '•'],
  ['copy', '©'],
  ['euro', '€'],
  ['gt', '>'],
  ['hellip', '…'],
  ['laquo', '«'],
  ['ldquo', '“'],
  ['lsquo', '‘'],
  ['lt', '<'],
  ['mdash', '—'],
  ['middot', '·'],
  ['nbsp', ' '],
  ['ndash', '–'],
  ['quot', '"'],
  ['raquo', '»'],
  ['rdquo', '”'],
  ['reg', '®'],
  ['rsquo', '’'],
  ['times', '×'],
  ['trade', '™'],
]);

interface Tag {
  name: string;
  /** Only a `meta` tag has them, because only the tag for the charset needs them. */
  attributes: ReadonlyMap<string, string>;
  /** Where the content begins. */
  start: number;
  /** The content of an element with text only. Undefined without its end tag. */
  text: string | undefined;
}

const NO_ATTRIBUTES: ReadonlyMap<string, string> = new Map();

const isSpace = (sign: string): boolean =>
  sign === ' ' || sign === '\n' || sign === '\t' || sign === '\r' || sign === '\f';
const isLetter = (sign: string): boolean =>
  (sign >= 'a' && sign <= 'z') || (sign >= 'A' && sign <= 'Z');
const endsName = (sign: string): boolean => sign === '>' || sign === '/' || isSpace(sign);
const isInName = (sign: string): boolean => !endsName(sign);
const isBetween = (sign: string): boolean => sign === '/' || isSpace(sign);

function skip(page: string, from: number, isSkipped: (sign: string) => boolean): number {
  let at = from;
  while (at < page.length && isSkipped(page.charAt(at))) {
    at++;
  }
  return at;
}

/** The value of an attribute at `from`, and where it ends. Undefined without its end quote. */
function readValue(page: string, from: number): [string, number] | undefined {
  const quote = page.charAt(from);
  if (quote === '"' || quote === "'") {
    const end = page.indexOf(quote, from + 1);
    return end === -1 ? undefined : [page.slice(from + 1, end), end + 1];
  }
  const end = skip(page, from, (sign) => !isSpace(sign) && sign !== '>');
  return [page.slice(from, end), end];
}

/** The tag whose name begins at `from`. Undefined when it does not end. */
function readTag(page: string, from: number): Omit<Tag, 'text'> | undefined {
  let at = skip(page, from, isInName);
  const name = page.slice(from, at).toLowerCase();
  const attributes = name === 'meta' ? new Map<string, string>() : undefined;
  for (;;) {
    at = skip(page, at, isBetween);
    if (at >= page.length) {
      return undefined;
    }
    if (page.charAt(at) === '>') {
      return { name, attributes: attributes ?? NO_ATTRIBUTES, start: at + 1 };
    }
    // The first sign belongs to the name, also when it is `=`.
    const end = skip(page, at + 1, (sign) => !endsName(sign) && sign !== '=');
    const attribute = page.slice(at, end).toLowerCase();
    at = skip(page, end, isSpace);
    let value = '';
    if (page.charAt(at) === '=') {
      const read = readValue(page, skip(page, at + 1, isSpace));
      if (read === undefined) {
        return undefined;
      }
      [value, at] = read;
    }
    if (attributes !== undefined && !attributes.has(attribute)) {
      attributes.set(attribute, value);
    }
  }
}

/** Where a comment or the like that begins at `<` ends, or -1. */
function endOfComment(page: string, from: number): number {
  const [mark, length] = page.startsWith('<!--', from) ? ['-->', 2] : ['>', 2];
  const end = page.indexOf(mark, from + length);
  return end === -1 ? -1 : end + mark.length;
}

/** The start tags `title` and `meta` of a page. It skips comments and the content of elements with text only. */
function* startTags(page: string): Generator<Tag> {
  let at = page.indexOf('<');
  while (at !== -1) {
    const next = page.charAt(at + 1);
    const isEnd = next === '/' && isLetter(page.charAt(at + 2));
    let after = at + 1;
    if (next === '!' || next === '?' || (next === '/' && !isEnd)) {
      after = endOfComment(page, at);
    } else if (isEnd || isLetter(next)) {
      const tag = readTag(page, at + (isEnd ? 2 : 1));
      after = tag?.start ?? -1;
      if (tag !== undefined && !isEnd) {
        let text: string | undefined;
        if (TEXT_ELEMENTS.has(tag.name)) {
          const end = new RegExp(`</${tag.name}(?=[\\t\\n\\f\\r />])`, 'gi');
          end.lastIndex = tag.start;
          const found = end.exec(page);
          text = found === null ? undefined : page.slice(tag.start, found.index);
          after = found?.index ?? -1;
        }
        if (tag.name === 'title' || tag.name === 'meta') {
          yield { ...tag, text };
        }
        // Nothing after this tag is a tag.
        if (tag.name === 'plaintext') {
          return;
        }
      }
    }
    at = after === -1 ? -1 : page.indexOf('<', after);
  }
}

function character(code: number): string {
  const isCharacter = code > 0 && code <= 0x10_ff_ff && (code < 0xd800 || code > 0xdfff);
  return isCharacter ? String.fromCodePoint(code) : '�';
}

function decode(text: string): string {
  return text.replace(
    /&(?:#[xX]([0-9a-fA-F]+)|#([0-9]+)|([a-zA-Z][a-zA-Z0-9]*));/g,
    (whole, hex: string | undefined, decimal: string | undefined, name: string | undefined) => {
      if (name !== undefined) {
        return NAMED.get(name) ?? whole;
      }
      return character(hex === undefined ? Number(decimal) : Number.parseInt(hex, 16));
    },
  );
}

/** No character is cut in two. */
export function cutTitle(title: string): string {
  return title
    .slice(0, TITLE_LENGTH)
    .replace(/[\uD800-\uDBFF]$/, '')
    .trim();
}

/** One line of plain text, without what turns the direction of the text around it. */
function clean(text: string): string | null {
  const line = decode(text)
    .replace(/(?!\s)\p{Cc}|\p{Bidi_Control}|\p{Cs}/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  const title = cutTitle(line);
  // A title that nobody can see would be a link without a name.
  return /[^\p{Default_Ignorable_Code_Point}\p{Cf}\p{Z}]/u.test(title) ? title : null;
}

/** The text of the first `title` element, or null. */
export function findTitle(page: string): string | null {
  for (const tag of startTags(page)) {
    if (tag.name === 'title') {
      return tag.text === undefined ? null : clean(tag.text);
    }
  }
  return null;
}

/** The charset that a `meta` tag names. */
export function findCharset(page: string): string | undefined {
  for (const { name, attributes } of startTags(page)) {
    if (name === 'meta') {
      const isType = attributes.get('http-equiv')?.toLowerCase() === 'content-type';
      const found =
        attributes.get('charset') ??
        (isType ? charsetOf(attributes.get('content') ?? '') : undefined);
      if (found !== undefined) {
        return found;
      }
    }
  }
  return undefined;
}

/** The charset of a content type, such as `text/html; charset=utf-8`. */
export function charsetOf(type: string): string | undefined {
  return /;[\t ]*charset[\t ]*=[\t ]*["']?([^"';\t ]+)/i.exec(type)?.[1];
}
