// AGENT-HANDOFF-SLA.1 — escalate handoffs nobody picked up.
//
// "Passing you to a UN1T team member now" must not be a black hole: a
// live lead (2026-07-03) waited 23 HOURS after Mia handed off
// before a human replied. The original handoff push fires once and is
// easy to miss (and staff push is dark on Android today), so this sweep
// — riding the same 15-min agent-followups cron — re-alerts managers
// for every handed-off conversation that has had NO human reply and NO
// resolve within the SLA window, once per handoff
// (handoff_escalated_at stamps it).
//
// Human-touch signals, per channel:
//   WhatsApp — an outbound row with sent_by set (operator send routes
//     stamp the sender; agent + sequence/automation sends don't), or a
//     phone-app reply (source 'app_echo', C106 d), or resolved_at after the
//     handoff.
//   Instagram — any outbound row with source != 'agent' (IG has no
//     sequence traffic), or resolved_at after the handoff.
// A conversation the cooldown already re-armed (agent_active back to
// true / stamp cleared) simply drops out of the candidate query.
//
// MIA-REVIEW.3 — "once per handoff" is now true. handoff_escalated_at was
// written here and cleared NOWHERE, so a conversation (one per contact per
// channel, long-lived) could only ever escalate once in its lifetime; every
// later handoff on that thread could breach silently forever. It is now
// cleared wherever the handoff resolves: the cooldown re-arm and the operator
// resolve (core.resolveRearmPatch), and it is reset when handoff() stamps a
// NEW agent_handed_off_at.
//
// C21 PUSHDONE.1 — the escalation is stamped AFTER the push, never before. It
// used to stamp first "so a push hiccup must not requeue the escalation every
// 15 minutes forever", which made every failed push a silent, permanent loss
// for a customer who is still waiting. Now: a push that reached nobody because
// something broke (pushOutcome 'failed') leaves the stamp null and the next
// tick retries, for HANDOFF_ALERT_RETRY_HOURS past the breach, then it is
// stamped with a logError. A failed push reached nobody, so a retry cannot
// re-alert anyone; a lost stamp after a delivered push can (a duplicate staff
// push), and that is the direction CLAUDE.md asks us to err in.
//
// HANDOFFWAIT.1 — a handoff stamped by a BROADCAST is not a customer waiting.
// A WhatsApp broadcast sent with "handle replies manually" (and every
// one-person send) takes Mia off each thread by stamping agent_handed_off_at
// (whatsapp.js pauseAgentOnThread) a few milliseconds after the message row is
// written. The broadcast row carries no sent_by, so the sweep used to read the
// thread as "handed off, nobody replied" and pushed managers "X has been waiting
// since Mia handed off" for every recipient an hour later (13 Hatch pushes on
// 2 Nov 2026, from a 16-person broadcast nobody had answered). Now, when a
// broadcast message sits on the handoff stamp, the thread alerts only once the
// customer has answered it, and the hour is counted from their answer. A real
// Mia handoff (no broadcast on the stamp) is judged exactly as before, and a
// failed read falls back to that judgement: an extra push beats a missed one.

import { sendPushToRolesAtLocation } from '@/lib/push'
import { MANAGER_ROLES } from '@/lib/schemas'
import { pushOutcome } from '@/lib/push-outcome'
import { logWarn, logError } from '@/lib/log'
import { resolveRearmPatch, AGENT_HANDOFF_PUSH_CATEGORY } from './core'
import { completePatch } from '@/lib/inbox-state'
import { WA_STAFF_OUTBOUND_OR_FILTER } from '@/lib/whatsapp-staff-sources'
import { resolveAgentSettingsForLocation } from './settings-resolve'

export const HANDOFF_SLA_DEFAULT_MINUTES = 60
// C21 PUSHDONE.1 — how long past the breach a failed escalation keeps being
// retried (every 15-minute tick) before it is stamped and given up, loudly.
export const HANDOFF_ALERT_RETRY_HOURS = 24
// OPSNITS review — how long past the breach a FAILING human-reply read may
// hold an escalation back: two 15-minute ticks. It used to share the 24h push
// retry window, so a read that kept failing delayed the manager escalation by
// a day (main escalated at the breach). Past the grace the thread escalates
// anyway, with a push that says the reply could not be confirmed.
export const HANDOFF_REPLY_UNREAD_GRACE_MINUTES = 30
const MIN_MS = 60_000
// The manual-takeover patch stamps agent_handed_off_at in the same request
// as the operator's own message — tolerate small write-order skew so their
// message counts as the human reply it is.
const TAKEOVER_SKEW_MS = 5_000
// HANDOFFWAIT.1 — how far before the handoff stamp a broadcast message may sit
// and still be the send that stamped it. pauseAgentOnThread runs right after
// the message insert (measured gaps on 2 Nov 2026: 15 to 112 ms).
export const BROADCAST_HANDOFF_WINDOW_MS = 60_000

/** Resolve the per-location SLA in minutes (0/negative disables). Pure. */
export function resolveHandoffSlaMinutes(settings) {
  const stored = settings?.handoff_sla_minutes
  // null / '' = "not set" (MIAORG.1: the settings contract writes null). Number(null) is 0,
  // which would read as the explicit 0-disables switch below.
  if (stored == null || (typeof stored === 'string' && stored.trim() === '')) return HANDOFF_SLA_DEFAULT_MINUTES
  const raw = Number(stored)
  if (!Number.isFinite(raw)) return HANDOFF_SLA_DEFAULT_MINUTES
  return raw > 0 ? Math.round(raw) : 0
}

/**
 * Should this location be swept at all, and with what SLA? Pure.
 *
 * MIAORG.1 — pass the RESOLVED settings for a studio that has its own
 * customer_agent config, and null for one that has none (the sweep does this
 * from resolveAgentSettingsForLocation's `studio`).
 *
 * MIA-REVIEW.3 — deliberately NOT gated on the agent being ENABLED any more.
 * Conversations handed off while Mia was live still have customers waiting for
 * a human, and `enabled=false` is the documented panic response to an agent
 * incident — so the operator action most likely to coincide with a pile of
 * unattended handoffs used to silence the escalation built for exactly them.
 *
 * The gate is now: the location has a customer_agent config at all (a studio
 * that never set Mia up has no Mia handoffs to chase) AND the SLA is not
 * disabled. Manual operator takeovers also stamp agent_handed_off_at, but they
 * never escalate: the operator's own message is the human reply
 * (classifyHandoffBreach + TAKEOVER_SKEW_MS).
 *
 * @returns {{ sweep: boolean, reason?: string, slaMinutes?: number }}
 */
export function shouldSweepLocation(settings) {
  if (!settings) return { sweep: false, reason: 'no_agent_config' }
  const slaMinutes = resolveHandoffSlaMinutes(settings)
  if (!slaMinutes) return { sweep: false, reason: 'sla_disabled' }
  return { sweep: true, slaMinutes }
}

/**
 * Is this handed-off conversation an unattended SLA breach? Pure.
 * @returns {{ breach: boolean, reason?: string }}
 */
export function classifyHandoffBreach({
  handedOffAtMs,
  escalatedAt,
  resolvedAtMs,
  humanRepliedAtMs,
  // INBOXFOLLOW.2 — a coach snoozed the thread: the alert waits while the
  // snooze is active, and once it has ended the thread is judged as usual.
  snoozedUntilMs = null,
  nowMs,
  slaMinutes = HANDOFF_SLA_DEFAULT_MINUTES,
} = {}) {
  if (!slaMinutes) return { breach: false, reason: 'sla_disabled' }
  if (!handedOffAtMs) return { breach: false, reason: 'not_handed_off' }
  if (escalatedAt) return { breach: false, reason: 'already_escalated' }
  if (snoozedUntilMs && snoozedUntilMs > nowMs) return { breach: false, reason: 'snoozed' }
  if (nowMs - handedOffAtMs < slaMinutes * MIN_MS) return { breach: false, reason: 'within_sla' }
  if (resolvedAtMs && resolvedAtMs >= handedOffAtMs) return { breach: false, reason: 'resolved' }
  if (humanRepliedAtMs && humanRepliedAtMs >= handedOffAtMs - TAKEOVER_SKEW_MS) {
    return { breach: false, reason: 'human_replied' }
  }
  return { breach: true }
}

/** Waiting-time label for the push body, e.g. "1h 15m". Pure. */
export function waitingLabel(handedOffAtMs, nowMs) {
  const mins = Math.max(1, Math.floor((nowMs - handedOffAtMs) / MIN_MS))
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return h ? `${h}h${m ? ` ${m}m` : ''}` : `${m}m`
}

/**
 * HANDOFFWAIT.1 — a thread a broadcast handed over: is the customer waiting,
 * and since when? Only an answer from the customer starts the clock. Pure.
 * @returns {{ alert: boolean, reason?: string, waitingSinceMs?: number }}
 */
export function classifyBroadcastWait({
  customerRepliedAtMs,
  nowMs,
  slaMinutes = HANDOFF_SLA_DEFAULT_MINUTES,
} = {}) {
  if (!customerRepliedAtMs) return { alert: false, reason: 'customer_not_waiting' }
  if (nowMs - customerRepliedAtMs < slaMinutes * MIN_MS) return { alert: false, reason: 'within_sla' }
  return { alert: true, waitingSinceMs: customerRepliedAtMs }
}

// ── MIA-BOARD.1 — handoff AUTO-RESOLVE ──────────────────────────────────────
//
// The workflow this file escalates for was never completed by anyone: 121
// handed-off threads, ZERO inbox resolves ever (re-audit 2026-08-25). Pushing
// harder at a step nobody takes is noise, so the queue now cleans itself:
//   (a) a human replied since the handoff and the thread has been quiet for
//       auto_resolve_after_reply_hours (default 8 — Richard, 2026-08-20): the
//       human engagement ran its course; hand the thread back to Mia.
//   (b) NOTHING has happened for auto_resolve_stale_hours (default 48) on a
//       thread NOBODY IS WAITING ON: a human replied (with case (a) off), or
//       a broadcast took Mia off the thread and the customer never answered.
//
// HANDOFFKEEP.1 — case (b) used to fire on every quiet thread, including a
// customer Mia had told "passing you to a team member" whom nobody answered.
// On 22 Nov 2026 a Stillorgan lead asked about drop-in classes, got that
// message, and 48 hours later this sweep took him out of the staff queue with
// the question still open (six such threads in 30 days). An unanswered handoff
// is the one thread the queue exists for, so it now stays until a person
// replies or resolves it. It does not strand the customer: their next message
// after handoff_cooldown_hours still re-arms Mia (shouldAgentReply).
// Either case applies exactly the patch the inbox Resolve button applies
// (resolved_at + resolveRearmPatch), so the SLA escalation stamp clears and
// re-arm semantics are identical to the manual workflow. Operator-paused
// threads (agent_paused_at) are never touched — a sticky pause is an explicit
// "Mia stays out of this one".

export const AUTO_RESOLVE_AFTER_REPLY_HOURS_DEFAULT = 8
export const AUTO_RESOLVE_STALE_HOURS_DEFAULT = 48
const HOUR_MS = 3_600_000

/**
 * Per-location auto-resolve windows, clamped. 0 disables a case; junk falls
 * back to the default (matching resolveHandoffSlaMinutes' posture). Pure.
 */
export function resolveAutoResolveHours(settings) {
  const read = (raw, fallback) => {
    // MIAORG.1 T2-A — null / blank = "not set"; Number(null) is 0 (disabled).
    if (raw == null || (typeof raw === 'string' && raw.trim() === '')) return fallback
    const n = Number(raw)
    if (!Number.isFinite(n)) return fallback
    return n > 0 ? Math.round(n) : 0
  }
  return {
    afterReplyHours: read(settings?.auto_resolve_after_reply_hours, AUTO_RESOLVE_AFTER_REPLY_HOURS_DEFAULT),
    staleHours: read(settings?.auto_resolve_stale_hours, AUTO_RESOLVE_STALE_HOURS_DEFAULT),
  }
}

/**
 * Should this handed-off conversation auto-resolve? Pure.
 * @returns {{ resolve: boolean, reason: string }}
 */
export function classifyAutoResolve({
  handedOffAtMs,
  pausedAt,
  agentActive,
  resolvedAtMs,
  lastMessageAtMs,
  humanRepliedAtMs,
  // HANDOFFKEEP.1 — false only when the caller KNOWS nobody is waiting (a
  // broadcast handover the customer never answered). Unknown counts as waiting.
  customerWaiting,
  // INBOXFOLLOW.1 — a coach replied in the thread and owns it until a coach
  // completes it: never auto-resolved, whichever case would otherwise apply.
  staffOwned = false,
  // INBOXFOLLOW.2 — a coach snoozed the thread. The column is only cleared by
  // a person acting or the customer writing, so a snooze that has ended is
  // still a fired reminder in the coach's queue: never auto-resolved either.
  snoozedUntilMs = null,
  nowMs,
  afterReplyHours = AUTO_RESOLVE_AFTER_REPLY_HOURS_DEFAULT,
  staleHours = AUTO_RESOLVE_STALE_HOURS_DEFAULT,
} = {}) {
  if (!handedOffAtMs) return { resolve: false, reason: 'not_handed_off' }
  if (pausedAt) return { resolve: false, reason: 'paused' }
  if (agentActive) return { resolve: false, reason: 'already_armed' }
  if (resolvedAtMs && resolvedAtMs >= handedOffAtMs) return { resolve: false, reason: 'already_resolved' }
  if (staffOwned) return { resolve: false, reason: 'staff_owned' }
  if (snoozedUntilMs) return { resolve: false, reason: 'snoozed' }

  // "Quiet" is measured from the last activity of ANY kind; a thread with no
  // messages at all measures from the handoff itself.
  const quietSinceMs = lastMessageAtMs || handedOffAtMs
  const humanReplied = humanRepliedAtMs && humanRepliedAtMs >= handedOffAtMs - TAKEOVER_SKEW_MS

  if (afterReplyHours > 0 && humanReplied && nowMs - quietSinceMs >= afterReplyHours * HOUR_MS) {
    return { resolve: true, reason: 'human_replied_quiet' }
  }
  if (staleHours > 0 && nowMs - quietSinceMs >= staleHours * HOUR_MS) {
    // HANDOFFKEEP.1 — nobody answered and the customer is (or may be) waiting:
    // the thread stays in the staff queue, however old.
    if (!humanReplied && customerWaiting !== false) return { resolve: false, reason: 'unanswered' }
    return { resolve: true, reason: 'stale' }
  }
  return { resolve: false, reason: 'waiting' }
}

/**
 * One cron tick: hand parked threads back to Mia. Silent by design — no push,
 * no customer message; the thread simply becomes answerable again. Never
 * throws. First real run drains the accumulated backlog; that is the point.
 */
export async function runHandoffAutoResolve(db, { nowMs = Date.now() } = {}) {
  const results = { resolved: 0, skipped: 0, reply_unread: 0, locations_unread: 0, unanswered: 0, broadcast_unread: 0 }
  const nowIso = new Date(nowMs).toISOString()

  const locations = await readActiveLocations(db, 'auto-resolve', results)

  const orgCache = new Map() // MIAORG.1 — one org read per organisation per tick
  for (const location of locations || []) {
    // MIAORG.1 — windows from the resolved settings (DEFAULTS <- org <-
    // studio), but only for a studio with its OWN config: one that never set
    // Mia up has no Mia handoffs to chase.
    const resolved = await resolveAgentSettingsForLocation(db, location, { orgCache })
    if (!resolved.ok || !resolved.studio) continue
    const { afterReplyHours, staleHours } = resolveAutoResolveHours(resolved.settings)
    if (!afterReplyHours && !staleHours) continue

    for (const channel of CHANNELS) {
      // agent_paused_at is WhatsApp-only (mig 435) — same conditional select
      // as humanTookOverDuringTurn.
      const cols = channel.name === 'whatsapp'
        ? 'id, agent_active, agent_handed_off_at, agent_paused_at, resolved_at, last_message_at, staff_owned_since, snoozed_until'
        : 'id, agent_active, agent_handed_off_at, resolved_at, last_message_at, staff_owned_since, snoozed_until'
      const { data: convs, error } = await db.from(channel.conversationsTable)
        .select(cols)
        .eq('location_id', location.id)
        .eq('agent_active', false)
        .not('agent_handed_off_at', 'is', null)
        .order('agent_handed_off_at', { ascending: true })
        .limit(200)
      if (error) {
        logError('handoff-sla', 'auto-resolve candidate read failed; retried next tick', {
          channel: channel.name, locationId: location.id, err: error.message || String(error),
        })
        continue
      }

      for (const c of convs || []) {
        try {
          const handedOffAtMs = new Date(c.agent_handed_off_at).getTime()
          // C31 PUSHNITS.1 — an unreadable reply check is not "no reply":
          // leave the thread alone this tick (housekeeping; the next tick retries).
          const reply = await readHumanRepliedAtMs(db, channel, c.id, handedOffAtMs)
          if (reply.error) {
            results.reply_unread++
            results.skipped++
            logError('handoff-sla', 'human-reply read failed; not auto-resolved, retried next tick', {
              channel: channel.name, conversationId: c.id, err: reply.error.message || String(reply.error),
            })
            continue
          }
          const facts = {
            handedOffAtMs,
            pausedAt: c.agent_paused_at || null,
            agentActive: c.agent_active === true,
            resolvedAtMs: c.resolved_at ? new Date(c.resolved_at).getTime() : null,
            lastMessageAtMs: c.last_message_at ? new Date(c.last_message_at).getTime() : null,
            humanRepliedAtMs: reply.atMs,
            staffOwned: c.staff_owned_since != null,
            snoozedUntilMs: c.snoozed_until ? new Date(c.snoozed_until).getTime() : null,
            nowMs,
            afterReplyHours,
            staleHours,
          }
          let decision = classifyAutoResolve(facts)
          // HANDOFFKEEP.1 — a stale thread nobody answered stays, unless a
          // broadcast put it here and the customer never answered that (nobody
          // is waiting). Read only for the threads it decides; a failed read
          // keeps the thread: a queue row too many beats a customer dropped.
          if (decision.reason === 'unanswered') {
            const wait = await readBroadcastWait(db, channel, c.id, handedOffAtMs)
            if (wait.error) {
              results.broadcast_unread++
              logWarn('handoff-sla', 'broadcast-handoff read failed; unanswered thread kept in the queue', {
                channel: channel.name, conversationId: c.id, err: wait.error.message || String(wait.error),
              })
            } else if (wait.broadcast && !wait.customerRepliedAtMs) {
              decision = classifyAutoResolve({ ...facts, customerWaiting: false })
            }
            if (decision.reason === 'unanswered') results.unanswered++
          }
          if (!decision.resolve) { results.skipped++; continue }

          const { error: resolveErr } = await db.from(channel.conversationsTable)
            .update({
              resolved_at: nowIso,
              ...resolveRearmPatch({ resolved: true, agent_handed_off_at: c.agent_handed_off_at }),
              // INBOXFOLLOW.1 — an auto-resolve completes the thread like a coach's resolve.
              ...completePatch(),
            })
            .eq('id', c.id)
          if (resolveErr) {
            // Not resolved: the thread stays a candidate and the next tick tries again.
            results.skipped++
            logWarn('handoff-sla', 'auto-resolve write failed; retried next tick', {
              channel: channel.name, conversationId: c.id, err: resolveErr.message,
            })
            continue
          }

          console.warn('[radar-agent] handoff auto-resolved', JSON.stringify({
            channel: channel.name, conversationId: c.id, reason: decision.reason,
          }))
          results.resolved++
        } catch (e) {
          results.skipped++
          logError('handoff-sla', 'auto-resolve row threw; retried next tick', { channel: channel.name, conversationId: c.id, err: e?.message || String(e) })
        }
      }
    }
  }
  return results
}

const CHANNELS = [
  {
    name: 'whatsapp',
    label: 'WhatsApp',
    conversationsTable: 'whatsapp_conversations',
    messagesTable: 'whatsapp_messages',
    pushCategory: AGENT_HANDOFF_PUSH_CATEGORY, // HANDOFFALERT.1
    handoffType: 'whatsapp_agent_handoff',
    // HANDOFFWAIT.1 — whatsapp_messages.broadcast_id marks a broadcast send.
    broadcastAware: true,
    // Operator send routes stamp sent_by; agent/sequence sends leave it null.
    // C106 (d): a reply typed in the studio's linked phone app is stored as
    // source 'app_echo' with no sent_by, and is a human reply too.
    humanFilter: (q) => q.or(WA_STAFF_OUTBOUND_OR_FILTER),
  },
  {
    name: 'instagram',
    label: 'Instagram',
    conversationsTable: 'instagram_conversations',
    messagesTable: 'instagram_messages',
    pushCategory: AGENT_HANDOFF_PUSH_CATEGORY,
    handoffType: 'instagram_agent_handoff',
    humanFilter: (q) => q.neq('source', 'agent'),
  },
]

/**
 * The first human reply since the handoff, WITH the read error (C31
 * PUSHNITS.1): it used to discard the error, so a failed read answered "no
 * reply" and the SLA sweep escalated a thread a human may have answered.
 * @returns {Promise<{ atMs: number|null, error: object|null }>}
 */
async function readHumanRepliedAtMs(db, channel, conversationId, handedOffAtMs) {
  const sinceIso = new Date(handedOffAtMs - TAKEOVER_SKEW_MS).toISOString()
  let q = db.from(channel.messagesTable)
    .select('created_at')
    .eq('conversation_id', conversationId)
    .eq('direction', 'outbound')
    .gte('created_at', sinceIso)
    .order('created_at', { ascending: true })
    .limit(1)
  q = channel.humanFilter(q)
  const { data, error } = await q
  if (error) return { atMs: null, error }
  const row = Array.isArray(data) ? data[0] : null
  return { atMs: row ? new Date(row.created_at).getTime() : null, error: null }
}

/**
 * HANDOFFWAIT.1 — was this handoff stamped by a broadcast send, and has the
 * customer answered since? Reads the broadcast message that sits on the stamp,
 * then the customer's first message after it. Returns the read error rather
 * than a guess; the caller falls back to the Mia-handoff judgement.
 * @returns {Promise<{ broadcast: boolean, customerRepliedAtMs?: number|null, error: object|null }>}
 */
async function readBroadcastWait(db, channel, conversationId, handedOffAtMs) {
  if (!channel.broadcastAware) return { broadcast: false, error: null }
  const { data: sends, error: sendErr } = await db.from(channel.messagesTable)
    .select('created_at')
    .eq('conversation_id', conversationId)
    .eq('direction', 'outbound')
    .not('broadcast_id', 'is', null)
    .gte('created_at', new Date(handedOffAtMs - BROADCAST_HANDOFF_WINDOW_MS).toISOString())
    .lte('created_at', new Date(handedOffAtMs + TAKEOVER_SKEW_MS).toISOString())
    .order('created_at', { ascending: false })
    .limit(1)
  if (sendErr) return { broadcast: false, error: sendErr }
  const send = Array.isArray(sends) ? sends[0] : null
  if (!send) return { broadcast: false, error: null }

  const { data: answers, error: answerErr } = await db.from(channel.messagesTable)
    .select('created_at')
    .eq('conversation_id', conversationId)
    .eq('direction', 'inbound')
    .gt('created_at', send.created_at)
    .order('created_at', { ascending: true })
    .limit(1)
  if (answerErr) return { broadcast: true, error: answerErr }
  const answer = Array.isArray(answers) ? answers[0] : null
  return { broadcast: true, customerRepliedAtMs: answer ? new Date(answer.created_at).getTime() : null, error: null }
}

/** Active locations, or [] with the failure logged and counted (never a quiet run). */
async function readActiveLocations(db, sweep, results) {
  const { data, error } = await db.from('locations')
    .select('id, name, organization_id, settings')
    .eq('active', true)
  if (error) {
    results.locations_unread = 1
    logError('handoff-sla', `${sweep} locations read failed; nothing swept this tick`, { err: error.message || String(error) })
    return []
  }
  return data || []
}

/**
 * One cron tick: escalate every handed-off, unattended, past-SLA
 * conversation exactly once. Never throws.
 */
export async function runHandoffSlaSweep(db, { nowMs = Date.now() } = {}) {
  const results = { escalated: 0, skipped: 0, alert_failed: 0, gave_up: 0, reply_unread: 0, locations_unread: 0, not_waiting: 0, broadcast_unread: 0 }

  const locations = await readActiveLocations(db, 'sla', results)

  const orgCache = new Map() // MIAORG.1 — one org read per organisation per tick
  for (const location of locations || []) {
    // MIAORG.1 — the SLA comes from the resolved settings (an org-level
    // handoff_sla_minutes reaches its studios), but the gate stays "the STUDIO
    // has its own config": resolved settings always exist (DEFAULTS), so
    // passing them for a studio with no blob would sweep every studio.
    const resolved = await resolveAgentSettingsForLocation(db, location, { orgCache })
    if (!resolved.ok) continue
    const gate = shouldSweepLocation(resolved.studio ? resolved.settings : null)
    if (!gate.sweep) continue
    const slaMinutes = gate.slaMinutes
    const cutoffIso = new Date(nowMs - slaMinutes * MIN_MS).toISOString()

    for (const channel of CHANNELS) {
      const { data: convs, error } = await db.from(channel.conversationsTable)
        .select('id, contact_id, resolved_at, agent_handed_off_at, handoff_escalated_at, snoozed_until, last_message_preview, contacts!contact_id(first_name, name)')
        .eq('location_id', location.id)
        .not('agent_handed_off_at', 'is', null)
        .is('handoff_escalated_at', null)
        .lt('agent_handed_off_at', cutoffIso)
        .limit(50)
      if (error) {
        logError('handoff-sla', 'sla candidate read failed; retried next tick', {
          channel: channel.name, locationId: location.id, err: error.message || String(error),
        })
        continue
      }

      for (const c of convs || []) {
        try {
          const handedOffAtMs = new Date(c.agent_handed_off_at).getTime()
          // C31 PUSHNITS.1 — an unreadable reply check is not "no reply". Skip
          // the thread for a short grace (HANDOFF_REPLY_UNREAD_GRACE_MINUTES,
          // two ticks) so a blip does not push managers about a thread a human
          // may have answered; past it, escalate anyway, saying the reply could
          // not be confirmed: a possibly-needless manager push beats a customer
          // left waiting. The push itself then gets the normal retry window.
          const reply = await readHumanRepliedAtMs(db, channel, c.id, handedOffAtMs)
          const replyUnconfirmed = !!reply.error
          if (replyUnconfirmed) {
            results.reply_unread++
            const pastBreachMs = nowMs - handedOffAtMs - slaMinutes * MIN_MS
            const logCtx = { channel: channel.name, conversationId: c.id, err: reply.error.message || String(reply.error) }
            if (pastBreachMs < HANDOFF_REPLY_UNREAD_GRACE_MINUTES * MIN_MS) {
              results.skipped++
              logError('handoff-sla', 'human-reply read failed; not escalated, retried next tick', logCtx)
              continue
            }
            logError('handoff-sla', 'human-reply read still failing past the grace; escalating unconfirmed', logCtx)
          }
          const decision = classifyHandoffBreach({
            handedOffAtMs,
            escalatedAt: c.handoff_escalated_at,
            resolvedAtMs: c.resolved_at ? new Date(c.resolved_at).getTime() : null,
            humanRepliedAtMs: reply.atMs,
            snoozedUntilMs: c.snoozed_until ? new Date(c.snoozed_until).getTime() : null,
            nowMs,
            slaMinutes,
          })
          if (!decision.breach) { results.skipped++; continue }

          // HANDOFFWAIT.1 — a broadcast handover waits for the customer's answer
          // (see the header). Unstamped when nobody is waiting yet, so a later
          // answer still alerts.
          const broadcastWait = await readBroadcastWait(db, channel, c.id, handedOffAtMs)
          let broadcastRepliedAtMs = null
          if (broadcastWait.error) {
            results.broadcast_unread++
            logWarn('handoff-sla', 'broadcast-handoff read failed; judged as a Mia handoff', {
              channel: channel.name, conversationId: c.id, err: broadcastWait.error.message || String(broadcastWait.error),
            })
          } else if (broadcastWait.broadcast) {
            const wait = classifyBroadcastWait({ customerRepliedAtMs: broadcastWait.customerRepliedAtMs, nowMs, slaMinutes })
            if (!wait.alert) {
              results.skipped++
              if (wait.reason === 'customer_not_waiting') results.not_waiting++
              continue
            }
            broadcastRepliedAtMs = wait.waitingSinceMs
          }

          // C21 PUSHDONE.1 — send FIRST, stamp after (see the header).
          const contact = c.contacts || {}
          const who = contact.first_name || String(contact.name || '').split(/\s+/)[0] || 'A customer'
          let body
          if (broadcastRepliedAtMs) {
            const ago = waitingLabel(broadcastRepliedAtMs, nowMs)
            body = replyUnconfirmed
              ? `${who} answered your WhatsApp message ${ago} ago. We couldn't confirm whether anyone has replied, so please check the conversation.`
              : `${who} answered your WhatsApp message ${ago} ago and nobody has replied yet.`
          } else {
            body = replyUnconfirmed
              ? `${who} has been waiting ${waitingLabel(handedOffAtMs, nowMs)} since Mia handed off. We couldn't confirm whether anyone has replied, so please check the conversation.`
              : `${who} has been waiting ${waitingLabel(handedOffAtMs, nowMs)} since Mia handed off — nobody has replied yet.`
          }
          let pushResult = null
          try {
            pushResult = await sendPushToRolesAtLocation(location.id, MANAGER_ROLES, {
              title: broadcastRepliedAtMs ? `${channel.label} · customer waiting for a reply` : `${channel.label} · still waiting after handoff`,
              body,
              category: channel.pushCategory,
              data: { type: channel.handoffType, conversation_id: c.id },
            })
          } catch (e) {
            logWarn('handoff-sla', 'escalation push threw', { channel: channel.name, conversationId: c.id, err: e?.message || String(e) })
          }
          const outcome = pushOutcome(pushResult)
          if (outcome === 'failed') {
            const pastBreachMs = nowMs - handedOffAtMs - slaMinutes * MIN_MS
            if (pastBreachMs <= HANDOFF_ALERT_RETRY_HOURS * 60 * MIN_MS) {
              results.alert_failed++
              logWarn('handoff-sla', 'escalation reached nobody; not stamped, retried next tick', {
                channel: channel.name, conversationId: c.id, read_failed: !!pushResult?.read_failed,
              })
              continue
            }
            logError('handoff-sla', 'escalation never reached a manager; gave up', { channel: channel.name, conversationId: c.id })
            results.gave_up++
          }

          // CAS on the null stamp: two overlapping ticks stamp once.
          const { error: stampErr } = await db.from(channel.conversationsTable)
            .update({ handoff_escalated_at: new Date(nowMs).toISOString() })
            .eq('id', c.id)
            .is('handoff_escalated_at', null)
          if (stampErr) {
            logError('handoff-sla', 'escalation stamp failed; managers may be alerted again next tick', {
              channel: channel.name, conversationId: c.id, err: stampErr.message,
            })
          }
          if (outcome === 'failed') continue
          console.warn('[radar-agent] handoff-sla escalated', JSON.stringify({
            channel: channel.name, conversationId: c.id, waitedMinutes: Math.floor((nowMs - handedOffAtMs) / MIN_MS),
          }))
          results.escalated++
        } catch (e) {
          results.skipped++
          logError('handoff-sla', 'sla row threw; retried next tick', { channel: channel.name, conversationId: c.id, err: e?.message || String(e) })
        }
      }
    }
  }
  return results
}
