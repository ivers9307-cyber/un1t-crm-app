// NOTIFCENTRE.1 — what a person's list keeps for a push. A push can name a
// customer or carry a stranger's words; the kept copy never does.
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { stripComments } from './helpers/js-code.js'
import { AS_SENT, FIXED, UNLISTED, safeData, wordsFor } from '@/lib/staff-notifications/words'
import { webRouteForNotification } from '@/lib/notification-web-nav'

const SRC = path.resolve(import.meta.dirname, '../src')
const ID = '00000000-0000-4000-8000-000000000301'
const PRIVATE = /Casey|Fictional|example\.test|0871234567|knee/i

// Types handed over by a constant or a parameter, where the scan sees a name.
const BY_NAME = ['brief_ready', 'availability_moved', 'qualification_digest', 'whatsapp_agent_handoff', 'instagram_agent_handoff', 'stripe_dispute', 'revolut_dispute']

function pushTypes() {
  const found = new Map()
  for (const file of readdirSync(SRC, { recursive: true })) {
    if (!/\.js$/.test(file) || /\.test\./.test(file) || file.startsWith('lib/staff-notifications')) continue
    const code = stripComments(readFileSync(path.join(SRC, file), 'utf8'), file)
    if (!/sendPush|notifyUsers|deps\.push|PushPayload/.test(code)) continue
    for (const m of code.matchAll(/\bdata\s*(?::|=)\s*\{[^}]*?\btype:\s*'([a-z_]+)'/g)) found.set(m[1], file)
  }
  return found
}

describe('every push type is on a list', () => {
  const types = pushTypes()
  it('the scan finds the types', () => expect(types.size).toBeGreaterThan(40))
  it('each is kept as sent or in fixed words, never by accident', () => {
    const missing = [...types].filter(([t]) => !AS_SENT.has(t) && !Object.hasOwn(FIXED, t) && t !== 'team_message')
    expect(missing, 'add the type to AS_SENT (staff matters only) or FIXED in src/lib/staff-notifications/words.js').toEqual([])
    expect(BY_NAME.filter((t) => !AS_SENT.has(t) && !Object.hasOwn(FIXED, t))).toEqual([])
  })
  it('no type is on both lists', () => expect(Object.keys(FIXED).filter((t) => AS_SENT.has(t))).toEqual([]))
})

describe('wordsFor', () => {
  it('keeps no customer words for any type that can carry them', () => {
    for (const type of Object.keys(FIXED)) {
      const kept = wordsFor({
        title: 'Casey Fictional', body: 'My knee hurts, call 0871234567',
        data: { type, conversation_id: ID, name: 'Casey Fictional', email: 'casey@example.test', phone: '0871234567', message: 'My knee hurts' },
      })
      expect(JSON.stringify(kept), type).not.toMatch(PRIVATE)
      expect(kept.data.conversation_id).toBe(ID)
    }
  })
  it('a staff matter is kept as it was pushed', () => {
    expect(wordsFor({ title: 'Swap request', body: 'Priya wants to swap', data: { type: 'swap_inbound', swap_id: ID } }))
      .toEqual({ type: 'swap_inbound', title: 'Swap request', body: 'Priya wants to swap', data: { type: 'swap_inbound', swap_id: ID } })
  })
  it('a type nobody listed, and a push with none, keep a plain line and no link', () => {
    for (const data of [{ type: 'brand_new', contact_id: ID }, { type: 'constructor' }, undefined]) {
      const kept = wordsFor({ title: 'Casey Fictional', body: 'My knee hurts', data })
      expect(kept).toMatchObject({ ...UNLISTED, data: {} })
    }
  })
  it('words the caller vouches for win: a sale keeps the product, not the buyer', () => {
    const kept = wordsFor({ title: 'Casey bought', body: 'Casey, €39', data: { type: 'sale_new', contact_id: ID }, list: { title: 'New sale', body: 'Trial at Northside' } })
    expect(kept).toMatchObject({ title: 'New sale', body: 'Trial at Northside', data: { contact_id: ID } })
  })
})

it('safeData drops anything that is not an id, a day or a short code', () => {
  expect(safeData({ a: ID, block_date: '2026-12-30', lead_minutes: 60, n: 5, phone: '353871234567', email: 'a@example.test', words: 'two words', nested: {}, sessionId: ID }))
    .toEqual({ a: ID, block_date: '2026-12-30', lead_minutes: 60 })
})

describe('the website link', () => {
  it('opens the thing, and never leaves the site whatever the data holds', () => {
    expect(webRouteForNotification({ type: 'whatsapp_inbound', conversation_id: ID })).toBe(`/communications/inbox?c=${ID}`)
    expect(webRouteForNotification({ type: 'instagram_inbound', conversation_id: ID })).toBe(`/communications/inbox?c=${ID}&ch=ig`)
    expect(webRouteForNotification({ type: 'shift_adjusted', block_date: '2026-12-31' })).toBe('/schedule?view=week&week=2026-12-31')
    expect(webRouteForNotification({ type: 'lead_new', contact_id: '../../evil' })).toBe('/contacts')
    expect(webRouteForNotification({ type: 'team_message' })).toBeNull()
  })
  it('each page it names exists', () => {
    const dirs = readdirSync(path.join(SRC, 'app'), { recursive: true }).filter((f) => /(^|\/)page\.jsx?$/.test(f))
      .map((f) => `/${path.dirname(f).split('/').filter((p) => !/^\(.*\)$/.test(p)).join('/')}`)
    const matches = (route) => dirs.some((d) => new RegExp(`^${d.replace(/\[[^\]]+\]/g, '[^/]+')}$`).test(route))
    const missing = [...AS_SENT, ...Object.keys(FIXED)].map((type) => webRouteForNotification({ type, contact_id: ID, run_id: ID, contract_id: ID }))
      .filter(Boolean).map((r) => r.split('?')[0]).filter((r) => !matches(r))
    expect([...new Set(missing)]).toEqual([])
  })
})
