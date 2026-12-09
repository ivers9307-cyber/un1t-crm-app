// whatsapp-inbound-keep.js — MIAKEEP.1.
//
// An inbound WhatsApp message that could not be saved is kept and tried again,
// never dropped. Before this, the webhook marked the message as seen, failed
// to save it, logged the failure and answered Meta 200: nothing resent it and
// nobody was told.
//
// The path now:
//   1. The webhook releases the "seen" mark (so a redelivery is processed) and
//      parks the message in webhook_dead_letter under WHATSAPP_INBOUND_PROVIDER.
//   2. The replay worker and the five-minute replay sweep hand it back to the
//      webhook's own handler (replayWhatsappInbound, in the webhook module).
//      A message already saved is not saved twice.
//   3. A message that is too old by the time it is saved goes to a person, not
//      to Mia: a reply that arrives a quarter of an hour late answers a
//      conversation the customer has already left.
//   4. When replay gives up, managers at the studio are told.
//   5. If the message could not even be parked, the webhook answers Meta
//      non-2xx so Meta sends the delivery again.
//
// The parked payload holds the customer's message and number, as every other
// parked webhook payload does. It is read only by the service role.

import { releaseWebhookEvent, WEBHOOK_PROVIDERS } from '@/lib/webhook-events'
import { deadLetterWebhook } from '@/lib/webhook-dead-letter'
import { sendPushToRolesAtLocation } from '@/lib/push'
import { MANAGER_ROLES } from '@/lib/schemas'
import { AGENT_HANDOFF_PUSH_CATEGORY } from '@/lib/agent/core'
import { logError } from '@/lib/log'

/** The webhook_dead_letter provider for an inbound message that was not saved. */
export const WHATSAPP_INBOUND_PROVIDER = 'whatsapp_inbound'

/** A replayed message older than this is handed to a person, not to Mia. */
export const REPLAY_AGENT_MAX_AGE_MS = 15 * 60_000

/** The dedupe key the webhook claims for one inbound message. */
export function inboundEventId(messageId) {
  return `msg:${messageId}`
}

/**
 * True when a message being replayed was sent too long ago for Mia to answer.
 * A message with no readable send time is treated as late: a person looks.
 */
export function tooLateForAgent(sentAt, nowMs = Date.now()) {
  const sentMs = sentAt instanceof Date ? sentAt.getTime() : new Date(sentAt).getTime()
  if (!Number.isFinite(sentMs)) return true
  return nowMs - sentMs > REPLAY_AGENT_MAX_AGE_MS
}

/**
 * Keep an inbound message the handler could not save. Releases the dedupe
 * claim, then parks the message for replay. Never throws.
 *
 * @returns {Promise<boolean>} true when the message is parked. False means it
 *   is held nowhere: the caller must ask Meta to send the delivery again.
 */
export async function keepUnsavedInbound(db, { message, contacts = null, locationId, numberId = null, reason }) {
  if (message?.id) {
    await releaseWebhookEvent({
      db, provider: WEBHOOK_PROVIDERS.WHATSAPP, eventId: inboundEventId(message.id),
    })
  }
  const kept = await deadLetterWebhook(db, {
    provider: WHATSAPP_INBOUND_PROVIDER,
    eventType: 'inbound_message',
    payload: { message, contacts: contacts || null, locationId, numberId },
    error: reason,
    locationId,
  })
  if (!kept?.id) {
    logError('wa-webhook', 'an unsaved inbound message could not be parked; asking Meta to send it again', {
      waMessageId: message?.id || null, locationId,
    })
    return false
  }
  return true
}

/**
 * Replay gave up on a parked inbound message: tell the studio's managers.
 * The alert names no customer and quotes no message. Never throws.
 */
export async function alertInboundGivenUp(payload) {
  const locationId = payload?.locationId
  logError('wa-webhook', 'replay gave up on an unsaved inbound message', {
    waMessageId: payload?.message?.id || null, locationId: locationId || null,
  })
  if (!locationId) return
  try {
    await sendPushToRolesAtLocation(locationId, MANAGER_ROLES, {
      title: 'WhatsApp · a message could not be saved',
      body: 'A customer message arrived but could not be saved after several tries, so it is not in the inbox. An owner can read it under Admin, Webhook dead letter.',
      category: AGENT_HANDOFF_PUSH_CATEGORY,
      // No conversation to open: the phone lands on the WhatsApp tab.
      data: { type: 'whatsapp_agent_handoff' },
    })
  } catch (err) {
    logError('wa-webhook', 'the alert for an unsaved inbound message failed', { locationId, err })
  }
}
