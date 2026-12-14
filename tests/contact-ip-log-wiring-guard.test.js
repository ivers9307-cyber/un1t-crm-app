// IPLOG.1 guard — which public surfaces record the address a person used, and
// who may touch the table that holds it.
//
// The contact IP log (public.contact_ip_log, mig 915) is written by one
// function, recordContactIp (src/lib/contact-ip-log.js), called once from each
// public form and payment where the site knows who the person is. Nothing
// fails when a call is missing: the form still works and the contact page
// simply has no row, which nobody notices. So the list lives here.
//
// THE RULES
//   1. Every surface in WIRED calls recordContactIp with its own action.
//   2. Every action in IP_LOG_ACTIONS is used by a surface, and every action a
//      surface uses is in IP_LOG_ACTIONS (an unlisted action is silently
//      dropped by ipLogRow).
//   3. The table is named in src/ only by its module and its purge cron: one
//      writer, one reader, one deleter.
//   4. The module's rows leave it through two doors only: the contact page's
//      card (loadContactIpLogFor) and the subject-access export's section
//      (ipLogExportSection, called by src/lib/contact-export.js). Both sit
//      behind the same gate: a master, or an owner or manager at the row's
//      studio. A third caller is a new place an IP address is shown.
//   5. No agent tool or studio agent, and nothing in mobile/ or shared/, names
//      the table or the module.
//
// A new public form or payment: add its call, then its line in WIRED.
//
// A call names its action as the word itself (action: 'lead_form') or through
// the module's constant (action: IP_LOG_ACTION.LEAD_FORM). The constant is for
// a file that also writes consent_log: src/lib/consent-actions.test.js allows
// no bare `action:` word there, and that guard is not relaxed for this one.

import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { IP_LOG_ACTIONS } from '../src/lib/contact-ip-log.js'

const ROOT = path.resolve(import.meta.dirname, '..')
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8')

/** [file, action] — each public surface that records an address. */
const WIRED = [
  ['src/app/api/public/leads/route.js', 'lead_form'],
  ['src/app/api/public/book/route.js', 'booking'],
  ['src/app/api/public/class-booking/route.js', 'class_booking'],
  ['src/app/api/public/events/[slug]/register/route.js', 'event_entry'],
  ['src/app/api/public/host-list/[slug]/subscribe/route.js', 'host_list_signup'],
  ['src/app/api/public/corp-claims/route.js', 'promo_claim'],
  ['src/app/api/public/trial-purchases/help/route.js', 'trial_help'],
  ['src/app/api/preferences/[token]/route.js', 'preferences'],
  ['src/app/api/unsubscribe/[token]/route.js', 'unsubscribe'],
  ['src/app/api/unsubscribe/host/[token]/route.js', 'host_list_unsubscribe'],
  ['src/app/api/preferences/hr-emails/route.js', 'preferences'],
  ['src/app/api/public/cancellation-form/[token]/route.js', 'membership_form'],
  ['src/app/api/public/fee-appeal/route.js', 'fee_appeal'],
  ['src/app/api/public/events/[slug]/waitlist/route.js', 'event_waitlist'],
  ['src/app/api/public/booking-manage/[token]/cancel/route.js', 'booking_cancel'],
  ['src/app/api/public/booking-manage/[token]/reschedule/route.js', 'booking_move'],
  ['src/app/api/public/entry/[token]/move/route.js', 'entry_move'],
  ['src/app/api/public/trial-purchases/route.js', 'purchase'],
  ['src/lib/offer-checkout.js', 'purchase'],
  ['src/lib/offer-purchase-paid.js', 'purchase'],
  ['src/lib/donation-payments.js', 'donation'],
]

/** The files in src/ that may name the table. */
const TABLE_OWNERS = new Set([
  'src/lib/contact-ip-log.js',
  'src/app/api/cron/purge-contact-ip-log/route.js',
])

function walk(dir, out = []) {
  let entries
  try { entries = readdirSync(path.join(ROOT, dir)) } catch { return out }
  for (const name of entries) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const rel = `${dir}/${name}`
    if (statSync(path.join(ROOT, rel)).isDirectory()) walk(rel, out)
    else if (/\.(js|jsx|mjs|ts|tsx)$/.test(name)) out.push(rel)
  }
  return out
}

const isTest = (rel) => /\.test\.(js|jsx)$/.test(rel)

describe('IPLOG.1 — every public surface records the address', () => {
  it.each(WIRED)('%s records "%s"', (file, action) => {
    const src = read(file)
    expect(src, `${file} must import recordContactIp`).toMatch(/import\s*\{[^}]*\brecordContactIp\b[^}]*\}\s*from\s*'(@\/lib|\.)\/contact-ip-log'/)
    const call = new RegExp(`recordContactIp\\(\\s*db\\s*,\\s*\\{[^}]*\\baction:\\s*(?:'${action}'|IP_LOG_ACTION\\.${action.toUpperCase()}\\b)`)
    expect(src, `${file} must call recordContactIp(db, { …, action: '${action}' })`).toMatch(call)
  })

  it('uses only listed actions, and leaves no listed action unused', () => {
    const used = new Set(WIRED.map(([, action]) => action))
    expect([...used].filter((a) => !Object.hasOwn(IP_LOG_ACTIONS, a))).toEqual([])
    expect(Object.keys(IP_LOG_ACTIONS).filter((a) => !used.has(a))).toEqual([])
  })

  it('no other file in src/ calls recordContactIp without a line here', () => {
    const listed = new Set(WIRED.map(([file]) => file))
    const callers = walk('src').filter((rel) => !isTest(rel) && rel !== 'src/lib/contact-ip-log.js' && /\brecordContactIp\(/.test(read(rel)))
    expect(callers.filter((rel) => !listed.has(rel))).toEqual([])
  })
})

describe('IPLOG.1 — who may touch the table', () => {
  it('only the module and its purge cron name contact_ip_log in src/', () => {
    const named = walk('src').filter((rel) => !isTest(rel) && /contact_ip_log/.test(read(rel)))
    expect(named.filter((rel) => !TABLE_OWNERS.has(rel))).toEqual([])
  })

  it('its rows leave the module only for the contact page and the subject-access export', () => {
    // A caller is a file that imports the name from the module.
    const callers = (name) => walk('src').filter((rel) => !isTest(rel)
      && new RegExp(`import\\s*\\{[^}]*\\b${name}\\b[^}]*\\}\\s*from\\s*'[^']*contact-ip-log(?:\\.js)?'`).test(read(rel)))
    expect(callers('loadContactIpLogFor')).toEqual(['src/app/(sales)/contacts/[id]/page.js'])
    expect(callers('ipLogExportSection')).toEqual(['src/lib/contact-export.js'])
    // The ungated read is the module's own business.
    expect(callers('loadContactIpLog')).toEqual([])
  })

  it('no agent tool, studio agent, phone screen or shared module reads it', () => {
    const outside = [
      ...walk('src/lib/agent-tools'), ...walk('src/lib/mcp'), ...walk('src/lib/agent'), ...walk('src/lib/studio-agents'),
      ...walk('mobile'), ...walk('shared'),
    ].filter((rel) => /contact_ip_log|contact-ip-log/.test(read(rel)))
    expect(outside).toEqual([])
  })
})
