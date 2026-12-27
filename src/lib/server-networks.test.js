// STEPPEOPLE.1: which addresses belong to a server network that opens the
// public pages in a real browser without being a person. Every expected value
// in this file was worked out from the two sources themselves (the routing
// registries' entries for Meta's AS32934, and Amazon's ip-ranges.json), never
// with the code under test.
import { createHash } from 'node:crypto'
import { describe, it, expect } from 'vitest'
import { serverNetworkOf } from './server-networks'
import { META_BLOCKS, AMAZON_OREGON_BLOCKS } from './server-network-blocks'

// One entry per block on Meta's list. `in` is the block's first and last
// address; `out` is the address on either side (one only, where the neighbour
// is Meta's next block).
const META_EDGES = {
  '31.13.24.0/21': { in: ['31.13.24.1', '31.13.31.255'], out: ['31.13.23.255', '31.13.32.0'] },
  '31.13.64.0/18': { in: ['31.13.64.1', '31.13.127.255'], out: ['31.13.63.255', '31.13.128.0'] },
  '45.64.40.0/22': { in: ['45.64.40.1', '45.64.43.255'], out: ['45.64.39.255', '45.64.44.0'] },
  '57.141.0.0/19': { in: ['57.141.0.1', '57.141.31.255'], out: ['57.140.255.255'] },
  '57.141.32.0/22': { in: ['57.141.32.1', '57.141.35.255'], out: ['57.141.36.0'] },
  '57.144.0.0/14': { in: ['57.144.0.1', '57.147.255.255'], out: ['57.143.255.255', '57.148.0.0'] },
  '66.220.144.0/20': { in: ['66.220.144.1', '66.220.159.255'], out: ['66.220.143.255', '66.220.160.0'] },
  '69.63.176.0/20': { in: ['69.63.176.1', '69.63.191.255'], out: ['69.63.175.255', '69.63.192.0'] },
  '69.171.224.0/19': { in: ['69.171.224.1', '69.171.255.255'], out: ['69.171.223.255', '69.172.0.0'] },
  '74.119.76.0/22': { in: ['74.119.76.1', '74.119.79.255'], out: ['74.119.75.255', '74.119.80.0'] },
  '102.132.96.0/20': { in: ['102.132.96.1', '102.132.111.255'], out: ['102.132.95.255', '102.132.112.0'] },
  '103.4.96.0/22': { in: ['103.4.96.1', '103.4.99.255'], out: ['103.4.95.255', '103.4.100.0'] },
  '129.134.0.0/16': { in: ['129.134.0.1', '129.134.255.255'], out: ['129.133.255.255', '129.135.0.0'] },
  '147.75.208.0/20': { in: ['147.75.208.1', '147.75.223.255'], out: ['147.75.207.255', '147.75.224.0'] },
  '157.240.0.0/16': { in: ['157.240.0.1', '157.240.255.255'], out: ['157.239.255.255', '157.241.0.0'] },
  '163.70.128.0/17': { in: ['163.70.128.1', '163.70.255.255'], out: ['163.70.127.255', '163.71.0.0'] },
  '163.77.128.0/17': { in: ['163.77.128.1', '163.77.255.255'], out: ['163.77.127.255', '163.78.0.0'] },
  '173.252.64.0/18': { in: ['173.252.64.1', '173.252.127.255'], out: ['173.252.63.255', '173.252.128.0'] },
  '179.60.192.0/22': { in: ['179.60.192.1', '179.60.195.255'], out: ['179.60.191.255', '179.60.196.0'] },
  '185.60.216.0/22': { in: ['185.60.216.1', '185.60.219.255'], out: ['185.60.215.255', '185.60.220.0'] },
  '185.89.216.0/22': { in: ['185.89.216.1', '185.89.219.255'], out: ['185.89.215.255', '185.89.220.0'] },
  '204.15.20.0/22': { in: ['204.15.20.1', '204.15.23.255'], out: ['204.15.19.255', '204.15.24.0'] },
  '2401:db00::/32': { in: ['2401:db00::1', '2401:db00:ffff:ffff:ffff:ffff:ffff:ffff'], out: ['2401:daff:ffff:ffff:ffff:ffff:ffff:ffff', '2401:db01::'] },
  '2620:0:1c00::/40': { in: ['2620:0:1c00::1', '2620:0:1cff:ffff:ffff:ffff:ffff:ffff'], out: ['2620:0:1bff:ffff:ffff:ffff:ffff:ffff', '2620:0:1d00::'] },
  '2803:6080::/29': { in: ['2803:6080::1', '2803:6087:ffff:ffff:ffff:ffff:ffff:ffff'], out: ['2803:607f:ffff:ffff:ffff:ffff:ffff:ffff', '2803:6088::'] },
  '2a03:2880::/31': { in: ['2a03:2880::1', '2a03:2881:ffff:ffff:ffff:ffff:ffff:ffff'], out: ['2a03:287f:ffff:ffff:ffff:ffff:ffff:ffff', '2a03:2882::'] },
  '2a03:2887:ff2c::/47': { in: ['2a03:2887:ff2c::1', '2a03:2887:ff2d:ffff:ffff:ffff:ffff:ffff'], out: ['2a03:2887:ff2b:ffff:ffff:ffff:ffff:ffff', '2a03:2887:ff2e::'] },
  '2a03:83e0::/30': { in: ['2a03:83e0::1', '2a03:83e3:ffff:ffff:ffff:ffff:ffff:ffff'], out: ['2a03:83df:ffff:ffff:ffff:ffff:ffff:ffff', '2a03:83e4::'] },
}

// The seven Amazon blocks the 27 Dec 2026 loads came from, all in Oregon.
const AMAZON_SEEN_EDGES = {
  '44.224.0.0/11': { in: ['44.224.0.1', '44.255.255.255'], out: ['44.223.255.255', '45.0.0.0'] },
  '35.80.0.0/12': { in: ['35.80.0.1', '35.95.255.255'], out: ['35.79.255.255', '35.96.0.0'] },
  '18.246.0.0/16': { in: ['18.246.0.1', '18.246.255.255'], out: ['18.245.255.255', '18.247.0.0'] },
  '100.20.0.0/14': { in: ['100.20.0.1', '100.23.255.255'], out: ['100.19.255.255', '100.24.0.0'] },
  '34.208.0.0/12': { in: ['34.208.0.1', '34.223.255.255'], out: ['34.207.255.255', '34.224.0.0'] },
  '54.212.0.0/15': { in: ['54.212.0.1', '54.213.255.255'], out: ['54.211.255.255'] },
  '54.68.0.0/14': { in: ['54.68.0.1', '54.71.255.255'], out: ['54.67.255.255', '54.72.0.0'] },
}

describe("serverNetworkOf: Meta's own network", () => {
  for (const [block, edges] of Object.entries(META_EDGES)) {
    it(`${block}: its first and last address are Meta's, and the addresses beside it are not`, () => {
      for (const address of edges.in) expect(serverNetworkOf(address), address).toBe('meta')
      for (const address of edges.out) expect(serverNetworkOf(address), address).toBeNull()
    })
  }

  it('every block on the list is one of the 28 checked above, and no other: a block added by mistake would leave real people out', () => {
    expect([...META_BLOCKS].sort()).toEqual(Object.keys(META_EDGES).sort())
  })

  // The registries hold one entry under Meta's number that is not Meta's: a
  // small block inside another operator's own addresses, registered by that
  // operator. An entry is made by whoever holds the addresses, so a block is
  // listed only when its own registration names a Meta company.
  it("a block that another operator registered under Meta's number is not on the list", () => {
    expect(serverNetworkOf('2a10:f781:10:cee0::1')).toBeNull()
    expect(serverNetworkOf('2a10:f781:10:cee0:ffff:ffff:ffff:ffff')).toBeNull()
  })

  // Meta's offices are on a network of their own (AS54115), and the people in
  // them are people: Meta has offices in Dublin, where both studios are.
  it.each(['163.114.128.1', '199.201.64.1', '2620:10d:c090::1'])("%s, on Meta's office network, is not on the list", (address) => {
    expect(serverNetworkOf(address)).toBeNull()
  })
})

describe("serverNetworkOf: Amazon's servers in Oregon", () => {
  for (const [block, edges] of Object.entries(AMAZON_SEEN_EDGES)) {
    it(`${block}: its first and last address are Amazon's Oregon servers, and the addresses beside it are not`, () => {
      expect(AMAZON_OREGON_BLOCKS).toContain(block)
      for (const address of edges.in) expect(serverNetworkOf(address), address).toBe('amazon-oregon')
      for (const address of edges.out) expect(serverNetworkOf(address), address).toBeNull()
    })
  }

  // A person whose work connection leaves from Amazon's Dublin servers is a
  // person. Only the region the loads came from is left out.
  it.each([
    ['52.16.0.1', 'Dublin'],
    ['3.250.0.1', 'Dublin'],
    ['54.72.0.1', 'Dublin'],
    ['3.80.0.1', 'North Virginia'],
    ['34.224.0.1', 'North Virginia'],
  ])("%s, one of Amazon's servers in %s, is not on the list", (address) => {
    expect(serverNetworkOf(address)).toBeNull()
  })

  it('the list is the whole published one: 135 blocks holding 10,761,840 addresses, each starting on its own boundary', () => {
    expect(AMAZON_OREGON_BLOCKS).toHaveLength(135)
    let addresses = 0
    for (const block of AMAZON_OREGON_BLOCKS) {
      const [base, bits] = block.split('/')
      const size = 2 ** (32 - Number(bits))
      const start = base.split('.').reduce((sum, octet) => sum * 256 + Number(octet), 0)
      expect(start % size, block).toBe(0)
      addresses += size
    }
    expect(addresses).toBe(10_761_840)
  })

  // A block swapped for another of the same size keeps the count and the total
  // above. The fingerprint is of the published list itself (sorted, one block
  // a line), worked out from Amazon's file and not from this list.
  it('the list is the published one block for block, so it is never widened or changed by hand', () => {
    const fingerprint = createHash('sha256').update([...AMAZON_OREGON_BLOCKS].sort().join('\n')).digest('hex')
    expect(fingerprint).toBe('b38c60d0ea765116ef52101456b81d02c17b70d0373afc7cfdae8f6ded9132c9')
  })
})

describe('serverNetworkOf: everyone else', () => {
  it.each(['198.51.100.7', '203.0.113.9', '127.0.0.1', '10.0.0.1', '::1', '2001:db8::1'])("%s is nobody's server network", (address) => {
    expect(serverNetworkOf(address)).toBeNull()
  })

  it('reads an IPv4 address written the IPv6 way', () => {
    expect(serverNetworkOf('::ffff:173.252.64.1')).toBe('meta')
    expect(serverNetworkOf('::ffff:44.244.0.1')).toBe('amazon-oregon')
    expect(serverNetworkOf('::ffff:198.51.100.7')).toBeNull()
  })

  // getClientIp() answers "unknown" when no header names an address. Whatever
  // arrives, the answer is null and never a throw: a screen that cannot judge
  // leaves the step in.
  it.each([['unknown'], [''], [null], [undefined], ['173.252.64'], ['173.252.64.1.9'], ['999.252.64.1'], ['173.252.64.1:443'], ['[2a03:2880::1]'], [12345], [{}]])('%j is not an address: null, never a throw', (value) => {
    expect(serverNetworkOf(value)).toBeNull()
  })

  // An address is plain text. A value that only reads as an address once it is
  // printed (a list holding one, a String object) is not judged: Node's own
  // check throws on those, and a throw here would lose a person's step.
  it.each([[['173.252.64.1']], [new String('173.252.64.1')], [{ toString: () => '173.252.64.1' }]])('%j is not plain text: null, never a throw', (value) => {
    expect(serverNetworkOf(value)).toBeNull()
  })
})
