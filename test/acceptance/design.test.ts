// The colors of the pages are those of DESIGN.md.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const read = (path: string): string =>
  readFileSync(join(import.meta.dirname, '../..', path), 'utf8');

/** The names and the values of one theme in the head of DESIGN.md. */
function colorsOf(theme: 'light' | 'dark'): Map<string, string> {
  const part = new RegExp(`^  ${theme}:\\n((?: {4}.*\\n)+)`, 'm').exec(read('DESIGN.md'))?.[1];
  return new Map(
    [...(part ?? '').matchAll(/^ {4}([\w-]+): '(#\w{6})'$/gm)].map(([, name = '', value = '']) => [
      name,
      value.toLowerCase(),
    ]),
  );
}

it('each color of DESIGN.md has its value in the styles', () => {
  const styles = read('src/ui/styles.css');
  const light = colorsOf('light');
  const dark = colorsOf('dark');
  expect(light.size).toBeGreaterThan(15);
  expect([...dark.keys()]).toEqual([...light.keys()]);
  for (const [name, value] of light) {
    const other = dark.get(name) ?? '';
    const written = new RegExp(`^  --${name}: (.*);$`, 'm').exec(styles)?.[1];
    expect(written, name).toBe(value === other ? value : `light-dark(${value}, ${other})`);
  }
});
