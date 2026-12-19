// MOBILE-RADAR.2 — the phone's radar mirrors the web radar; it decides nothing
// of its own. The phone cannot import src/, so its rules (mobile/lib/
// radar-view.js) are a copy. This holds the copy to the original: when the web
// radar changes which row gets which action, what "last contacted" shows, or
// how an amount owed is worded, this fails until the phone is changed with it.
//
// The web side is read as source (ChurnRadar.jsx is a client component with no
// exported rules); the words that can be imported are imported.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, it, expect } from 'vitest'
import { stripComments } from './helpers/js-code.js'
import { rowAmountLabel } from '../src/lib/radar-copy'
import {
  PHONE_RADAR_ACTIONS, SNOOZE_DAYS, NO_NUMBER_NOTE,
  owedLabel, radarRowActions, canRemindAt, daysAgoText, radarTier, sendableTemplates,
} from '../mobile/lib/radar-view'

const ROOT = path.resolve(import.meta.dirname, '..')
const read = (rel) => stripComments(readFileSync(path.join(ROOT, rel), 'utf8'), rel)

const WEB = read('src/components/ChurnRadar.jsx')
const PICKER = read('src/components/RadarOutreachButton.jsx')
const ACTION_ROUTE = read('src/app/api/churn-radar/action/route.js')

/** The source of one top-level `function Name(` in the web radar, up to the next one. */
function webFunction(name) {
  const start = WEB.indexOf(`\nfunction ${name}(`)
  expect(start, `function ${name} in ChurnRadar.jsx`).toBeGreaterThan(-1)
  const next = WEB.indexOf('\nfunction ', start + 1)
  return WEB.slice(start, next === -1 ? WEB.length : next)
}

/** Every action a web row posts: onAction(m.contactId, '<action>'…). */
const postedBy = (src) => [...src.matchAll(/onAction\(m\.contactId, '([a-z_]+)'/g)].map((m) => m[1])

const slipping = { key: 'payment_slipping', label: 'Payment slipping', weight: 3 }
const phoneRow = (kind, over = {}) =>
  radarRowActions({ kind, row: { contactId: 'c1', signals: [slipping] }, source: 'glofox', outreachAvailable: true, canOpenContact: false, ...over })

describe('MOBILE-RADAR.2 — phone and web radar offer the same actions', () => {
  it('an at-risk row: what the web RadarRow posts (its dismissal is left on web)', () => {
    const row = webFunction('RadarRow')
    expect(postedBy(row).sort()).toEqual(['contacted', 'outreach_sent', 'payment_reminder', 'snoozed', 'task_assigned'])
    // the only other things the web row does are the two the phone leaves out
    expect(row).toMatch(/confirmDismiss\(m\.name, onAction, m\.contactId\)/)
    expect(row).toMatch(/onRefresh\(m\.contactId\)/)
    expect(phoneRow('at_risk').sort()).toEqual(postedBy(row).sort())
  })

  it('an at-risk row gets the payment reminder on the web only with the payment_slipping signal', () => {
    expect(webFunction('RadarRow')).toMatch(/\{canRemind && m\.signals\.some\(\(s\) => s\.key === 'payment_slipping'\) && \(/)
    expect(phoneRow('at_risk')).toContain('payment_reminder')
    expect(phoneRow('at_risk', { row: { contactId: 'c1', signals: [{ key: 'gone_quiet' }] } })).not.toContain('payment_reminder')
  })

  it('a payment-failed row: what the web OverdueRow posts for the same person (no snooze)', () => {
    const row = webFunction('OverdueRow')
    expect(postedBy(row).sort()).toEqual(['contacted', 'outreach_sent', 'payment_reminder', 'task_assigned'])
    expect(row).toMatch(/\{canRemind && \(\s*<ActionBtn icon=\{CreditCard\} label="Send payment reminder"/)
    expect(phoneRow('payment_failed', { source: 'un1t_online' }).sort()).toEqual(postedBy(row).sort())
    // the pinned block is the Overdue rows of a studio that pins arrears
    expect(webFunction('PaymentFailedBlock')).toMatch(/rows\.map\(\(m\) => \(/)
    expect(WEB).toMatch(/radar\?\.pinned\?\.length > 0 && \(\s*<PaymentFailedBlock rows=\{radar\.pinned\}/)
  })

  it('a reminder is offered only at a Glofox or un1t.online studio, on both', () => {
    expect(WEB).toMatch(/const glofoxOnly = radarMeta\.source === 'glofox'/)
    expect(WEB).toMatch(/const canRemind = glofoxOnly \|\| radarMeta\.source === 'un1t_online'/)
    expect(['glofox', 'un1t_online', 'manual', null].map(canRemindAt)).toEqual([true, true, false, false])
  })

  it('WhatsApp outreach is withheld only when the answer says false, on both', () => {
    expect(WEB).toMatch(/outreachAvailable: j\.outreachAvailable !== false/)
    expect(phoneRow('at_risk', { outreachAvailable: null })).toContain('outreach_sent')
    expect(phoneRow('at_risk', { outreachAvailable: false })).not.toContain('outreach_sent')
    const note = PICKER.match(/export const NO_NUMBER_NOTE = '([^']+)'/)
    expect(note?.[1]).toBe(NO_NUMBER_NOTE)
  })

  it('the picker lists only the templates the route marks sendable, on both', () => {
    expect(PICKER).toMatch(/const sendable = \(templates \|\| \[\]\)\.filter\(\(t\) => t\.sendable\)/)
    expect(sendableTemplates([{ name: 'a', sendable: true }, { name: 'b', sendable: false }]).map((t) => t.name)).toEqual(['a'])
  })
})

describe('MOBILE-RADAR.2 — phone and web radar say the same things', () => {
  it('"last contacted" is the same relative time', () => {
    const timeAgo = webFunction('timeAgo')
    expect(timeAgo).toMatch(/if \(ms < 86_400_000\) return 'today'/)
    expect(timeAgo).toMatch(/const d = Math\.floor\(ms \/ 86_400_000\)/)
    expect(timeAgo).toMatch(/return d === 1 \? '1 day ago' : `\$\{d\} days ago`/)
    expect(webFunction('RadarRow')).toMatch(/m\.lastContacted && ` · contacted \$\{timeAgo\(m\.lastContacted\.at\)\}`/)
    const now = Date.parse('2026-12-13T12:00:00Z')
    const at = (ms) => new Date(now - ms).toISOString()
    expect([0, 86_399_999, 86_400_000, 172_800_000].map((ms) => daysAgoText(at(ms), now))).toEqual(['today', 'today', '1 day ago', '2 days ago'])
  })

  it('the tiers carry the web\'s labels, and an unknown tier is Low', () => {
    for (const [tier, label] of [['high', 'High'], ['medium', 'Medium'], ['low', 'Low']]) {
      expect(WEB).toMatch(new RegExp(`${tier}:\\s+\\{ label: '${label}'`))
      expect(radarTier(tier).label).toBe(label)
    }
    expect(WEB).toMatch(/TIER_STYLE\[m\.tier\] \|\| TIER_STYLE\.low/)
    expect(radarTier('other').label).toBe('Low')
  })

  it('an amount owed is worded as the web words it, estimate and unknown included', () => {
    const rows = [
      { amountOwedCents: 8900 }, { amountOwedCents: 0 }, { amountOwedCents: 123456 }, {},
      { amountOwedCents: 8900, amountEstimated: true }, { amountOwedCents: 0, amountEstimated: true },
      { amountOwedCents: 0, amountUnknown: true }, { amountOwedCents: 8900, amountUnknown: true },
      { amountOwedCents: 8900, amountUnknown: true, amountEstimated: true },
      { amountOwedCents: 8900, amountEstimated: 'yes' }, { amountOwedCents: '8900' },
    ]
    for (const row of rows) expect(owedLabel(row), JSON.stringify(row)).toBe(rowAmountLabel(row))
    expect(webFunction('PaymentFailedBlock')).toMatch(/\{rowAmountLabel\(m\)\}/)
  })
})

describe('MOBILE-RADAR.2 — the phone posts only actions the route knows', () => {
  const routeActions = (() => {
    const list = ACTION_ROUTE.match(/const RADAR_ACTIONS = \[([^\]]+)\]/)
    expect(list, 'RADAR_ACTIONS in the action route').toBeTruthy()
    return [...list[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1])
  })()

  it('every phone action is one of the route\'s', () => {
    expect(PHONE_RADAR_ACTIONS.filter((a) => !routeActions.includes(a))).toEqual([])
  })

  it('the two the route also takes are the ones the phone leaves on web', () => {
    expect(routeActions.filter((a) => !PHONE_RADAR_ACTIONS.includes(a)).sort()).toEqual(['dismissed', 'winback_sent'])
  })

  it('"Snooze 14 days" is the route\'s own default, and the web\'s words', () => {
    expect(ACTION_ROUTE).toMatch(new RegExp(`const SNOOZE_DEFAULT_DAYS = ${SNOOZE_DAYS}\\b`))
    expect(WEB).toMatch(new RegExp(`snoozed: 'Snoozed for ${SNOOZE_DAYS} days'`))
  })

  it('the route gates on the web churn_radar permission, which is what canAct reports', () => {
    expect(ACTION_ROUTE).toMatch(/if \(!hasPermission\(user, 'churn_radar'\)\) \{/)
    const mobileRoute = read('src/app/api/mobile/radar/route.js')
    expect(mobileRoute).toMatch(/canAct: hasPermission\(user, 'churn_radar'\)/)
    for (const rel of ['src/app/api/churn-radar/route.js', 'src/app/api/radar-outreach/templates/route.js']) {
      expect(read(rel)).toMatch(/allow: \(user\) => hasPermission\(user, 'churn_radar'\)/)
    }
  })
})
