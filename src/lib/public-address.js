// Which addresses the server may dial on behalf of a tenant.
//
// A host a tenant types (a mail server, a webhook endpoint) is dialled from
// inside the function, so it must be ordinary public unicast: never loopback,
// a private or link-local range, the cloud metadata endpoint, or an IPv6 form
// that carries one of those. One classifier, shared by every such dial; it
// began in the mailbox connector (MAILBOX-CONNECT.8), whose route still owns
// its own host shape, port and wording rules.

import { lookup as dnsLookup } from 'node:dns/promises'
import { isIP } from 'node:net'

/**
 * Is this IPv4 address off-limits?
 *
 * Everything that is not ordinary public unicast, because the interesting
 * targets are all reserved ranges: 169.254.169.254 is the metadata endpoint on
 * every major cloud, 100.64/10 is where Tailscale lives, and 0.0.0.0/8 and
 * 127/8 both reach the function's own host. Unparseable is treated as blocked —
 * the cost of refusing an address we cannot classify is a saved form, and the
 * cost of allowing one is the whole point of this file.
 */
function ipv4Blocked(addr) {
  const parts = String(addr).split('.').map(Number)
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return true
  const [a, b, c] = parts
  if (a === 0) return true                                 // 0.0.0.0/8 "this network"
  if (a === 10) return true                                // RFC 1918
  if (a === 127) return true                               // loopback
  if (a === 169 && b === 254) return true                  // link-local — cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true         // RFC 1918
  if (a === 192 && b === 168) return true                  // RFC 1918
  if (a === 100 && b >= 64 && b <= 127) return true        // CGNAT / Tailscale
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true   // IETF protocol + TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return true        // 6to4 relay anycast
  if (a === 198 && (b === 18 || b === 19)) return true      // benchmarking
  if (a === 198 && b === 51 && c === 100) return true       // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true        // TEST-NET-3
  if (a >= 224) return true                                 // multicast, reserved, broadcast
  return false
}

/**
 * An IPv6 literal as eight 16-bit words, or null if it will not parse.
 * `::` expansion and a trailing dotted-quad (`::ffff:127.0.0.1`) both have to
 * be handled here — the dotted form is how a loopback address gets past a
 * check that only compares prefixes.
 */
function ipv6Words(addr) {
  const text = String(addr).split('%')[0].toLowerCase()
  const dbl = text.indexOf('::')
  const toWords = (part) => {
    if (part === '') return []
    const out = []
    for (const piece of part.split(':')) {
      if (piece.includes('.')) {
        const octets = piece.split('.').map(Number)
        if (octets.length !== 4 || octets.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return null
        out.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3])
        continue
      }
      if (!/^[0-9a-f]{1,4}$/.test(piece)) return null
      out.push(parseInt(piece, 16))
    }
    return out
  }
  const head = toWords(dbl === -1 ? text : text.slice(0, dbl))
  const tail = toWords(dbl === -1 ? '' : text.slice(dbl + 2))
  if (!head || !tail) return null
  if (dbl === -1) return head.length === 8 ? head : null
  const gap = 8 - head.length - tail.length
  if (gap < 0) return null
  return [...head, ...new Array(gap).fill(0), ...tail]
}

/**
 * Is this IPv6 address off-limits?
 *
 * The three embedding forms are judged as the IPv4 address they carry rather
 * than by prefix: `::ffff:169.254.169.254`, `64:ff9b::169.254.169.254` and
 * `2002:a9fe:a9fe::` are all the metadata endpoint, and a prefix-only check
 * misses every one of them.
 */
function ipv6Blocked(addr) {
  const w = ipv6Words(addr)
  if (!w) return true
  const asV4 = (hi, lo) => `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`
  if (w.every(x => x === 0)) return true                       // ::
  if (w.slice(0, 7).every(x => x === 0) && w[7] === 1) return true  // ::1 loopback
  if (w.slice(0, 5).every(x => x === 0) && w[5] === 0xffff) return ipv4Blocked(asV4(w[6], w[7]))
  if (w.slice(0, 6).every(x => x === 0)) return ipv4Blocked(asV4(w[6], w[7]))  // ::a.b.c.d
  if (w[0] === 0x64 && w[1] === 0xff9b) return ipv4Blocked(asV4(w[6], w[7]))   // NAT64
  if (w[0] === 0x2002) return ipv4Blocked(asV4(w[1], w[2]))                    // 6to4
  if ((w[0] & 0xfe00) === 0xfc00) return true                  // fc00::/7 unique-local
  if ((w[0] & 0xffc0) === 0xfe80) return true                  // fe80::/10 link-local
  if ((w[0] & 0xffc0) === 0xfec0) return true                  // fec0::/10 site-local
  if ((w[0] & 0xff00) === 0xff00) return true                  // ff00::/8 multicast
  if (w[0] === 0x100 && w[1] === 0 && w[2] === 0 && w[3] === 0) return true    // 100::/64 discard
  return false
}

/** Is this address literal (IPv4 or IPv6) off-limits? */
export const addressBlocked = (addr) => (isIP(addr) === 6 ? ipv6Blocked(addr) : ipv4Blocked(addr))

/**
 * Resolve `host` once and judge every answer. A literal address is judged
 * directly. A name is resolved with getaddrinfo (`dns.lookup`, the path the
 * socket itself takes) and EVERY answer has to be public: a name with one
 * public record and one private one is refused rather than hoping the socket
 * picks the public one.
 *
 * `addresses` are the answers that were judged, for a caller that then dials:
 * hand them to pinnedLookup so the socket connects to one of them and nowhere
 * else. A name is otherwise resolved again when it is dialled, and may answer
 * differently the second time.
 *
 * @param {string} host  a hostname or address literal (IPv6 may be bracketed)
 * @returns {Promise<{ state: 'public' | 'blocked' | 'unresolved', addresses: Array<{ address: string, family: number }> }>}
 */
export async function resolvePublicHost(host) {
  const name = String(host || '').trim().replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
  if (!name) return { state: 'blocked', addresses: [] }
  const literal = isIP(name)
  if (literal) {
    return addressBlocked(name)
      ? { state: 'blocked', addresses: [] }
      : { state: 'public', addresses: [{ address: name, family: literal }] }
  }

  let answers
  try {
    answers = await dnsLookup(name, { all: true })
  } catch {
    return { state: 'unresolved', addresses: [] }
  }
  if (!answers?.length || answers.some((entry) => addressBlocked(entry.address))) {
    return { state: 'blocked', addresses: [] }
  }
  return {
    state: 'public',
    addresses: answers.map((entry) => ({ address: entry.address, family: entry.family || isIP(entry.address) })),
  }
}

/**
 * Is `host` public? The judgement of resolvePublicHost as one word, for a
 * caller that only saves or refuses the host and dials it by other means.
 *
 * @param {string} host  a hostname or address literal (IPv6 may be bracketed)
 * @returns {Promise<'public' | 'blocked' | 'unresolved'>}
 */
export async function classifyHost(host) {
  return (await resolvePublicHost(host)).state
}

/**
 * A `lookup` for a socket (the option net.connect and an undici Agent's
 * `connect` take) that answers ONLY the addresses already judged, in either
 * shape a socket asks in, and never asks DNS. With it a connection can land
 * only where resolvePublicHost looked: a name that changes its answer between
 * the check and the dial changes nothing. The TLS name and the Host header
 * stay the hostname, so the certificate is still checked against it.
 *
 * @param {Array<{ address: string, family: number }>} addresses  from resolvePublicHost
 * @returns {(hostname: string, options: object|Function, callback?: Function) => void}
 */
export function pinnedLookup(addresses) {
  const judged = (addresses || []).map(({ address, family }) => ({ address, family }))
  return function lookup(_hostname, options, callback) {
    const done = typeof options === 'function' ? options : callback
    const opts = options && typeof options === 'object' ? options : {}
    const fits = opts.family === 4 || opts.family === 6 ? judged.filter((a) => a.family === opts.family) : judged
    if (fits.length === 0) {
      done(Object.assign(new Error('no judged address for this host'), { code: 'ENOTFOUND' }))
      return
    }
    if (opts.all) done(null, fits.map((a) => ({ ...a })))
    else done(null, fits[0].address, fits[0].family)
  }
}
