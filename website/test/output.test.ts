import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { BASE, DIST, ORIGIN, distFile } from './site.ts';

const REPOSITORY = 'https://github.com/daniel-kindl/docket';
const page = readFileSync(join(DIST, 'index.html'), 'utf8');

function attributes(text: string, name: string): string[] {
  return [...text.matchAll(new RegExp(`\\s${name}="([^"]*)"`, 'g'))].map((match) => match[1] ?? '');
}

function meta(name: string): string | undefined {
  return new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)"`).exec(page)?.[1];
}

void test('each file and anchor that the page names exists', () => {
  const styles = readdirSync(DIST, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.css'))
    .map((file) => readFileSync(join(DIST, file), 'utf8'));
  const names = [
    ...attributes(page, 'href'),
    ...attributes(page, 'src'),
    ...attributes(page, 'srcset').flatMap((set) =>
      set.split(',').map((entry) => entry.trim().split(' ')[0] ?? ''),
    ),
    ...[page, ...styles].flatMap((text) =>
      [...text.matchAll(/url\(["']?([^"')]+)["']?\)/g)].map((match) => match[1] ?? ''),
    ),
  ];
  assert.ok(names.length > 30);
  for (const name of names) {
    const url = new URL(name, `${ORIGIN}${BASE}`);
    if (url.origin !== ORIGIN) continue;
    const file = distFile(url.pathname);
    assert.ok(file !== undefined && existsSync(file), `missing: ${name}`);
    if (url.hash !== '') assert.ok(page.includes(` id="${url.hash.slice(1)}"`), `missing: ${name}`);
  }
});

void test('each part of the README that the page links to exists', () => {
  const readme = readFileSync(join(import.meta.dirname, '../../README.md'), 'utf8');
  const parts = [...readme.matchAll(/^#+ (.+)$/gm)].map((match) =>
    (match[1] ?? '').toLowerCase().replaceAll(' ', '-'),
  );
  const linked = attributes(page, 'href')
    .filter((href) => href.startsWith(`${REPOSITORY}#`))
    .map((href) => new URL(href).hash.slice(1))
    .filter((part) => part !== 'readme');
  assert.equal(linked.length, 2);
  for (const part of linked) assert.ok(parts.includes(part), `missing: ${part}`);
});

void test('a shared link has a title, a text and an image', () => {
  const canonical = /<link rel="canonical" href="([^"]*)"/.exec(page)?.[1];
  assert.equal(canonical, `${ORIGIN}${BASE}`);
  assert.match(page, /<title>Docket[^<]+<\/title>/);
  assert.ok((meta('description') ?? '').length > 50);
  assert.equal(meta('twitter:card'), 'summary_large_image');

  const image = new URL(meta('og:image') ?? '');
  assert.equal(image.origin, ORIGIN);
  const png = readFileSync(distFile(image.pathname) ?? '');
  assert.equal(png.toString('latin1', 1, 4), 'PNG');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630]);
});

void test('the page names no version, which would become old', () => {
  assert.ok(page.includes(`${REPOSITORY}/releases/latest/download/compose.yaml`));
  assert.doesNotMatch(page, /\bv?\d+\.\d+\.\d+\b/);
});
