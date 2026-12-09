// POST /api/contacts/[id]/whatsapp — contact-scoped WhatsApp send.
//
// CONTACT-COMPOSER.1 — backs the unified "Message this customer"
// composer on the contact profile. One call: get-or-create the
// contact's whatsapp_conversation, send, and log.
//
// Body is exactly one of:
//   { text }          — free text. Only delivers inside the open 24h
//                       customer-service window; 409 (window_expired)
//                       if the window has closed.
//   { template_name } — an approved WhatsApp UTILITY template, which
//                       delivers regardless of the window. A single
//                       body variable (if any) is filled with the
//                       contact's first name.
//
// Optional `location_id` (CARDLENS.5): the studio to send for, one where the
// person has a contact_studios row; omitted = the contact's primary studio.
//
// Authorization: the 'whatsapp' permission + membership of that studio
// (assertLocationAccess — same IDOR guard the SMS surface uses).
//
// Side effects on success: a whatsapp_messages row, the conversation's
// last-message fields refreshed, and a 'whatsapp_sent' activity on the
// contact timeline (mirrors the ad-hoc SMS surface).

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createServerClient } from '@/lib/supabase'
import { assertLocationAccessOr404 } from '@/lib/auth'
import { withAuth } from '@/lib/with-auth'
import { logError } from '@/lib/log'
import {
  hasPermissionAtAnyLocation, hasPermissionForLocation,
  hasMobilePermissionAtAnyLocation, hasMobilePermissionForLocation,
} from '@/lib/permissions'
import { validateBody } from '@/lib/validate'
import { sendTextMessage, sendTemplateMessage, isWindowOpen, headerComponentFor, getOrCreateConversation } from '@/lib/whatsapp'
import {
  extractTemplateBody,
  isSendableUtilityTemplate,
  buildBodyComponents,
} from '@/lib/radar-outreach'
import { manualTakeoverPatch } from '@/lib/agent/core'
import { contactWaPhone, loadSendConversation } from '@/lib/whatsapp-conversations'
import { ownNumberOrRefusal } from '@/lib/whatsapp-own-number'
import { getConversationNumberConfig, pickReplyConfig, pickTemplateConfig } from '@/lib/whatsapp-config'
import { whatsappErrorStatus } from '@/lib/whatsapp-number-missing'
import { uuidLike } from '@/lib/schemas'
import { resolveRouteStudio } from '@/lib/contact-acting-studio'

export const runtime = 'nodejs'

const SendSchema = z.object({
  // CARDLENS.5 — the acting studio; omitted = the contact's primary studio.
  location_id: uuidLike.optional(),
  text: z.string().min(1).max(4096).optional(),
  template_name: z.string().min(1).max(200).optional(),
}).refine((d) => Boolean(d.text) !== Boolean(d.template_name), {
  message: 'Provide exactly one of text or template_name',
})

// sendTemplateMessage puts Meta's numeric code on its error, " (Meta code
// 132000)", for the operator; only those digits are repeated (ROUTEWRAP.R13).
const metaCodeSuffix = (err) => {
  const m = /\(Meta code (\d+(?:\/\d+)?)\)/.exec(String(err?.message || ''))
  return m ? ` (Meta code ${m[1]})` : ''
}

function firstNameOf(contact) {
  if (contact?.first_name && String(contact.first_name).trim()) {
    return String(contact.first_name).trim()
  }
  return String(contact?.name || '').trim().split(/\s+/)[0] || 'there'
}

// ROUTEWRAP.R13 — withAuth only signs the caller in; the gates below are unchanged.
export const POST = withAuth({ permission: null, location: false }, async ({ user, request, params }) => {
  // Web sidebar `whatsapp` OR the `.mobile.whatsapp` toggle — the
  // composer ships on both the web contact profile and the iOS app.
  // ROLESWEEP.1c — coarse pre-check; judged at the contact's location below.
  if (!hasPermissionAtAnyLocation(user, 'whatsapp') && !hasMobilePermissionAtAnyLocation(user, 'whatsapp')) {
    return NextResponse.json({ success: false, error: 'Forbidden — WhatsApp not enabled at this location for your role' }, { status: 403 })
  }

  const validation = await validateBody(request, SendSchema)
  if (!validation.ok) return validation.response
  const { text, template_name, location_id: requestedStudio } = validation.data

  const { id: contactId } = params
  const db = createServerClient()

  const { data: contact, error: contactErr } = await db
    .from('contacts')
    .select('id, name, first_name, phone, wa_phone, location_id')
    .eq('id', contactId)
    .single()
  if (contactErr || !contact) {
    return NextResponse.json({ success: false, error: 'Contact not found' }, { status: 404 })
  }

  // CARDLENS.5 — the studio this send is FOR: the body's location_id when the
  // person has a contact_studios row there and the caller belongs to it (404
  // otherwise, 503 on a failed read), else the primary as before. Every check,
  // number, thread, template and log below is judged at that studio.
  const studio = await resolveRouteStudio(db, user, contact, requestedStudio)
  if (studio.response) return studio.response
  const studioId = studio.locationId

  // IDOR guard — caller must be assigned to the studio.
  const guard = assertLocationAccessOr404(user, studioId)
  if (guard) return guard
  // ROLESWEEP.1c — web OR mobile `whatsapp` judged at the contact's location.
  if (!hasPermissionForLocation(user, studioId, 'whatsapp') && !hasMobilePermissionForLocation(user, studioId, 'whatsapp')) {
    return NextResponse.json({ success: false, error: 'Forbidden — WhatsApp not enabled at this location for your role' }, { status: 403 })
  }

  // WACONFIGFALLBACK.1 — the contact's location must have a WhatsApp number of
  // its own BEFORE a thread is opened: the send used to go out on the global
  // env number (another studio's), and refusing only at the send would leave
  // an empty thread in this location's inbox. 409 no number / 500 lookup.
  // The send below uses this checked config ({ config }), so there is one
  // lookup and no gap in which a different number could be resolved.
  const own = await ownNumberOrRefusal(studioId, 'contact-whatsapp-send')
  if (!own.ok) return NextResponse.json({ success: false, error: own.error }, { status: own.status })

  // WAORGNUMBER.4 (R3) — the composer sends for ONE studio (the primary, or
  // the acting studio since CARDLENS.5), so its thread files there
  // (getOrCreateConversation at studioId), never on the contact's most recent
  // thread at another studio, which could
  // pair that studio's thread with this studio's number. The cancellation-form
  // send opens the same thread (CANCEL-FORM.4).
  const waPhone = contactWaPhone(contact)
  if (!waPhone) return NextResponse.json({ success: false, error: 'Contact has no phone number on file' }, { status: 400 })
  const opened = await loadSendConversation(db,
    await getOrCreateConversation(db, { ...contact, wa_phone: waPhone }, studioId))
  if (!opened.ok) {
    return NextResponse.json({ success: false, error: opened.error }, { status: opened.status })
  }
  const { conversation } = opened
  // WAREPLYNUMBER.1 (C86) — a reply into this thread goes from the number the
  // customer wrote to (stamped by the webhook) while it is active here, like
  // the inbox send; else the checked default. Read by its id: the location is
  // still resolved once (own, above). null on any failed read → the default.
  const threadNumber = await getConversationNumberConfig(studioId, conversation.id)

  // ── Send ────────────────────────────────────────────────────────
  let result
  let messageType
  let messageBody
  let sentTemplateName = null
  try {
    if (text) {
      // Free text only delivers inside the open 24h window.
      if (!isWindowOpen(conversation)) {
        return NextResponse.json({
          success: false,
          error: 'The 24-hour messaging window has closed. Send an approved template to reopen the conversation.',
          window_expired: true,
        }, { status: 409 })
      }
      result = await sendTextMessage(waPhone, text, { config: pickReplyConfig(threadNumber, own.config) })
      messageType = 'text'
      messageBody = text
    } else {
      // Template — re-verify server-side that it's a sendable utility
      // template; never trust the client's pick.
      const { data: rows } = await db
        .from('whatsapp_templates')
        .select('name, language, category, status, components, header_media_url, business_account_id')
        .eq('location_id', studioId)
        .eq('name', template_name)
        .order('created_at', { ascending: false })
        .limit(1)
      const template = rows?.[0]
      if (!template) {
        return NextResponse.json({ success: false, error: 'That template was not found for this location.' }, { status: 404 })
      }
      if (!isSendableUtilityTemplate(template)) {
        return NextResponse.json({ success: false, error: 'That template is not an approved utility template that can be sent.' }, { status: 400 })
      }
      const { varCount } = extractTemplateBody(template.components)
      const components = buildBodyComponents(varCount, firstNameOf(contact))
      // WA-TMPL-SEND.1 — attach the media-header param when the
      // template needs one (stored URL from the template upload).
      const headerComponent = headerComponentFor(template.components, template.header_media_url)
      if (headerComponent) components.unshift(headerComponent)
      // WAORGNUMBER.2 (R5) — from a number on the template's own WABA: the
      // thread's or the checked default when either is on it, else the
      // studio's number on that WABA (none → WhatsAppNumberMissingError → 409).
      const held = pickTemplateConfig(threadNumber, own.config, template.business_account_id || null)
      result = await sendTemplateMessage(
        waPhone, template.name, template.language || 'en', components,
        held ? { config: held } : { locationId: studioId, businessAccountId: template.business_account_id },
      )
      messageType = 'template'
      messageBody = `[Template: ${template.name}]`
      sentTemplateName = template.name
    }
  } catch (e) {
    // WACONFIGFALLBACK.1 — whatsappErrorStatus keeps a typed refusal a 409.
    // Text and most templates carry a checked config, so none is expected
    // there; WAORGNUMBER.2: a template whose WABA neither the thread number
    // nor the checked default is on resolves by location + WABA inside
    // sendTemplateMessage, and refuses (409) when the studio has no number
    // switched on on that WABA.
    // ROUTEWRAP.R13 — a no-number refusal (409) is our own setup message;
    // Meta's error text can carry the customer's number, so it is logged,
    // never answered.
    const status = whatsappErrorStatus(e, 502)
    if (status !== 409) logError('contact-whatsapp-send', 'Meta send failed', { contactId, locationId: studioId, err: e?.message })
    return NextResponse.json({ success: false, error: status === 409 ? e.message : `Failed to send WhatsApp message${metaCodeSuffix(e)}` }, { status })
  }

  // ── Log ─────────────────────────────────────────────────────────
  const nowIso = new Date().toISOString()
  await db.from('whatsapp_messages').insert({
    conversation_id: conversation.id,
    contact_id: contactId,
    location_id: studioId,
    wa_message_id: result.messageId,
    direction: 'outbound',
    message_type: messageType,
    body: messageBody,
    template_name: sentTemplateName,
    status: 'sent',
    // sent_by is UUID REFERENCES profiles(id) (mig 007) — write the session
    // user's id, never their display name. A name string raises
    // `invalid input syntax for type uuid`, which supabase-js returns on the
    // result (not thrown); this insert isn't .error-checked, so the row would
    // be silently dropped. Matches the inbox + radar-outreach send paths.
    sent_by: user.id,
    sent_at: nowIso,
  })
  // Manual operator send = intentional human take-over → pause Mia in this
  // thread (auto re-arms after the cooldown / on resolve). Same as the inbox.
  const { error: convUpdateError } = await db.from('whatsapp_conversations').update({
    last_message_at: nowIso,
    last_message_direction: 'outbound',
    last_message_preview: messageBody?.substring(0, 100),
    ...manualTakeoverPatch(conversation.agent_handed_off_at),
    // INBOXFOLLOW.2 — a person has acted, so the thread leaves "Mia needs help" (not a thread reply: no follow-up ladder).
    handoff_requested_at: null,
    // WAITFLAG.1 — and the customer is no longer waiting on anyone.
    customer_waiting_since: null,
  }).eq('id', conversation.id)
  // The message has gone: a failed bookkeeping write is logged, never the response.
  if (convUpdateError) {
    logError('contact-whatsapp-send', 'conversation update after send failed', {
      contactId, conversationId: conversation.id, locationId: studioId, err: convUpdateError.message,
    })
  }
  // Timeline activity — mirrors the ad-hoc SMS surface so the
  // contact's timeline shows the send. Best-effort: the message is
  // already delivered, so a log failure must not fail the response.
  await db.from('activities').insert({
    contact_id: contactId,
    location_id: studioId,
    type: 'whatsapp_sent',
    subject: 'WhatsApp sent',
    note: messageBody,
    created_by: user.id,
  })

  return NextResponse.json({
    success: true,
    data: { messageId: result.messageId, conversationId: conversation.id },
  })
})
