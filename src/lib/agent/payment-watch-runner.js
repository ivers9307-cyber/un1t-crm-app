// MIACARD.1 — settles the payment watches payment-watch.js starts, as an arm of
// the */15 agent-followups cron with a heartbeat row of its own.
//
// Paid: one confirmation. Failed, unpaid at the deadline or impossible to tell:
// the ordinary hand-over. Every outcome is CLAIMED first (watching → settling),
// so two ticks cannot confirm twice; a claim that dies goes to the team, because
// a duplicate look costs less than a member left waiting.
//
// The watch's location_id is the Glofox studio the payment belongs to. Messages
// go from the conversation's own studio, which can be the other one.
import { sendAndLog, handoff, whatsappAdapter } from './auto-reply'
import { proactiveWindowOpen } from './followups'
import { resolveAgentSettings } from './settings-resolve'
import { decideWatch, readOverdue, LIVE_WATCH_STATUSES } from './payment-watch'
import { OPTED_OUT_STATUSES } from './trial-done'
import { AGENT_HANDOFF_PUSH_CATEGORY } from './core'
import { DEFAULT_PAYMENT_CONFIRMED_TEXT, DEFAULT_PAYMENT_WATCH_HANDOFF_TEXT } from './default-copy'
import { getLocationBranding } from '@/lib/location-branding'
import { getLocationZones } from '@/lib/location-time'
import { sendPushToRolesAtLocation } from '@/lib/push'
import { MANAGER_ROLES } from '@/lib/schemas'
import { logError } from '@/lib/log'

const LOG = 'agent-payment-watch'
const CLAIM_LEASE_MS = 30 * 60_000
const PAGE = 200

const REASONS = Object.freeze({
  still_unpaid: 'said they updated their card, but the payment is still unpaid',
  payment_failed: 'said they updated their card, but another payment is now overdue',
  settled_without_payment: 'the overdue payment was forgiven or cancelled, not paid',
  not_confirmed: 'said they updated their card, but we could not confirm the payment',
  confirmation_not_sent: 'their payment went through, but we could not tell them',
  interrupted: 'the payment check was interrupted, please check it',
})

// Who has the thread now, when it is no longer Mia's to answer; else null.
function notMias(conv) {
  if (!conv) return 'no_conversation'
  if (conv.is_blocked || OPTED_OUT_STATUSES.has(conv.contacts?.wa_status)) return 'do_not_message'
  if (conv.staff_owned_since || conv.agent_active === false || conv.agent_handed_off_at || conv.agent_paused_at) return 'staff_have_it'
  return null
}

async function settleOne(db, w, nowMs) {
  const { data: conv, error: convError } = await db.from('whatsapp_conversations')
    .select('id, contact_id, location_id, agent_active, agent_handed_off_at, agent_paused_at, staff_owned_since, is_blocked, window_expires_at, contacts!contact_id(wa_phone, phone, wa_status)')
    .eq('id', w.conversation_id)
    .maybeSingle()
  if (convError) throw convError

  const claim = async () => {
    let q = db.from('mia_payment_watches')
      .update({ status: 'settling', claimed_at: new Date(nowMs).toISOString() })
      .eq('id', w.id).eq('status', w.status)
    q = w.claimed_at ? q.eq('claimed_at', w.claimed_at) : q.is('claimed_at', null)
    const { data, error } = await q.select('id')
    if (error) throw error
    return !!data?.length
  }
  const finish = async (status, outcome) => {
    const { error } = await db.from('mia_payment_watches')
      .update({ status, outcome, settled_at: new Date(nowMs).toISOString() })
      .eq('id', w.id).eq('status', 'settling')
    if (error) throw error
    return status
  }

  const taken = notMias(conv)
  if (taken) return (await claim()) ? finish('closed', taken) : 'waiting'

  const resolved = await resolveAgentSettings(db, conv.location_id)
  if (!resolved.ok) throw new Error('agent settings unreadable')
  const { settings } = resolved
  const zone = (await getLocationZones(db, [conv.location_id])).get(conv.location_id)
  if (!proactiveWindowOpen(nowMs, settings, zone).open) return 'waiting'

  if (!settings.enabled && !settings.test_mode) {
    if (!(await claim())) return 'waiting'
    await sendPushToRolesAtLocation(conv.location_id, MANAGER_ROLES, {
      title: 'WhatsApp · payment to check',
      body: 'Mia was watching a payment for a member and has been switched off. Tap to view.',
      category: AGENT_HANDOFF_PUSH_CATEGORY,
      data: { type: whatsappAdapter.handoffType, conversation_id: conv.id },
    })
    return finish('closed', 'agent_off')
  }

  let decision
  if (w.status === 'settling') decision = { action: 'handoff', reason: 'interrupted' }
  else {
    const [overdue, { data: invoices, error: invError }] = await Promise.all([
      readOverdue(db, { locationId: w.location_id, memberId: w.glofox_member_id }),
      db.from('glofox_invoices').select('id, status').in('id', w.invoice_ids),
    ])
    if (invError) throw invError
    decision = decideWatch({
      watchedIds: w.invoice_ids, statuses: Object.fromEntries((invoices || []).map((i) => [i.id, i.status])),
      overdue, nowMs, deadlineMs: new Date(w.deadline_at).getTime(),
    })
  }
  if (decision.action === 'wait' || !(await claim())) return 'waiting'

  const common = {
    conversationId: conv.id, locationId: conv.location_id, contactId: conv.contact_id,
    recipient: conv.contacts?.wa_phone || conv.contacts?.phone, connection: null, settings,
  }
  if (decision.action === 'paid') {
    const canReply = common.recipient && new Date(conv.window_expires_at || 0).getTime() > nowMs
    const text = (settings.payment_confirmed_text || '').trim() || DEFAULT_PAYMENT_CONFIRMED_TEXT
    if (canReply && await sendAndLog(db, whatsappAdapter, { ...common, text })) return finish('paid', 'confirmed')
    decision = { action: 'handoff', reason: 'confirmation_not_sent' }
  }
  const { companyName } = await getLocationBranding(db, conv.location_id)
  await handoff(db, whatsappAdapter, {
    ...common, brand: companyName, reason: REASONS[decision.reason],
    holdingOverride: (settings.payment_watch_handoff_text || '').trim() || DEFAULT_PAYMENT_WATCH_HANDOFF_TEXT,
  })
  return finish('handed_off', decision.reason)
}

/** One tick. Throws when the watch list is unreadable; one bad watch is counted, logged and retried. */
export async function runPaymentWatches(db, { nowMs = Date.now() } = {}) {
  const results = { waiting: 0, paid: 0, handed_off: 0, closed: 0, errors: 0 }
  const { data: watches, error } = await db.from('mia_payment_watches')
    .select('id, conversation_id, location_id, glofox_member_id, invoice_ids, status, deadline_at, claimed_at')
    .in('status', [...LIVE_WATCH_STATUSES])
    .order('created_at', { ascending: true })
    .limit(PAGE)
  if (error) throw new Error(`payment watches unreadable: ${error.message}`)
  for (const w of watches || []) {
    // Another tick is settling it right now.
    if (w.status === 'settling' && nowMs - new Date(w.claimed_at).getTime() < CLAIM_LEASE_MS) { results.waiting++; continue }
    try {
      results[await settleOne(db, w, nowMs)]++
    } catch (err) {
      results.errors++
      logError(LOG, 'watch not settled; the next tick retries', { watchId: w.id, conversationId: w.conversation_id, err })
    }
  }
  return results
}
