// The scan for a title and the check of an address, as tables. The tests of the pages are in
// titles-page.test.ts and titles-connect.test.ts.
import { describe, expect, it } from 'vitest';
import { isPublic } from '../../src/server/addresses.ts';
import { findTitle } from '../../src/server/title.ts';

const SIZE = 1_000_000;
const fill = (part: string): string => part.repeat(Math.ceil(SIZE / part.length)).slice(0, SIZE);

describe('R-051: the scan for a title', () => {
  const hostile: Record<string, string> = {
    'angle brackets': fill('<'),
    'open tags': fill('<a '),
    'open values': fill('<a b="'),
    'open comments': fill('<!--'),
    'empty comments': fill('<!-->'),
    'open scripts': `<script>${fill('</scrip')}`,
    'open end tags': `<title>${fill('</title')}`,
    'many tags': fill('<p>'),
    'many attributes': `<a ${fill('b= ')}`,
    'many signs': `<title>${fill('&')}</title>`,
    'long references': `<title>${fill('&#1111111111111111')}</title>`,
    'many spaces': `<title>${fill(' ')}a${fill(' ')}</title>`,
    'spaces and signs': `<title>${fill(' \u0001\u202E')}</title>`,
    'long attribute names': `<${fill('a')}`,
  };

  for (const [name, page] of Object.entries(hostile)) {
    it(`takes less than 100 ms for ${name}`, () => {
      // A busy machine can stop the test for a moment. A slow scan is slow each time.
      const times = Array.from({ length: 5 }, () => {
        const before = performance.now();
        findTitle(page);
        return performance.now() - before;
      });
      expect(Math.min(...times)).toBeLessThan(100);
    });
  }
});

describe('R-051: the public addresses', () => {
  it('knows them by the edges of each range', () => {
    const open = [
      '1.1.1.1',
      '9.255.255.255',
      '11.0.0.0',
      '100.63.255.255',
      '100.128.0.0',
      '126.255.255.255',
      '128.0.0.0',
      '169.253.255.255',
      '169.255.0.0',
      '172.15.255.255',
      '172.32.0.0',
      '192.0.1.0',
      '192.0.3.0',
      '192.167.255.255',
      '192.169.0.0',
      '198.17.255.255',
      '198.20.0.0',
      '223.255.255.255',
      '2000::1',
      '2001:200::1',
      '2001:db9::1',
      '2003::1',
      '2a00:1::1',
      '3ffe::1',
      '3fff:1000::1',
    ];
    const closed = [
      '0.255.255.255',
      '10.255.255.255',
      '100.64.0.0',
      '127.0.0.1',
      '224.0.0.0',
      '255.255.255.255',
      '2001:1ff:ffff::1',
      '2001:db8:ffff::1',
      '2002::1',
      '3fff:fff::1',
      '::',
      '::1',
      '::ffff:1.1.1.1',
      '64:ff9b::101:101',
      'fe80::1%eth0',
      '2a00:1::1%eth0',
      'fec0::1',
      'example.com',
      '',
    ];
    expect(open.filter((address) => !isPublic(address))).toEqual([]);
    expect(closed.filter((address) => isPublic(address))).toEqual([]);
  });
});
