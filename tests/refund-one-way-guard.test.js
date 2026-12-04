// REFUNDCANCEL.1 — the link between a refund and a booking runs ONE way.
//
// A refund issued by a person (staff on the Orders page, a host in the host
// portal) cancels the booking it paid for. The reverse must never happen:
// a customer who cancels or moves their own booking (the public entry page,
// Mia), a host or staff member who cancels or moves an entry, and the cancel
// primitive itself, never refund anything. A refund is always a person's
// decision (Richard, 1 Dec 2026).
//
// So none of the cancel and move code may name the refund core, the refund
// claim, or a provider's refund call. The only callers of the core are the
// two refund routes.
//
// A FLOOR, NOT A PROOF: it reads the named files' text and every module
// under src/lib/agent/, not what they import in turn. A new cancel or move
// path belongs in CANCEL_AND_MOVE.
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8')

const CANCEL_AND_MOVE = [
  'src/lib/race-cancel.js',
  'src/lib/registration-move.js',
  'src/lib/registration-move-public.js',
  'src/lib/host-move-session.js',
  'src/app/api/public/entry/[token]/route.js',
  'src/app/api/public/entry/[token]/move/route.js',
  'src/app/api/public/entry/[token]/move-options/route.js',
  'src/app/api/registrations/[id]/cancel/route.js',
  'src/app/api/host/registrations/[id]/move/route.js',
]
// A provider's refund is matched as a CALL: Mia's prompt has a copy key named
// refundPaymentLine, which is wording, not a refund.
const FORBIDDEN = [/order-refund/, /runOrderRefund/, /claim_order_refund/, /finish_order_refund/, /\brefundPayment\s*\(/, /\brefundOrder\s*\(/]

function walk(dir) {
  return readdirSync(path.join(ROOT, dir)).flatMap((name) => {
    const rel = `${dir}/${name}`
    if (statSync(path.join(ROOT, rel)).isDirectory()) return name.startsWith('__') ? [] : walk(rel)
    return /\.(js|jsx|mjs)$/.test(name) && !/\.test\./.test(name) ? [rel] : []
  })
}
const AGENT = walk('src/lib/agent')
// Every server-side source file, read ONCE (the two whole-tree tests below
// share it): reading the tree per test ran past the 5 s test timeout on a
// loaded machine. Client components cannot reach the service-role client, so
// src/components is not scanned.
let SOURCES = null
function sources() {
  if (!SOURCES) SOURCES = new Map([...walk('src/app'), ...walk('src/lib')].map((rel) => [rel, read(rel)]))
  return SOURCES
}

describe('a cancel or a move never refunds (REFUNDCANCEL.1)', () => {
  it.each([...CANCEL_AND_MOVE, ...AGENT])('%s names no refund code', (rel) => {
    const src = read(rel)
    for (const word of FORBIDDEN) expect(word.test(src), `${rel} names ${word}`).toBe(false)
  })

  it('scans Mia (a renamed folder must not empty the guard)', () => {
    expect(AGENT.length).toBeGreaterThan(20)
    expect(AGENT).toContain('src/lib/agent/event-tools.js')
  })

  it('only the two refund routes run the refund core', () => {
    const callers = [...sources()].filter(([rel, src]) => rel !== 'src/lib/order-refund.js' && /\brunOrderRefund\s*\(/.test(src)).map(([rel]) => rel)
    const allowed = ['src/app/api/orders/[id]/refund/route.js', 'src/app/api/host/orders/[id]/refund/route.js']
    expect(callers.filter((c) => !allowed.includes(c))).toEqual([])
    expect(callers).toContain('src/app/api/orders/[id]/refund/route.js')
  }, 60_000)

  it('the refund claim is made in one place', () => {
    const claimers = [...sources()].filter(([, src]) => /rpc\(\s*['"]claim_order_refund['"]/.test(src)).map(([rel]) => rel)
    expect(claimers).toEqual(['src/lib/order-refund.js'])
  }, 60_000)
})
