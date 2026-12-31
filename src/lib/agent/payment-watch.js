// MIACARD.1 — "I've updated my card": Mia watches the overdue payment and
// confirms it, instead of handing the member to the team straight away.
//
// This file starts a watch (the watch_my_payment tool) and holds the two pure
// rules; payment-watch-runner.js settles watches on the */15 agent-followups
// cron. Glofox studios on WhatsApp only.
//
// The model never decides that a payment is safe to wait for. The server
// refuses, and the turn hands over, when the charge falls inside an offer the
// member already paid for, or when anything needed to judge it is unreadable.
import { linkedAccountsForContact } from '@/lib/person-accounts'
import { logError } from '@/lib/log'

// Most payments that followed a reply landed within about six hours (reminders
// from August to December 2026); after eight a person should look.
export const PAYMENT_WATCH_HOURS = 8
const HOUR_MS = 3600_000
const WEEK_MS = 7 * 24 * HOUR_MS
export const LIVE_WATCH_STATUSES = Object.freeze(['watching', 'settling'])

const SETTLED_WITHOUT_PAYMENT = new Set(['FORGIVEN', 'CANCELLED', 'REFUNDED', 'VOID'])

function addMonths(ms, n) {
  const d = new Date(ms)
  const day = d.getUTCDate()
  d.setUTCDate(1)
  d.setUTCMonth(d.getUTCMonth() + n)
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
  d.setUTCDate(Math.min(day, last))
  return d.getTime()
}

/**
 * Does a paid membership offer still cover a charge on this date?
 * 'covered' = the charge looks wrong. The offer's length exists only as text
 * ("3 Month Membership", "+2 WEEKS FREE"), so anything that cannot be read is
 * 'unclear' and goes to a person. Counted from the day it was paid: the
 * membership may start later, never earlier. Pure.
 */
export function offerCoversCharge({ paidAt, name, bonus } = {}, chargeMs) {
  const paidMs = paidAt ? new Date(paidAt).getTime() : NaN
  const term = /(\d+)\s*(month|year)/i.exec(name || '')
  const months = term ? Number(term[1]) * (/year/i.test(term[2]) ? 12 : 1) : /\bmonthly\b/i.test(name || '') ? 1 : 0
  if (!Number.isFinite(paidMs) || !months) return 'unclear'
  let until = addMonths(paidMs, months)
  const extra = /\+\s*(\d+)\s*(week|month)s?\b/i.exec(bonus || '')
  if (extra) until = /week/i.test(extra[2]) ? until + Number(extra[1]) * WEEK_MS : addMonths(until, Number(extra[1]))
  else if (/\+|free/i.test(bonus || '')) return 'unclear'
  return chargeMs < until ? 'covered' : 'not_covered'
}

/**
 * What a watch does next. PAID on Glofox's own invoice is the only proof of
 * payment: an invoice also leaves the overdue list when staff forgive it. Pure.
 * @returns {{ action: 'wait'|'paid'|'handoff', reason?: string }}
 */
export function decideWatch({ watchedIds, statuses, overdue, nowMs, deadlineMs }) {
  if (overdue.ok && overdue.ids.some((id) => !watchedIds.includes(id))) return { action: 'handoff', reason: 'payment_failed' }
  const seen = watchedIds.map((id) => String(statuses[id] || '').toUpperCase())
  if (seen.every((s) => s === 'PAID')) return { action: 'paid' }
  if (seen.some((s) => SETTLED_WITHOUT_PAYMENT.has(s))) return { action: 'handoff', reason: 'settled_without_payment' }
  if (nowMs < deadlineMs) return { action: 'wait' }
  const stillDue = overdue.ok && overdue.ids.some((id) => watchedIds.includes(id))
  return { action: 'handoff', reason: stillDue ? 'still_unpaid' : 'not_confirmed' }
}

/** The member's overdue invoices, live from Glofox. Never throws. */
export async function readOverdue(db, { locationId, memberId }) {
  const bad = { ok: false, ids: [] }
  try {
    const [{ resolveMembershipSource }, glofox] = await Promise.all([import('@/lib/membership/source'), import('@/lib/glofox')])
    const provider = await resolveMembershipSource(db, locationId)
    if (!memberId || provider.key !== 'glofox' || !provider.capabilities.invoices) return bad
    const creds = await glofox.glofoxCredentialsForLocation(db, locationId)
    if (creds?.readError) throw new Error(`Glofox settings unreadable: ${creds.readError}`)
    if (!creds?.branchId || !creds?.apiKey || !creds?.apiToken) return bad
    const res = await glofox.getGlofoxOverdueInvoices(creds, { memberId })
    // A full page may be cut short, so it proves nothing about what is absent.
    if (!res?.ok || res.invoiceIds.length >= glofox.GLOFOX_OVERDUE_INVOICES_PAGE_CAP) return bad
    return { ok: true, ids: res.invoiceIds }
  } catch (err) {
    logError('agent-payment-watch', 'overdue read failed', { locationId, err })
    return bad
  }
}

/** This person's contact holding their Glofox account, or null when it is not exactly one account. */
export async function glofoxAccountOf(db, contactIds) {
  const { data, error } = await db.from('contacts')
    .select('id, glofox_member_id')
    .in('id', contactIds)
    .not('glofox_member_id', 'is', null)
  if (error) throw error
  const members = new Set((data || []).map((c) => c.glofox_member_id))
  return members.size === 1 ? data[0] : null
}

/** The verified contact and the same person's other contact rows. */
export async function personContactIds(db, contactId) {
  const linked = await linkedAccountsForContact(db, contactId)
  return linked.readFailed ? [contactId] : [...new Set([contactId, ...linked.contacts.map((c) => c?.id).filter(Boolean)])]
}

/** Why a paid offer makes this charge one for the team, or null. */
async function offerProblem(db, { contactIds, chargeMs }) {
  const { data: bought, error } = await db.from('offer_purchases')
    .select('offer_id, paid_at')
    .in('contact_id', contactIds)
    .eq('state', 'paid')
    .order('paid_at', { ascending: false })
    .limit(50)
  if (error) return 'offer_unreadable'
  if (!bought?.length) return null
  const { data: offers, error: offersError } = await db.from('sale_offers')
    .select('id, category, name, bonus_headline')
    .in('id', [...new Set(bought.map((b) => b.offer_id))])
  if (offersError) return 'offer_unreadable'
  const byId = new Map((offers || []).map((o) => [o.id, o]))
  for (const b of bought) {
    const o = byId.get(b.offer_id)
    if (!o) return 'offer_unreadable'
    if (o.category !== 'membership') continue
    if (offerCoversCharge({ paidAt: b.paid_at, name: o.name, bonus: o.bonus_headline }, chargeMs) !== 'not_covered') return 'offer_mismatch'
  }
  return null
}

/** What the team reads when a watch is refused, by refusal reason. */
export const PAYMENT_WATCH_REFUSALS = Object.freeze({
  offer_mismatch: 'says they updated their card or paid, but the charge does not match the offer they bought. Check it before taking payment',
  failed: 'says they updated their card or paid, but the payment could not be checked',
})

// `handoff: true` ends the turn as a hand-over in auto-reply.js, whatever the
// model wrote: a refused watch must never become "I'll keep an eye on it".
const refuse = (reason) => ({
  watching: false, handoff: true, reason,
  message: 'This payment needs a person. Do not say it is being watched or paid. Hand off to the team.',
})
const WATCHING = Object.freeze({
  watching: true,
  message: 'The payment is still showing as due and is now being watched. Thank them, say it can take a little while to go through and that you will message them here once it has. Never say it is paid.',
})

/** The watch_my_payment tool. ctx is the account tools' ctx. Never throws. */
export async function startPaymentWatch(ctx) {
  const { db, conversationId, verifiedContactId, locationId, channel, nowMs } = ctx
  if (!verifiedContactId) return { error: 'not_verified', message: 'Verify the customer with verify_identity first.' }
  if (channel !== 'whatsapp') return refuse('not_whatsapp')
  try {
    const now = Number.isFinite(nowMs) ? nowMs : Date.now()
    const contactIds = await personContactIds(db, verifiedContactId)
    const account = await glofoxAccountOf(db, contactIds)
    if (!account) return refuse('no_single_account')
    const overdue = await readOverdue(db, { locationId, memberId: account.glofox_member_id })
    if (!overdue.ok) return refuse('overdue_unreadable')
    if (!overdue.ids.length) {
      return { watching: false, nothing_overdue: true, message: 'Nothing is overdue on their account any more. Thank them; there is nothing more to do.' }
    }

    const { data: invoices, error: invError } = await db.from('glofox_invoices').select('id, invoice_date').in('id', overdue.ids)
    if (invError) return refuse('invoice_unreadable')
    const dates = (invoices || []).map((i) => new Date(i.invoice_date || NaN).getTime()).filter(Number.isFinite)
    const problem = await offerProblem(db, { contactIds, chargeMs: Math.min(now, ...dates) })
    if (problem) return refuse(problem)

    const { error } = await db.from('mia_payment_watches').insert({
      conversation_id: conversationId,
      contact_id: account.id,
      location_id: locationId,
      glofox_member_id: account.glofox_member_id,
      invoice_ids: overdue.ids,
      status: 'watching',
      created_at: new Date(now).toISOString(),
      deadline_at: new Date(now + PAYMENT_WATCH_HOURS * HOUR_MS).toISOString(),
    })
    // One live watch per conversation (unique index): theirs is already running.
    if (error && error.code !== '23505') {
      logError('agent-payment-watch', 'watch not saved; handing over', { conversationId, err: error })
      return refuse('not_saved')
    }
    return { ...WATCHING }
  } catch (err) {
    logError('agent-payment-watch', 'watch could not be started; handing over', { conversationId, err })
    return refuse('failed')
  }
}

/** Conversations at a studio with a live watch: the follow-up ladder leaves them alone. */
export async function watchedConversationIds(db, conversationIds) {
  if (!conversationIds.length) return new Set()
  const { data, error } = await db.from('mia_payment_watches')
    .select('conversation_id')
    .in('conversation_id', conversationIds)
    .in('status', [...LIVE_WATCH_STATUSES])
  // Unreadable: the ordinary ladder. A stray nudge beats silencing every thread.
  if (error) { logError('agent-payment-watch', 'live watches unreadable; follow-ups run as usual', { err: error }); return new Set() }
  return new Set((data || []).map((r) => r.conversation_id))
}
