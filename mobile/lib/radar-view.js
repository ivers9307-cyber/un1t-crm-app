// MOBILE-RADAR.2 — what the phone's radar shows for one member, and what may
// be done about them. Pure: no imports, no React Native, no clock of its own
// (every "ago" takes nowMs), so it runs under the root vitest.
//
// The phone mirrors the WEB radar (src/components/ChurnRadar.jsx); it decides
// nothing new. Each rule below names the web line it copies, and
// tests/mobile-radar-web-parity.test.js fails when that web line changes:
//
//   - An at-risk row offers what the web's RadarRow offers, less the two the
//     phone leaves on web (the Glofox re-pull and the permanent "Not a
//     member"): WhatsApp, Mark contacted, Follow-up task, Snooze, and a
//     payment reminder only when the row carries the `payment_slipping`
//     signal.
//   - A "Payment failed" row (the answer's `pinned`, a un1t.online studio's
//     past-due members) offers what the web's OverdueRow offers for the same
//     person: no snooze (a debt does not snooze), and a payment reminder on
//     every row.
//   - A payment reminder is offered only at a studio whose membership source
//     the reminder route can read (`canRemindAt`: glofox or un1t_online).
//   - WhatsApp is offered unless the answer says `outreachAvailable: false`
//     (no number switched on at the studio). Unknown (null) keeps it: the send
//     route answers for itself.
//
// The server is the judge of every action. These rules only keep the phone
// from offering a button the web would not.

export const RADAR_LIST_CAP = 25
export const SNOOZE_DAYS = 14

/** The actions the phone may post. Not here, on purpose: winback_sent (free text) and dismissed. */
export const PHONE_RADAR_ACTIONS = Object.freeze([
  'outreach_sent', 'contacted', 'task_assigned', 'payment_reminder', 'snoozed',
])

export const RADAR_ACTION_LABELS = Object.freeze({
  outreach_sent: 'Send WhatsApp',
  contacted: 'Mark contacted',
  task_assigned: 'Follow-up task',
  payment_reminder: 'Payment reminder',
  snoozed: `Snooze ${SNOOZE_DAYS} days`,
  open_contact: 'Open contact',
})

// The web's NO_NUMBER_NOTE (src/components/RadarOutreachButton.jsx).
export const NO_NUMBER_NOTE = 'No WhatsApp number at this studio yet'
export const NO_TEMPLATES_NOTE =
  'No approved utility templates can be sent from here yet. Create one on the web under WhatsApp, Templates (category: Utility).'
export const LIST_LOAD_FAILED = 'The member list could not be loaded right now. Pull down to retry.'
export const LIST_FORBIDDEN = 'You no longer have access to the member list at this studio.'
export const ACTION_FAILED_TITLE = 'That did not go through'
const ACTION_FAILED_FALLBACK = 'Something went wrong. Nothing was changed as far as the app can tell. Try again.'

const DAY_MS = 86_400_000

// ── small pieces ───────────────────────────────────────────────────

const text = (v) => (typeof v === 'string' ? v.trim() : '')

// Whole euros, as the web's radar-copy.js prints them.
const euros = (cents) => `€${Math.round((Number(cents) || 0) / 100).toLocaleString('en-IE')}`

/** A whole number of days, or null for anything that is not one. */
function wholeDays(v) {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null
}

/** The web's TIER_STYLE: an unknown tier reads as Low. `tone` picks the chip colour in the screen. */
const TIERS = Object.freeze({
  high: Object.freeze({ label: 'High', tone: 'red' }),
  medium: Object.freeze({ label: 'Medium', tone: 'amber' }),
  low: Object.freeze({ label: 'Low', tone: 'slate' }),
})
export function radarTier(tier) {
  return TIERS[tier] || TIERS.low
}

/**
 * The web's timeAgo(): 'today' inside a day, then whole days. Null when there
 * is no time or it cannot be read (the web would print "NaN days ago").
 */
export function daysAgoText(iso, nowMs = Date.now()) {
  if (!iso) return null
  const at = Date.parse(iso)
  if (!Number.isFinite(at)) return null
  const ms = nowMs - at
  if (ms < DAY_MS) return 'today'
  const d = Math.floor(ms / DAY_MS)
  return d === 1 ? '1 day ago' : `${d} days ago`
}

/**
 * "Contacted 3 days ago", or null. As on the web, this is the newest radar
 * action that counts as contact (mark contacted, a follow-up task, a WhatsApp)
 * in the last 90 days. Its absence is NOT "never contacted" (an older contact,
 * or one made outside the radar, is not in the answer), so nothing is shown.
 */
export function lastContactedLabel(lastContacted, nowMs = Date.now()) {
  const ago = daysAgoText(lastContacted?.at, nowMs)
  return ago ? `Contacted ${ago}` : null
}

/** An at-risk row's attendance line. No date on record shows nothing, as on the web. */
export function lastClassLabel(daysSinceAttended) {
  const d = wholeDays(daysSinceAttended)
  if (d === null) return null
  return d === 0 ? 'Last class today' : `Last class ${d}d ago`
}

/** A payment-failed row's attendance line: the web OverdueRow's three states. */
export function debtAttendanceLabel(daysSinceAttended) {
  const d = wholeDays(daysSinceAttended)
  if (d === null) return 'No class history'
  if (d === 0) return 'Still training: last class today'
  return d <= 30 ? `Still training: last class ${d}d ago` : `Last class ${d}d ago`
}

/**
 * One member's amount owed: the web's rowAmountLabel (src/lib/radar-copy.js),
 * word for word. An estimate says so; a debt with no euro figure prints no
 * number, never "€0".
 */
export function owedLabel(row) {
  if (row?.amountUnknown === true) return 'amount not available from un1t.online'
  if (row?.amountEstimated === true) return `about ${euros(row.amountOwedCents)} (estimate: amount not reported by un1t.online)`
  return `${euros(row?.amountOwedCents)} owed`
}

const signalsOf = (row) => (Array.isArray(row?.signals) ? row.signals.filter((s) => s && typeof s === 'object') : [])

/**
 * The reasons a member is on the radar, heaviest first (the server's weight;
 * ties keep the server's order), for a row with little room: the first `max`
 * labels and how many are left.
 */
export function mainReasons(row, max = 2) {
  const labelled = signalsOf(row)
    .map((s, i) => ({ label: text(s.label), weight: Number(s.weight) || 0, i }))
    .filter((s) => s.label)
    .sort((a, b) => b.weight - a.weight || a.i - b.i)
  return { labels: labelled.slice(0, max).map((s) => s.label), more: Math.max(0, labelled.length - max) }
}

/** Every reason with its detail, in the server's order: the action sheet's list. */
export function reasonLines(row) {
  return signalsOf(row)
    .map((s) => ({ key: text(s.key) || text(s.label), label: text(s.label), detail: text(s.detail), critical: s.severity === 'critical' }))
    .filter((s) => s.label)
}

/** "Unlimited · €89/mo · renews in 5d": the web RadarRow's plan line, without the two parts the row shows itself. */
export function membershipLine(row) {
  const parts = []
  const plan = text(row?.membershipPlan) || text(row?.membershipStatus).replace(/_/g, ' ')
  if (plan) parts.push(plan)
  if (Number(row?.monthlyValueCents) > 0) parts.push(`${euros(row.monthlyValueCents)}/mo`)
  const renew = wholeDays(row?.daysToRenewal)
  if (renew !== null) parts.push(`renews in ${renew}d`)
  return parts.join(' · ')
}

// ── rows ───────────────────────────────────────────────────────────

const nameOf = (row) => text(row?.name) || 'Member'

/** What an at-risk row shows. */
export function atRiskRowView(row, nowMs = Date.now()) {
  const reasons = mainReasons(row)
  return {
    kind: 'at_risk',
    contactId: row?.contactId,
    name: nameOf(row),
    tier: radarTier(row?.tier),
    reasons: reasons.labels,
    moreReasons: reasons.more,
    attended: lastClassLabel(row?.daysSinceAttended),
    contacted: lastContactedLabel(row?.lastContacted, nowMs),
  }
}

/** What a "Payment failed" row shows. */
export function paymentFailedRowView(row, nowMs = Date.now()) {
  const overdue = wholeDays(row?.daysOverdue)
  return {
    kind: 'payment_failed',
    contactId: row?.contactId,
    name: nameOf(row),
    owed: owedLabel(row),
    overdue: overdue === null ? null : `${overdue}d overdue`,
    attended: debtAttendanceLabel(row?.daysSinceAttended),
    contacted: lastContactedLabel(row?.lastContacted, nowMs),
  }
}

/** What VoiceOver reads for a row: everything the row shows, in one sentence. */
export function rowAccessibilityLabel(view) {
  const parts = [view.name]
  if (view.kind === 'at_risk') {
    parts.push(`${view.tier.label} risk`)
    if (view.reasons.length) parts.push(view.reasons.join(', '))
    if (view.moreReasons > 0) parts.push(`and ${view.moreReasons} more`)
  } else {
    parts.push('payment failed', view.owed)
    if (view.overdue) parts.push(view.overdue)
  }
  if (view.attended) parts.push(view.attended)
  if (view.contacted) parts.push(view.contacted)
  return `${parts.join('. ')}. Opens actions.`
}

// ── which actions a row gets ───────────────────────────────────────

/** The web's `canRemind`: the reminder route reads the debt from Glofox or from the un1t.online mirror, nothing else. */
export function canRemindAt(source) {
  return source === 'glofox' || source === 'un1t_online'
}

/**
 * The actions to offer on one row, in the order the sheet lists them.
 *
 * @param {object} args
 * @param {'at_risk'|'payment_failed'} args.kind
 * @param {object} args.row                  the server's row (its `signals` decide the reminder on an at-risk row)
 * @param {string|null} args.source          the list answer's `source`
 * @param {boolean} args.outreachAvailable   false only when the answer said false
 * @param {boolean} args.canOpenContact      canMobile(profile, 'contacts', activeLocation)
 * @returns {string[]} keys of RADAR_ACTION_LABELS
 */
export function radarRowActions({ kind, row, source, outreachAvailable, canOpenContact } = {}) {
  if (kind !== 'at_risk' && kind !== 'payment_failed') return []
  const actions = []
  if (outreachAvailable !== false) actions.push('outreach_sent')
  actions.push('contacted', 'task_assigned')
  const remind = kind === 'payment_failed'
    ? canRemindAt(source)
    : canRemindAt(source) && signalsOf(row).some((s) => s.key === 'payment_slipping')
  if (remind) actions.push('payment_reminder')
  if (kind === 'at_risk') actions.push('snoozed')
  if (canOpenContact === true) actions.push('open_contact')
  return actions
}

/**
 * The question to ask before an action that sends the member something, or
 * null for one that sends nothing (those need no confirm).
 */
export function radarActionConfirm(action, { name, templateName } = {}) {
  const who = text(name) || 'This member'
  if (action === 'outreach_sent') {
    return {
      title: 'Send this WhatsApp?',
      message: `${who} will get the "${text(templateName)}" template now. A sent message cannot be taken back.`,
      confirm: 'Send',
    }
  }
  if (action === 'payment_reminder') {
    return {
      title: 'Send payment reminders?',
      message: `${who} will start getting this studio's payment reminders. The server first checks that they are behind on payment.`,
      confirm: 'Send',
    }
  }
  return null
}

// The web's ACTION_DONE, in plainer words.
const ACTION_DONE = Object.freeze({
  contacted: 'Logged as contacted',
  task_assigned: 'Follow-up task created',
  outreach_sent: 'WhatsApp template sent',
  payment_reminder: 'Payment reminders started',
  snoozed: `Snoozed for ${SNOOZE_DAYS} days`,
})
export const ALREADY_REMINDED = 'Payment reminders were already started for this member, so nothing new was sent.'

/**
 * What to tell the person after an action's answer came back.
 * `already_enrolled` on a payment reminder is a success (the member is already
 * being chased about this debt), said plainly. A failure carries the server's
 * own words.
 *
 * @returns {{ ok: boolean, message: string }}
 */
export function radarActionOutcome(action, res) {
  if (res?.success === true) {
    if (action === 'payment_reminder' && res.data?.already_enrolled === true) return { ok: true, message: ALREADY_REMINDED }
    return { ok: true, message: ACTION_DONE[action] || 'Done' }
  }
  return { ok: false, message: text(res?.error) || ACTION_FAILED_FALLBACK }
}

// ── the list ───────────────────────────────────────────────────────

/** The first `cap` rows (the server's order: highest risk first) and how many are left. */
export function capRows(rows, cap = RADAR_LIST_CAP) {
  const list = Array.isArray(rows) ? rows : []
  return { shown: list.slice(0, cap), more: Math.max(0, list.length - cap) }
}

/** The line under a capped list, or null when nothing was cut. */
export function moreLine(more, kind = 'at_risk') {
  if (!(more > 0)) return null
  const what = kind === 'payment_failed' ? 'with a failed payment' : 'at risk'
  return `${more} more ${what}. The full list is on the web radar.`
}

/** "2 members snoozed and hidden.", or null. */
export function snoozedLine(n) {
  if (!(n > 0)) return null
  return `${n} member${n === 1 ? '' : 's'} snoozed and hidden.`
}

const actionable = (rows) => (Array.isArray(rows) ? rows.filter((r) => r && typeof r === 'object' && text(String(r.contactId ?? ''))) : [])

/**
 * GET /api/churn-radar's answer as the screen reads it. `source` and
 * `outreachAvailable` sit BESIDE `data` in that answer. A studio whose source
 * has no membership data answers `data: null`: available false, no rows. A row
 * with no contact id cannot be acted on and is left out.
 *
 * @returns {{ success: true, data: { available: boolean, radar: object[], pinned: object[], snoozed: number, source: string|null, outreachAvailable: boolean } }
 *   | { success: false, error: string, status?: number, transport?: true }}
 */
export function radarListFromAnswer(res) {
  if (res?.success !== true) {
    // The route says 'fetch_failed' (a code, not a sentence) and 'Forbidden'.
    const said = text(res?.error)
    const error = res?.status === 403 ? LIST_FORBIDDEN : !said || said === 'fetch_failed' ? LIST_LOAD_FAILED : said
    return {
      success: false,
      error,
      ...(res?.status !== undefined ? { status: res.status } : {}),
      ...(res?.transport ? { transport: true } : {}),
    }
  }
  const d = res.data
  if (!d || typeof d !== 'object') {
    return { success: true, data: { available: false, radar: [], pinned: [], snoozed: 0, source: null, outreachAvailable: true } }
  }
  const snoozed = Number(d.summary?.snoozed)
  return {
    success: true,
    data: {
      available: true,
      radar: actionable(d.radar),
      pinned: actionable(d.pinned),
      snoozed: Number.isFinite(snoozed) && snoozed > 0 ? Math.floor(snoozed) : 0,
      source: text(res.source) || null,
      outreachAvailable: res.outreachAvailable !== false,
    },
  }
}

// ── templates ──────────────────────────────────────────────────────

/** The templates the picker lists: only the ones the route marks `sendable`. */
export function sendableTemplates(templates) {
  return (Array.isArray(templates) ? templates : []).filter((t) => t && t.sendable === true && text(t.name))
}

/**
 * The preview of a picked template: its body as stored, and a note when it
 * has a variable. The server fills {{1}} with the contact's own first name,
 * which the phone does not hold, so the placeholder is shown as it is rather
 * than guessed.
 */
export function templatePreview(template) {
  const body = text(template?.bodyText)
  return {
    name: text(template?.name),
    body: body || 'This template has no body text.',
    note: Number(template?.varCount) > 0 ? "{{1}} becomes the member's first name." : null,
  }
}
