// C2 — instant greeting when a user opens the chat without typing
// (messages[0].type === 'request_welcome', typically a click-to-WhatsApp ad
// lead). No Claude call — a configured (operator-editable) text greeting,
// gated by the same customer_agent switches as the auto-reply so a disabled
// or test-mode agent never greets strangers.
import { sendTextMessage } from '@/lib/whatsapp'
import { stampAutomatedSend } from '@/lib/inbox-automated-send'
import { getLocationBranding } from '@/lib/location-branding'
import { phoneMatchesAllowlist, isWithinQuietHours, stripEmDashes, resolveAgentGate, AGENT_MESSAGE_SOURCE } from './core'
import { defaultWelcomeGreeting } from './default-copy'
import { DEFAULTS } from './settings-contract'
import { resolveAgentSettings } from './settings-resolve'
import { zoneOfLocation, DEFAULT_TZ } from '@/lib/location-time'

// HUMANIZE.1 — no em dash, no emoji, low-key: this is shipped customer copy on
// the click-to-WhatsApp path, and the deterministic scrub below covers the
// operator's override too. W1.S3 — the default is a function of the agent's
// configured name and the location's brand (default-copy.js), so a second
// gym's greeting never names another gym and the review's "the greeting
// ignores agent_name" is closed.
export { defaultWelcomeGreeting }

// Pure gate: mirrors shouldAgentReply's on-duty rules (enabled/test allowlist/
// quiet hours) without the per-conversation state (a request_welcome thread is
// brand new by definition). TZ.5 — `zone` is the location's (quiet hours with
// no stored tz are read on the studio's own clock).
export function shouldSendWelcome({ settings, senderPhone, now = new Date(), zone = DEFAULT_TZ }) {
  const s = settings || {}
  // Shared combine (core.resolveAgentGate) so this gate can't drift from
  // shouldAgentReply — enabled+test_mode is live for everyone on both.
  const { enabled, testMode } = resolveAgentGate(s)
  if (!enabled && !testMode) return { send: false, reason: 'disabled' }
  if (!enabled && testMode && !phoneMatchesAllowlist(senderPhone, s.test_phones)) {
    return { send: false, reason: 'not_in_test_allowlist' }
  }
  if (isWithinQuietHours(now, s.quiet_hours, zone)) return { send: false, reason: 'quiet_hours' }
  return { send: true }
}

/** Send the greeting + log it to the thread. Best-effort; never throws. */
export async function maybeSendWelcomeGreeting(db, { conversationId, locationId, senderPhone, contactId }) {
  try {
    if (!conversationId || !locationId || !senderPhone) return { sent: false, reason: 'missing_context' }
    // MIAORG.1 — DEFAULTS <- org <- studio (resolveAgentSettings; the on/off
    // switches are the studio's own). A failed studio read is no settings, so
    // the gate answers 'disabled', as it always did.
    const resolved = await resolveAgentSettings(db, locationId)
    const settings = resolved.ok ? resolved.settings : null
    // TZ.5 — the zone rides the row already read (no second query).
    const gate = shouldSendWelcome({ settings, senderPhone, zone: zoneOfLocation({ id: locationId, timezone: resolved.ok ? resolved.location.timezone : null }) })
    if (!gate.send) return { sent: false, reason: gate.reason }

    // Idempotency: greet a thread once — skip if ANY outbound already exists.
    const { count } = await db.from('whatsapp_messages')
      .select('id', { count: 'exact', head: true })
      .eq('conversation_id', conversationId)
      .eq('direction', 'outbound')
    if ((count || 0) > 0) return { sent: false, reason: 'already_greeted' }

    // Scrubbed like every other agent message (core.js parseAgentResponse) so
    // an operator-typed greeting can't ship an em dash either. The brand is
    // resolved only when the code default is what will be sent.
    let text = (settings?.welcome_greeting || '').trim()
    if (!text) {
      const { companyName } = await getLocationBranding(db, locationId)
      // A blob saved without a name sends the same text the editor shows as
      // the default (the contract names the agent on every save).
      text = defaultWelcomeGreeting({ agentName: settings?.agent_name || DEFAULTS.agent_name, brand: companyName })
    }
    text = stripEmDashes(text)
    // WAREPLYNUMBER.1 (C86) — from the number the chat was opened on.
    const result = await sendTextMessage(senderPhone, text, { locationId, replyInConversation: conversationId })
    await db.from('whatsapp_messages').insert({
      conversation_id: conversationId,
      contact_id: contactId || null,
      location_id: locationId,
      wa_message_id: result.messageId,
      direction: 'outbound',
      message_type: 'text',
      body: text,
      status: 'sent',
      source: AGENT_MESSAGE_SOURCE,
      sent_at: new Date().toISOString(),
    })
    // WAITFLAG.1 — the greeting is the thread's last message (an opened chat
    // is not one), unless a customer is already waiting there.
    await stampAutomatedSend(db, { conversationId, text })
    return { sent: true }
  } catch (e) {
    console.error('[wa-welcome] greeting failed:', e?.message)
    return { sent: false, reason: 'exception' }
  }
}
