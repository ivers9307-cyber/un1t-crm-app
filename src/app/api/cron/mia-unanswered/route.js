import { defineCron } from '@/lib/define-cron'
import { logError, logInfo } from '@/lib/log'
import {
  planUnanswered, UNANSWERED_MAX_AGE_MS, UNANSWERED_RETRY_REASON, UNANSWERED_ALERT_REASON,
} from '@/lib/agent/unanswered'
import { codeHandoffCategory } from '@/lib/agent/handoff-category'
import { answerSavedInbound } from '@/lib/whatsapp-inbound-answer'
import { markUnansweredForStaff, STALE_CLAIM_MS } from '@/lib/agent/auto-reply'
import { conversationAddress } from '@/lib/whatsapp-address'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

const LOG = 'cron.mia-unanswered'
const PAGE = 1000
/** Conversation ids per `in (…)` filter, so the request line stays short. */
const ID_CHUNK = 50
/**
 * Second tries one run may start. A try is a whole turn (up to 150 seconds),
 * so no new one starts once the run is RETRY_BUDGET_MS old: the last one then
 * still ends inside maxDuration. What is left over waits five minutes.
 */
export const MAX_RETRIES_PER_RUN = 5
export const RETRY_BUDGET_MS = 120_000

const INBOUND_COLUMNS = 'id, conversation_id, wa_message_id, message_type, body, created_at, sent_at, transcript, transcript_status'

/** Every row of a windowed read, in pages (a select returns 1,000 rows at most). */
async function readAll(build) {
  const rows = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().order('created_at', { ascending: true }).order('id', { ascending: true }).range(from, from + PAGE - 1)
    if (error) return { ok: false, error }
    rows.push(...(data || []))
    if (!data || data.length < PAGE) return { ok: true, rows }
  }
}

async function readForConversations(ids, build) {
  const rows = []
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const page = await readAll(() => build(ids.slice(i, i + ID_CHUNK)))
    if (!page.ok) return page
    rows.push(...page.rows)
  }
  return { ok: true, rows }
}

/**
 * GET /api/cron/mia-unanswered — MIAFIRST.1, every five minutes.
 *
 * The WhatsApp webhook answers Meta once a message is saved and does the rest
 * (Mia's turn, the staff push) after the response. This check finds a saved
 * customer message that work never dealt with (the rule and its reasons:
 * src/lib/agent/unanswered.js) and
 *   1. runs that work again, once, having first written an `unanswered_retry`
 *      record so it can never be a third time; then, if the second try leaves
 *      no record either,
 *   2. puts the thread in the staff hand-off queue, tells managers, and writes
 *      an `unanswered_alert` record. The customer is sent nothing by this step.
 * A message too old for Mia (15 minutes, the replay's rule) skips step 1. A
 * thread a turn may still hold is left for the next run.
 *
 * WhatsApp only. It reads the last half hour and nothing older, so switching it
 * on does not sweep history.
 *
 * ORDER OF WRITES. Step 1 marks before it tries: without the mark the tries
 * cannot be counted, so a failed mark means no try this run. Step 2 tells
 * staff before it records: a lost record costs a second alert five minutes
 * later, a lost alert would cost the customer their answer.
 *
 * FAILURE. A read that fails answers 500 and does not stamp. One message that
 * could not be marked or handed over is logged and counted in `failed`; the run
 * still stamps (defineCron: one bad row is not a failed run) and the next run
 * finds the message again.
 *
 * Heartbeat row: mig 906, applied right after this code deploys.
 */
export const GET = defineCron({ heartbeat: 'mia-unanswered' }, async ({ db }) => {
  const startedMs = Date.now()
  const sinceIso = new Date(startedMs - UNANSWERED_MAX_AGE_MS).toISOString()

  const inbound = await readAll(() => db.from('whatsapp_messages')
    .select(INBOUND_COLUMNS)
    .eq('direction', 'inbound')
    .gte('created_at', sinceIso))
  if (!inbound.ok) return fail('the inbound read failed', inbound.error)

  // First with nothing after any message: the conversations that COULD need
  // something. On a quiet five minutes that is none, and the run is one read.
  const ids = [...new Set(planUnanswered({ inbound: inbound.rows, nowMs: startedMs }).map((p) => p.conversationId))]
  if (ids.length === 0) return done({ checked: inbound.rows.length })

  const outbound = await readForConversations(ids, (chunk) => db.from('whatsapp_messages')
    .select('id, conversation_id, created_at, source')
    .eq('direction', 'outbound')
    .in('conversation_id', chunk)
    .gte('created_at', sinceIso))
  if (!outbound.ok) return fail('the outbound read failed', outbound.error)

  const decisions = await readForConversations(ids, (chunk) => db.from('agent_decisions')
    .select('id, conversation_id, created_at, reason, meta')
    .in('conversation_id', chunk)
    .gte('created_at', sinceIso))
  if (!decisions.ok) return fail('the decision read failed', decisions.error)

  const plan = planUnanswered({ inbound: inbound.rows, outbound: outbound.rows, decisions: decisions.rows, nowMs: startedMs })
  if (plan.length === 0) return done({ checked: inbound.rows.length })

  const threads = await readForConversations(plan.map((p) => p.conversationId), (chunk) => db.from('whatsapp_conversations')
    .select('id, location_id, contact_id, wa_phone, wa_bsuid, agent_processing_at, studio_resolution, created_at')
    .in('id', chunk))
  if (!threads.ok) return fail('the conversation read failed', threads.error)
  const threadById = new Map(threads.rows.map((t) => [t.id, t]))

  const counts = { checked: inbound.rows.length, retried: 0, alerted: 0, held: 0, failed: 0 }

  // A turn holds its thread with agent_processing_at and re-stamps it between
  // model calls. A fresh stamp means a turn is running now (or died seconds
  // ago): a try made on top of it would only be told in_flight, and use up
  // the one try. Look again in five minutes.
  const turnMayBeAlive = (thread) => {
    const held = Date.parse(thread?.agent_processing_at)
    return Number.isFinite(held) && Date.now() - held < STALE_CLAIM_MS
  }

  // WASTUDIOPICK.1 — a new sender who has not yet answered "which studio?".
  // The webhook keeps Mia quiet until they do, and the thread may still sit
  // at the wrong studio. The check does the same: no try, and no alert for a
  // question that is still open (the picker closes it itself after a second
  // non-answer, and the staff push went out when the message arrived).
  const waitingOnStudioQuestion = (thread) => thread?.studio_resolution?.status === 'asked'

  // MIAGAPS.1 — the alert is a handoff the code made, so it carries its fixed
  // category like every other. The retry mark is not a handoff and has none.
  const recordMeta = (message, reason) => {
    const meta = {
      ...(message.wa_message_id ? { message_id: String(message.wa_message_id).slice(0, 128) } : {}),
      ...(reason === UNANSWERED_ALERT_REASON ? { handoff_category: codeHandoffCategory(reason) } : {}),
    }
    return Object.keys(meta).length ? meta : null
  }
  const record = (thread, message, reason) => db.from('agent_decisions').insert({
    channel: 'whatsapp',
    conversation_id: thread.id,
    contact_id: thread.contact_id || null,
    location_id: thread.location_id,
    decision: 'silent',
    reason,
    meta: recordMeta(message, reason),
  })

  // Staff first: an alert is quick, and nobody should wait for one behind a
  // model call.
  for (const { conversationId, message } of plan.filter((p) => p.action === 'alert')) {
    const thread = threadById.get(conversationId)
    if (!thread?.location_id) { counts.failed += 1; logError(LOG, 'no conversation row for an unanswered message', { conversationId }); continue }
    if (waitingOnStudioQuestion(thread)) continue
    if (turnMayBeAlive(thread)) { counts.held += 1; continue }
    await markUnansweredForStaff(db, { conversationId, locationId: thread.location_id })
    const { error } = await record(thread, message, UNANSWERED_ALERT_REASON)
    if (error) {
      counts.failed += 1
      logError(LOG, 'staff were told, but the record of it was not written; the next run tells them again', { conversationId, error: error.message })
      continue
    }
    counts.alerted += 1
  }

  for (const { conversationId, message } of plan.filter((p) => p.action === 'retry')) {
    if (counts.retried >= MAX_RETRIES_PER_RUN || Date.now() - startedMs > RETRY_BUDGET_MS) { counts.held += 1; continue }
    const thread = threadById.get(conversationId)
    if (!thread?.location_id) { counts.failed += 1; logError(LOG, 'no conversation row for an unanswered message', { conversationId }); continue }
    if (waitingOnStudioQuestion(thread)) continue
    if (turnMayBeAlive(thread)) { counts.held += 1; continue }
    const { error } = await record(thread, message, UNANSWERED_RETRY_REASON)
    if (error) {
      counts.failed += 1
      logError(LOG, 'could not mark the second try, so it was not made; the next run tries', { conversationId, error: error.message })
      continue
    }
    counts.retried += 1
    try {
      await answerSavedInbound(db, {
        conversationId,
        locationId: thread.location_id,
        replyTo: conversationAddress(thread),
        contactId: thread.contact_id || null,
        messageType: message.message_type || 'text',
        body: message.body,
        waMessageId: message.wa_message_id || null,
        voiceNote: message.message_type === 'audio'
          ? { status: message.transcript_status || 'failed', transcript: message.transcript || null }
          : null,
      })
    } catch (err) {
      // Nothing to undo: the next run finds no record after the mark and
      // tells staff.
      logError(LOG, 'the second try threw', { conversationId, err })
    }
  }

  return done(counts)
})

function done(counts) {
  const outcome = { checked: 0, retried: 0, alerted: 0, held: 0, failed: 0, ...counts }
  if (outcome.retried || outcome.alerted || outcome.held || outcome.failed) logInfo(LOG, 'run complete', outcome)
  return { body: { data: outcome }, outcome }
}

function fail(what, err) {
  logError(LOG, `${what}; not stamping`, { error: err?.message || String(err) })
  return { ok: false, body: { error: `mia-unanswered: ${what}` } }
}
