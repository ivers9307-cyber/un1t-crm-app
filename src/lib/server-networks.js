// STEPPEOPLE.1: is this address a server network's, and so not a person's?
//
// Meta checks an ad's page by opening it in a real browser. On 27 Dec 2026
// those loads came from Meta's own network and from servers at Amazon in
// Oregon (who runs the Amazon ones is not known). The browsers run the page's
// script like anyone's, so each load posted its steps and was counted as a
// visit: in the twenty minutes after three new ads were made, 55 step rows
// were stored this way (47 of them views of the trial page under the ads' own
// tags), most of them before Meta had begun to show the ads.
//
// Nothing a row or the page can see told those loads from people. Where they
// came from did: a phone, a home line and an office line are not on either
// network. (Someone browsing through a remote desktop or a VPN that leaves
// from Amazon's Oregon servers would be left out with them. None was seen.)
// The public step route (/api/public/funnel-event) is the only caller.
//
// The lists are in server-network-blocks.js, with where each came from.
import { BlockList, isIP } from 'node:net'
import { META_BLOCKS, AMAZON_OREGON_BLOCKS } from './server-network-blocks'

const listOf = (blocks) => {
  const list = new BlockList()
  for (const block of blocks) {
    const [base, bits] = block.split('/')
    list.addSubnet(base, Number(bits), isIP(base) === 6 ? 'ipv6' : 'ipv4')
  }
  return list
}

const NETWORKS = [
  ['meta', listOf(META_BLOCKS)],
  ['amazon-oregon', listOf(AMAZON_OREGON_BLOCKS)],
]

/**
 * The server network an address belongs to, or null for anywhere else.
 *
 * Null too for anything that is not an address in plain text ("unknown",
 * which getClientIp() answers when no header names one; a list or an object
 * that only prints as an address): a screen that cannot judge leaves the step
 * in, and this never throws. An IPv4 address written the IPv6 way
 * (`::ffff:173.252.64.1`) is read as the IPv4 address it carries.
 *
 * @param {string} address  what getClientIp() answered
 * @returns {'meta' | 'amazon-oregon' | null}
 */
export function serverNetworkOf(address) {
  if (typeof address !== 'string') return null
  const family = isIP(address)
  if (!family) return null
  for (const [name, list] of NETWORKS) {
    if (list.check(address, family === 6 ? 'ipv6' : 'ipv4')) return name
  }
  return null
}
