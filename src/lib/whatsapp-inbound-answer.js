// MIAFIRST.1 — what happens to a customer's WhatsApp message once it is saved.
//
// The webhook's handler does two different things with a message. It SAVES it
// and honours what it asks for on its face (the row, the thread, a STOP, a
// Flow, the studio question, the voice transcript). Then it ANSWERS it: Mia's
// turn, the staff push, the greeting. The second part is here, moved out of
// the route as it was, so that three callers run the same code:
//   - the webhook, after it has answered Meta (answerAfterResponse). A turn of
//     Mia's can take minutes; Meta is told "received" in well under a second
//     and no longer waits on a model;
//   - the replay of a message that could not be saved at first (inline);
//   - the five-minute check, for a message whose answer never ran or was cut
//     off (/api/cron/mia-unanswered).
//
// Nothing here throws: every step has its own catch, as it always had.
import { after } from 'next/server'
import { sendPush, sendPushToRolesAtLocation } from '@/lib/push'
import { MANAGER_ROLES } from '@/lib/schemas'
import { maybeAutoReply, markVoiceNoteForStaff, markLateMessageForStaff } from '@/lib/agent/auto-reply'
import { voiceNoteLostItsTurn } from '@/lib/wa-voice/transcribe'
import { logError } from '@/lib/log'

/**
 * Answer one saved inbound message. Never throws.
 *
 * @param {object} db service-role client
 * @param {object} facts
 * @param {string} facts.conversationId
 * @param {string} facts.locationId the thread's studio (after the studio picker)
 * @param {string|null} facts.replyTo where a reply goes: the phone, or the
 *   BSUID of a sender who hides their number (WA-BSUID.2)
 * @param {string|null} [facts.contactId] the contact the thread acts as
 * @param {string} facts.messageType
 * @param {string|null} [facts.body]
 * @param {string|null} [facts.waMessageId] the inbound wamid
 * @param {{ status: string, transcript?: string|null }|null} [facts.voiceNote]
 * @param {string|null} [facts.senderName] the name Meta sent with the message
 * @param {boolean} [facts.awaitingStudio] the studio question was asked and waits
 * @param {boolean} [facts.flowSubmitted] a Flow was booked or queued
 * @param {boolean} [facts.flowReplied] and the customer was acknowledged
 * @param {boolean} [facts.stored] false when the message row was not written
 * @param {boolean} [facts.late] a replayed message saved too long after it was sent
 */
export async function answerSavedInbound(db, {
  conversationId, locationId, replyTo, contactId = null, messageType, body = null, waMessageId = null,
  voiceNote = null, senderName = null,
  awaitingStudio = false, flowSubmitted = false, flowReplied = false, stored = true, late = false,
} = {}) {
  // RADAR-AGENT.0 — run the customer agent FIRST so we know whether it engaged
  // this message, then decide the inbound push. Gated OFF by default
  // (locations.settings.customer_agent) + test-mode allow-list; runs only on
  // text messages and never throws out of the webhook.
  // C2 — request_welcome (a chat opened without typing) must NOT reach the
  // agent: shouldAgentReply would treat it as an unsupported type and send the
  // soft-handoff acknowledgement to someone who hasn't said anything. The
  // open-event gets the instant greeting below instead.
  // MIAKEEP.1 — a parked message saved too long after it was sent goes to a
  // person, not to Mia: her answer would arrive in a conversation the customer
  // has already left. Only a replay is ever "late"; a message Meta delivers
  // late in the ordinary way is answered as before.
  const wantsMia = messageType !== 'request_welcome' && stored && !awaitingStudio && !flowSubmitted
  const lateForMia = late === true
  let agentResult = null
  if (wantsMia && lateForMia) {
    await markLateMessageForStaff(db, { conversationId, locationId })
  }
  if (wantsMia && !lateForMia) {
    try {
      agentResult = await maybeAutoReply(db, {
        conversationId,
        locationId,
        // Where Mia's reply goes: the phone, or the BSUID of a sender who
        // hides their number (WA-BSUID.2).
        senderPhone: replyTo,
        contactId: contactId || null,
        messageType,
        body,
        waMessageId: waMessageId || null,
        ...(voiceNote ? { voiceTranscript: { status: voiceNote.status, text: voiceNote.transcript || null } } : {}),
      })
    } catch (err) {
      console.error('[whatsapp webhook] agent auto-reply failed', err?.message)
    }
  }

  // VOICENOTE.1 — a voice note whose own turn sent nothing because a
  // concurrent message won the turn: a clear one the missed-inbound rerun
  // cannot catch (it is older than that text), or one Mia could not answer
  // whose hand-off would have cut off the other turn's reply. Staff get it in
  // the Agent hand-off queue with no customer message and Mia left on.
  if (voiceNote) {
    try {
      if (voiceNoteLostItsTurn(voiceNote.status, agentResult)) await markVoiceNoteForStaff(db, { conversationId, locationId })
    } catch (err) {
      logError('wa-webhook', 'voice note staff hand-off threw', { conversationId, err: err?.message || String(err) })
    }
  }

  // Push notification fan-out for inbound WhatsApp.
  //   - If the conversation is assigned to a specific user, push to them.
  //   - Otherwise push to owners + managers + head coaches at the location.
  // Per-user opt-in is gated by permissions.mobile.notify_whatsapp inside
  // sendPush(). Best-effort — never throw out of the webhook handler.
  // AGENT-ACTIVITY.1 — when the agent engaged (replied or handed off) it emits
  // its own debounced "chatting with Mia" ping to inbox staff, so SKIP this
  // generic per-message manager push to avoid double-notifying.
  const agentEngaged = agentResult?.handled === true &&
    ['reply', 'handoff', 'soft_handoff'].includes(agentResult.action)

  // MIAKEEP.1 — a late replayed message already raised the hand-off alert.
  const lateAlerted = wantsMia && lateForMia
  if (!agentEngaged && !flowReplied && !lateAlerted) {
    try {
      const { data: conv } = await db.from('whatsapp_conversations')
        // SELECTCOLS.1 — wa_profile_name is a column on whatsapp_conversations,
        // NOT on contacts; naming it inside the contacts embed 400'd the whole
        // select, so `conv` was always null and every manager push fell back to
        // the webhook's own senderName.
        .select('assigned_to, location_id, wa_profile_name, contacts!contact_id(name, first_name)')
        .eq('id', conversationId)
        .single()
      const senderLabel = conv?.contacts?.name
        || conv?.contacts?.first_name
        || conv?.wa_profile_name
        || senderName
        || 'a contact'
      const preview = voiceNote?.transcript
        ? `Voice note: ${voiceNote.transcript}`.substring(0, 140)
        : (body?.substring(0, 140) || `[${messageType}]`)
      const payload = {
        title: `WhatsApp · ${senderLabel}`,
        body: preview,
        category: 'whatsapp',
        data: {
          type: 'whatsapp_inbound',
          conversation_id: conversationId,
        },
      }
      if (conv?.assigned_to) {
        await sendPush([conv.assigned_to], payload, { locationId: conv.location_id })
      } else if (conv?.location_id) {
        await sendPushToRolesAtLocation(
          conv.location_id,
          MANAGER_ROLES,
          payload
        )
      }
    } catch (err) {
      console.error('[whatsapp webhook] push failed', err)
    }
  }

  // C2 — first-touch chat open (no typed message): greet instantly instead of
  // letting the agent treat it as an unsupported type.
  if (messageType === 'request_welcome' && !awaitingStudio && !lateForMia) {
    try {
      const { maybeSendWelcomeGreeting } = await import('@/lib/agent/welcome-greeting')
      await maybeSendWelcomeGreeting(db, { conversationId, locationId, senderPhone: replyTo, contactId: contactId || null })
    } catch (err) {
      console.error('[whatsapp webhook] welcome greeting failed', err?.message)
    }
  }
}

/**
 * Run the answers a webhook delivery collected, in the order the messages
 * arrived, once the response has gone. On Vercel a function can be frozen
 * when it responds, so a floating promise might never finish; after() keeps
 * it alive up to the route's maxDuration. Outside a request scope (a test)
 * after() throws and the answers run here instead, before the caller returns.
 *
 * One answer failing does not stop the next. An answer that never runs, or is
 * cut off, is found by the five-minute check.
 *
 * @param {Array<() => Promise<unknown>>} answers
 * @returns {Promise<void>|undefined} a promise only when the answers ran inline
 */
export function answerAfterResponse(answers) {
  const list = (Array.isArray(answers) ? answers : []).filter((fn) => typeof fn === 'function')
  if (list.length === 0) return undefined
  const run = async () => {
    for (const answer of list) {
      try {
        await answer()
      } catch (err) {
        logError('wa-webhook', 'answering a saved message threw; the five-minute check will find it', { err })
      }
    }
  }
  try {
    after(run)
    return undefined
  } catch {
    return run()
  }
}
