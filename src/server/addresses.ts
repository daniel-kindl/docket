// Which addresses are public, so that Docket may connect to them for a link (SPEC.md, R-051).
import { BlockList, isIP } from 'node:net';

type Range = [string, number];

/** The ranges of the IANA registry of special-purpose addresses, multicast and reserved ones. */
const IPV4_SPECIAL: Range[] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.31.196.0', 24],
  ['192.52.193.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['192.175.48.0', 24],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  // With the broadcast address.
  ['240.0.0.0', 4],
];

/** Each public IPv6 address is in this one. So no mapped, compatible or NAT64 address is. */
const IPV6_GLOBAL: Range[] = [['2000::', 3]];
const IPV6_SPECIAL: Range[] = [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['2620:4f:8000::', 48],
  ['3fff::', 20],
];

function list(ranges: Range[], family: 'ipv4' | 'ipv6'): BlockList {
  const blocks = new BlockList();
  for (const [network, prefix] of ranges) {
    blocks.addSubnet(network, prefix, family);
  }
  return blocks;
}

const ipv4Special = list(IPV4_SPECIAL, 'ipv4');
const ipv6Global = list(IPV6_GLOBAL, 'ipv6');
const ipv6Special = list(IPV6_SPECIAL, 'ipv6');

/** False for anything that is not one address, also for one with a zone. */
export function isPublic(address: string): boolean {
  switch (isIP(address)) {
    case 4:
      return !ipv4Special.check(address, 'ipv4');
    case 6:
      return (
        !address.includes('%') &&
        ipv6Global.check(address, 'ipv6') &&
        !ipv6Special.check(address, 'ipv6')
      );
    default:
      return false;
  }
}
