// /api/contacts/[id]/cancellation-form — staff sends a member the link to
// the membership cancellation form (CANCEL-FORM.4).
//
// GET  → what the send modal needs: the latest issued link (sent / opened /
//        submitted state), which channels can carry it right now, and a
//        rendered preview of the operator's copy.
// POST { channel: 'email' | 'whatsapp', message? }
//      → mints a single-use link (lib/cancellation-form/links), delivers it,
//        logs the send, returns { linkId, channel, expiresAt }.
//
// Authorization: session + the CHANNEL permission the existing 1:1 send
// routes use (web `email`/`whatsapp` or the mobile toggles) + the contact's
// location (assertLocationAccessOr404, the IDOR guard).
//
// Deliberately NOT gated on marketing consent. /api/contacts/[id]/email
// refuses anyone off the location's marketing list, which is right for an
// ad-hoc note; a cancellation form is a SERVICE message the member asked for
// (Meta's and Postmark's transactional posture), so this route checks only
// hard reputation (bounced / complained) and the presence of an address.
//
// WhatsApp: inside the 24h window the link goes as a cta_url button (no
// template needed). Outside it, an approved UTILITY template with a dynamic
// URL button is required (settings cancellation_form.whatsapp_template_name)
// — and its URL must be rooted on OUR form host, or the token would be
// handed to another origin. Without a usable template the route answers 409
// { window_expired, needs_template } so the modal can offer email instead.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createServerClient } from '@/lib/supabase'
import { getCurrentUser, assertLocationAccessOr404 } from '@/lib/auth'
import {
  hasPermissionAtAnyLocation, hasPermissionForLocation,
  hasMobilePermissionAtAnyLocation, hasMobilePermissionForLocation,
} from '@/lib/permissions'
import { validateBody } from '@/lib/validate'
import { resolveCustomerBaseUrl } from '@/lib/tenant-host'
import { sendTransactionalEmail } from '@/lib/postmark'
import { sendCtaUrlMessage, sendTemplateMessage, isWindowOpen, buildTemplateComponents, renderTemplateBody, getOrCreateConversation } from '@/lib/whatsapp'
import { URL_BUTTON_MAPPING_KEY } from '@/lib/whatsapp-template-buttons'
import { contactWaPhone, loadSendConversation } from '@/lib/whatsapp-conversations'
import { ownNumberOrRefusal } from '@/lib/whatsapp-own-number'
import { pickTemplateConfig } from '@/lib/whatsapp-config'
import { whatsappErrorStatus } from '@/lib/whatsapp-number-missing'
import { manualTakeoverPatch } from '@/lib/agent/core'
import { issueLink, revokeLink, latestLinkForContact } from '@/lib/cancellation-form/links'
import { resolveCancellationFormCopy } from '@/lib/cancellation-form/copy'
import { resolveAgentSettings } from '@/lib/agent/settings-resolve'
import { linkVars, renderLinkTexts, buildLinkEmailHtml, templateUrlPrefixOk } from '@/lib/cancellation-form/deliver'

export const runtime = 'nodejs'

const SendSchema = z.object({
  channel: z.enum(['email', 'whatsapp']),
  message: z.string().max(2000).optional(),
})

const BLOCKED_EMAIL_STATUSES = ['bounced', 'complained']
const CONTACT_COLUMNS = 'id, name, first_name, email, email_status, phone, wa_phone, location_id, glofox_membership_plan'

// ROLESWEEP.1c — the channel is judged AT the contact's location (web OR
// mobile toggle there), never at the caller's active studio.
function channelPermitted(user, locationId, channel) {
  return hasPermissionForLocation(user, locationId, channel) || hasMobilePermissionForLocation(user, locationId, channel)
}

// Coarse pre-check only: the caller holds the channel (web or mobile) at SOME
// location. The real decision is channelPermitted at the contact's location.
function channelPermittedAnywhere(user, channel) {
  return hasPermissionAtAnyLocation(user, channel) || hasMobilePermissionAtAnyLocation(user, channel)
}

async function loadContext(db, contactId) {
  const { data: contact, error } = await db.from('contacts').select(CONTACT_COLUMNS).eq('id', contactId).single()
  if (error || !contact) return { contact: null }
  // MIAORG.1 — the form copy from the studio's RESOLVED Mia settings
  // (cancellation_form is studio-only, so it is the studio's own). Unreadable =
  // every code default, as before.
  const resolved = await resolveAgentSettings(db, contact.location_id)
  const copy = resolveCancellationFormCopy(resolved.ok ? resolved.settings.cancellation_form : null)
  return { contact, locationName: (resolved.ok && resolved.location.name) || '', copy }
}

// W1.L3b — the per-location `public_base_url` override stays first; else the
// form link lands on the CONTACT LOCATION's tenant host. An approved WhatsApp
// template's URL button must carry the same base (templateUrlPrefixOk), so a
// studio whose template was approved on another host pins `public_base_url`.
// Called only AFTER the location and channel gates: a refused caller must not
// cost a tenant-host lookup (tests/role-sweep/contact-messaging.test.js).
async function resolveFormBaseUrl(db, ctx) {
  return ctx.copy.public_base_url || await resolveCustomerBaseUrl(db, ctx.contact.location_id)
}

async function loadTemplate(db, locationId, name) {
  if (!name) return null
  const { data: rows } = await db.from('whatsapp_templates')
    .select('name, language, category, status, components, header_media_url, business_account_id')
    .eq('location_id', locationId)
    .eq('name', name)
    .order('created_at', { ascending: false })
    .limit(1)
  return rows?.[0] || null
}

function templateUsable(template, baseUrl) {
  if (!template) return false
  if (String(template.status || '').toUpperCase() !== 'APPROVED') return false
  if (String(template.category || '').toUpperCase() !== 'UTILITY') return false
  return templateUrlPrefixOk(template, baseUrl)
}

export async function GET(request, props) {
  const { id: contactId } = await props.params
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
  if (!channelPermittedAnywhere(user, 'email') && !channelPermittedAnywhere(user, 'whatsapp')) {
    return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 })
  }
  const db = createServerClient()
  const ctx = await loadContext(db, contactId)
  if (!ctx.contact) return NextResponse.json({ success: false, error: 'Contact not found' }, { status: 404 })
  const guard = assertLocationAccessOr404(user, ctx.contact.location_id)
  if (guard) return guard
  // ROLESWEEP.1c — email OR whatsapp judged at the contact's location.
  if (!channelPermitted(user, ctx.contact.location_id, 'email') && !channelPermitted(user, ctx.contact.location_id, 'whatsapp')) {
    return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 })
  }
  const { contact, locationName, copy } = ctx
  const baseUrl = await resolveFormBaseUrl(db, ctx)

  const [latest, template] = await Promise.all([
    latestLinkForContact(db, contact.id),
    loadTemplate(db, contact.location_id, copy.whatsapp_template_name),
  ])
  // Window state without creating a conversation: read the newest thread at
  // the contact's HOME studio, the one the POST sends on (WAORGNUMBER.4, R3).
  const { data: convs } = await db.from('whatsapp_conversations')
    .select('id, window_expires_at')
    .eq('contact_id', contact.id)
    .eq('location_id', contact.location_id)
    .order('last_message_at', { ascending: false, nullsFirst: false })
    .limit(1)
  const conversation = convs?.[0] || null

  const emailOk = !!contact.email && !BLOCKED_EMAIL_STATUSES.includes(contact.email_status || '')
  const hasPhone = !!(contact.wa_phone || contact.phone)
  const windowOpen = !!conversation && isWindowOpen(conversation)
  const templateReady = templateUsable(template, baseUrl)
  const texts = renderLinkTexts(copy, linkVars({ contact, locationName, url: '{link}' }))

  return NextResponse.json({
    success: true,
    data: {
      latest,
      can: {
        email: emailOk && channelPermitted(user, contact.location_id, 'email'),
        whatsapp: hasPhone && channelPermitted(user, contact.location_id, 'whatsapp') && (windowOpen || templateReady),
        whatsapp_window_open: windowOpen,
        whatsapp_template_ready: templateReady,
        has_phone: hasPhone,
        has_email: !!contact.email,
        email_blocked: !!contact.email && !emailOk,
      },
      preview: {
        email_subject: texts.emailSubject,
        email_body: texts.emailBody,
        whatsapp_text: texts.whatsappText,
        whatsapp_button_text: texts.whatsappButtonText,
      },
    },
  })
}

export async function POST(request, props) {
  const { id: contactId } = await props.params
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })

  const v = await validateBody(request, SendSchema)
  if (!v.ok) return v.response
  const { channel, message } = v.data

  const db = createServerClient()
  const ctx = await loadContext(db, contactId)
  if (!ctx.contact) return NextResponse.json({ success: false, error: 'Contact not found' }, { status: 404 })
  const guard = assertLocationAccessOr404(user, ctx.contact.location_id)
  if (guard) return guard
  // ROLESWEEP.1c — the channel is judged at the contact's location.
  if (!channelPermitted(user, ctx.contact.location_id, channel)) {
    return NextResponse.json({ success: false, error: `Forbidden — ${channel} not enabled at this location for your role` }, { status: 403 })
  }
  const { contact, locationName, copy } = ctx
  const baseUrl = await resolveFormBaseUrl(db, ctx)

  // ── Pre-flight per channel (before a link is minted) ─────────────────
  let conversation = null
  let waPhone = null
  let template = null
  // WACONFIGFALLBACK.1 — the number checked below; the WhatsApp send uses it.
  let numberConfig = null
  if (channel === 'email') {
    if (!contact.email) return NextResponse.json({ success: false, error: 'Contact has no email address on file' }, { status: 400 })
    if (BLOCKED_EMAIL_STATUSES.includes(contact.email_status || '')) {
      return NextResponse.json({ success: false, error: `Cannot send — this address has ${contact.email_status}.` }, { status: 400 })
    }
  } else {
    if (!contact.wa_phone && !contact.phone) {
      return NextResponse.json({ success: false, error: 'Contact has no phone number on file' }, { status: 400 })
    }
    // WACONFIGFALLBACK.1 — the contact's location must have a WhatsApp number
    // of its own before a thread is opened or a link minted: the send used to
    // go out on the global env number (another studio's). 409 / 500. The
    // send carries this checked config: one lookup, no check-then-send gap.
    const own = await ownNumberOrRefusal(contact.location_id, 'cancel-form-send')
    if (!own.ok) return NextResponse.json({ success: false, error: own.error }, { status: own.status })
    numberConfig = own.config
    // WAORGNUMBER.4 (R3) — the contact's HOME studio's thread, as the composer.
    waPhone = contactWaPhone(contact)
    const opened = await loadSendConversation(db,
      await getOrCreateConversation(db, { ...contact, wa_phone: waPhone }, contact.location_id))
    if (!opened.ok) return NextResponse.json({ success: false, error: opened.error }, { status: opened.status })
    conversation = opened.conversation
    if (!isWindowOpen(conversation)) {
      template = await loadTemplate(db, contact.location_id, copy.whatsapp_template_name)
      if (!templateUsable(template, baseUrl)) {
        return NextResponse.json({
          success: false,
          error: 'The 24-hour WhatsApp window has closed and no approved cancellation-form template is set up for this host. Send it by email, or configure the template under Settings → Customer agent.',
          window_expired: true,
          needs_template: true,
        }, { status: 409 })
      }
    }
  }

  // ── Mint the link ────────────────────────────────────────────────────
  const issued = await issueLink(db, {
    contactId: contact.id,
    locationId: contact.location_id,
    issuedBy: user.id,
    channel,
    conversationId: conversation?.id || null,
    baseUrl,
  })
  if (!issued.ok) return NextResponse.json({ success: false, error: issued.error }, { status: 500 })

  const texts = renderLinkTexts(copy, linkVars({ contact, locationName, url: issued.url }), { message })

  // ── Deliver ──────────────────────────────────────────────────────────
  let logNote = texts.emailBody
  try {
    if (channel === 'email') {
      await sendTransactionalEmail({
        to: contact.email,
        subject: texts.emailSubject,
        htmlBody: buildLinkEmailHtml(texts.emailBody, issued.url, { buttonText: texts.whatsappButtonText }),
        contactId: contact.id,
        locationId: contact.location_id,
        tag: 'cancellation_form',
      })
    } else {
      let result
      let messageType
      let body
      let templateName = null
      if (!template) {
        result = await sendCtaUrlMessage(waPhone, { bodyText: texts.whatsappText, buttonText: texts.whatsappButtonText, url: issued.url }, { config: numberConfig })
        messageType = 'interactive'
        body = `${texts.whatsappText}\n${issued.url}`
      } else {
        // The token rides the dynamic URL button; resolveContactField falls
        // through to the literal because 'TOKEN' is not a contact field.
        const components = buildTemplateComponents(template, contact, { [URL_BUTTON_MAPPING_KEY]: issued.token }, null, { locationId: contact.location_id })
        // WAORGNUMBER.2 (R5) — from a number on the template's own WABA: the
        // checked default when it is on it, else the studio's number on that
        // WABA (none → WhatsAppNumberMissingError → the link is revoked, 409).
        const held = pickTemplateConfig(null, numberConfig, template.business_account_id || null)
        result = await sendTemplateMessage(waPhone, template.name, template.language || 'en', components,
          held ? { config: held } : { locationId: contact.location_id, businessAccountId: template.business_account_id })
        messageType = 'template'
        templateName = template.name
        body = renderTemplateBody(template, contact, {}, { locationId: contact.location_id }) || `[Template: ${template.name}]`
      }
      logNote = body
      const nowIso = new Date().toISOString()
      const { error: msgErr } = await db.from('whatsapp_messages').insert({
        conversation_id: conversation.id,
        contact_id: contact.id,
        location_id: contact.location_id,
        wa_message_id: result.messageId,
        direction: 'outbound',
        message_type: messageType,
        body,
        template_name: templateName,
        status: 'sent',
        sent_by: user.id,
        sent_at: nowIso,
      })
      if (msgErr) console.error(`[cancel-form] whatsapp_messages insert failed: ${msgErr.message}`)
      // A staff send is a human take-over: pause Mia in this thread (same as
      // the composer and the inbox).
      const { error: convErr } = await db.from('whatsapp_conversations').update({
        last_message_at: nowIso,
        last_message_direction: 'outbound',
        last_message_preview: body.substring(0, 100),
        ...manualTakeoverPatch(conversation.agent_handed_off_at),
        // INBOXFOLLOW.2 — a person has acted, so the thread leaves "Mia needs help" (not a thread reply: no follow-up ladder).
        handoff_requested_at: null,
        // WAITFLAG.1 — and the customer is no longer waiting on anyone.
        customer_waiting_since: null,
      }).eq('id', conversation.id).select('id')
      if (convErr) console.error(`[cancel-form] conversation update failed: ${convErr.message}`)
    }
  } catch (e) {
    await revokeLink(db, issued.linkId, e?.message || 'send failed')
    return NextResponse.json({ success: false, error: e?.message || 'Failed to send the form link' }, { status: whatsappErrorStatus(e, 502) })
  }

  // Timeline activity — best-effort, the link is already delivered.
  const { error: actErr } = await db.from('activities').insert({
    contact_id: contact.id,
    location_id: contact.location_id,
    type: 'cancellation_form_sent',
    subject: `Cancellation form sent by ${channel === 'email' ? 'email' : 'WhatsApp'}`,
    note: logNote,
    created_by: user.id,
  })
  if (actErr) console.warn(`[cancel-form] activity insert failed: ${actErr.message}`)

  return NextResponse.json({ success: true, data: { linkId: issued.linkId, channel, expiresAt: issued.expiresAt } })
}
