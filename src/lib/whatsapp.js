import { createServerClient } from './supabase'
import { applyAudienceFilter, applyAudienceFilterAsync, scopedAudienceSource, resolveVirtualIdSets } from './audience-filter'
import { getWhatsAppConfig, getLocationWhatsAppNumberConfig, getLocationNumberForWaba, getConversationReplyConfig, META_API_URL } from './whatsapp-config'
import { isWhatsAppNumberMissing, WhatsAppNumberMissingError } from './whatsapp-number-missing'
import { agentOptionId } from './whatsapp-inbound-tap'
import {
  PER_TICK_MAX, AUTO_PAUSE_CONSECUTIVE_FAILURES,
  rollingHeadroom, selectDripRecipients, dripOutcome,
} from './whatsapp-drip.js'
import { getSendBudget, blastBudgetBlockError, effectiveTickHeadroom } from './whatsapp-budget.js'
import { readSignoffLocation, broadcastSignoffBlock, BlastSignoffRequiredError } from './whatsapp-blast-signoff.js'
import { checkSpend } from './wallet-enforcement.js'
import { sliceBlastChunk } from './whatsapp-schedule.js'
import { getLocationFrequencyCap, isFrequencyCapped, stampMarketingTouch } from './frequency-cap.js'
import { getLocationBranding } from './location-branding'
import { extractNamedVariables } from './whatsapp-template-samples.js'
import { formatMetaError } from './whatsapp-meta-error.js'
import { dynamicUrlButtonIndex, urlButtonSendBlock, URL_BUTTON_MAPPING_KEY, flowButtonComponentFor } from './whatsapp-template-buttons.js'
import { isTypedValue, hasVariableValue } from './whatsapp-variable-values.js'
import { flowTokenFor } from './whatsapp-flow/config.js'
import { bodyVariableSlots, renderSentTemplateBody } from '@shared/wa-template-send'
import { sendPushToRolesAtLocation } from './push'
import { MANAGER_ROLES } from './schemas'
import { splitMessageText, WHATSAPP_TEXT_LIMIT } from './message-split.js'
import { recipientFields } from './whatsapp-address.js'
import { DISPATCHED_STATUSES, countBroadcastSendCounters, broadcastCountersPatch, countOpenClaims } from './whatsapp-broadcast-counters.js'

// WA-MULTI.1 — config is per-location. The resolution helper lives in
// whatsapp-config.js; the META_API_URL + version constants are
// re-exported from there for consistency.
//
// Every public function in this file takes an optional `opts`
// object as its last argument. Supported keys:
//
//   opts.locationId  — resolve credentials from whatsapp_numbers
//                       for this location (its default active row).
//   opts.config      — pre-resolved config object (the caller
//                       already did the lookup, e.g. to send from
//                       a specific non-default number). When set,
//                       locationId is ignored.
//
// WACONFIGFALLBACK.1 — there is no env fallback any more. A location with
// no active number, or a call with neither key, throws
// WhatsAppNumberMissingError BEFORE any Meta call; every caller's handling
// of that refusal is tabled in tests/whatsapp-config-callers.test.js.

//   opts.replyInConversation — WAREPLYNUMBER.1 (C86): a reply into this
//                       whatsapp_conversations id goes from the number the
//                       customer wrote to (getConversationReplyConfig), else
//                       the location default. Needs opts.locationId. A template
//                       goes from the thread number only within the default's
//                       WABA. A studio with nothing switched on refuses
//                       (WAORGNUMBER.6: no sibling's stamped number).
//   opts.businessAccountId — WAORGNUMBER.2 (R5): the WABA a template lives on
//                       (whatsapp_templates.business_account_id). Meta sends a
//                       template only from a number on its own WABA, so the
//                       send goes from the studio's number on THAT WABA
//                       (getLocationNumberForWaba), or, with
//                       replyInConversation, the thread number when it is on
//                       it. None switched on there → WhatsAppNumberMissingError.
//                       Null/absent → the rules above (a row before mig 745).
async function resolveConfig(opts = {}, { template = false } = {}) {
  if (opts.config) return opts.config
  if (opts.replyInConversation) {
    return await getConversationReplyConfig(opts.locationId || null, opts.replyInConversation, { template, businessAccountId: opts.businessAccountId || null })
  }
  if (opts.businessAccountId) {
    const config = await getLocationNumberForWaba(opts.locationId || null, opts.businessAccountId)
    if (!config) throw new WhatsAppNumberMissingError(opts.locationId || null)
    return config
  }
  return await getWhatsAppConfig(opts.locationId || null)
}

function headersFor(config) {
  return {
    'Authorization': `Bearer ${config.token}`,
    'Content-Type': 'application/json',
  }
}

// ============================================================
// SEND MESSAGES
// ============================================================

/**
 * Send a text message (only works within 24h window).
 * Pass `opts.locationId` to route from that location's own WA number
 * (or `opts.config`); with neither it refuses (WhatsAppNumberMissingError).
 */
export async function sendTextMessage(to, text, opts = {}) {
  const config = await resolveConfig(opts)

  // MIA-HYGIENE.6 — Meta rejects a text body over 4096 chars. This used to post
  // whatever it was handed, so an over-long message threw here and the customer
  // simply got nothing. Splitting at the channel boundary covers every caller
  // (agent replies, the 1000-token truncation retry, operator-authored copy)
  // without teaching any of them about Meta's limits.
  const parts = splitMessageText(text, WHATSAPP_TEXT_LIMIT)
  let last = null

  for (const part of parts) {
    const response = await fetch(`${META_API_URL}/${config.phoneNumberId}/messages`, {
      method: 'POST',
      headers: headersFor(config),
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        ...recipientFields(to),
        type: 'text',
        text: { body: part },
      }),
    })

    const result = await response.json()
    if (result.error) {
      console.error('WhatsApp send error:', result.error)
      throw new Error(result.error.message || 'Failed to send WhatsApp message')
    }
    last = result
  }

  // The LAST part's id: it's the message the thread actually ends on, so a
  // reply/reaction lands where the customer is looking.
  return {
    messageId: last?.messages?.[0]?.id,
    status: last?.messages?.[0]?.message_status || 'sent',
  }
}

// AGENT-UX.1 — interactive tap-choice messages. Meta caps: quick-reply
// buttons max 3 / titles 20 chars; list messages max 10 rows / titles 24
// chars. The payload builder picks the right shape from the option count
// so callers never think about the split. An option is a string (id
// `opt_<i>`) or `{ id, title }` (WASTUDIOPICK.1). Pure — exported for tests.
export function buildInteractivePayload(to, text, options) {
  const opts = (options || []).slice(0, 10)
  const norm = (o, i) => (o && typeof o === 'object' ? { id: String(o.id), title: String(o.title) } : { id: agentOptionId(i), title: String(o) })
  const base = { messaging_product: 'whatsapp', recipient_type: 'individual', ...recipientFields(to), type: 'interactive' }
  if (opts.length <= 3) {
    return {
      ...base,
      interactive: {
        type: 'button',
        body: { text },
        action: {
          buttons: opts.map((o, i) => { const n = norm(o, i); return { type: 'reply', reply: { id: n.id, title: n.title.slice(0, 20) } } }),
        },
      },
    }
  }
  return {
    ...base,
    interactive: {
      type: 'list',
      body: { text },
      action: {
        button: 'Choose an option',
        sections: [{ rows: opts.map((o, i) => { const n = norm(o, i); return { id: n.id, title: n.title.slice(0, 24) } }) }],
      },
    },
  }
}

/**
 * Send a tap-choice interactive message (24h window only, same as text).
 * The customer's tap arrives at the webhook as type 'interactive' and is
 * already mapped to the button title — the agent sees it as plain text.
 */
export async function sendInteractiveOptions(to, text, options, opts = {}) {
  const config = await resolveConfig(opts)

  const response = await fetch(`${META_API_URL}/${config.phoneNumberId}/messages`, {
    method: 'POST',
    headers: headersFor(config),
    body: JSON.stringify(buildInteractivePayload(to, text, options)),
  })

  const result = await response.json()
  if (result.error) {
    console.error('WhatsApp send error:', result.error)
    throw new Error(result.error.message || 'Failed to send WhatsApp interactive message')
  }

  return {
    messageId: result.messages?.[0]?.id,
    status: result.messages?.[0]?.message_status || 'sent',
  }
}

/**
 * Interactive Flow message (24h window). With a `screen` it `navigate`s straight
 * there (a static first screen); without one it uses `data_exchange`, so our
 * endpoint's INIT chooses the first screen — needed when the entry screen needs
 * live data (the class Day list is fetched on INIT). flow_token round-trips to the
 * endpoint so it can resolve the contact + location (`<contactId>.<locationId>`).
 */
export function buildFlowPayload(to, { flowId, flowToken, flowCta, screen, data = {}, bodyText }) {
  const actionParams = screen
    ? { flow_action: 'navigate', flow_action_payload: { screen, data } }
    : { flow_action: 'data_exchange' }
  return {
    messaging_product: 'whatsapp', recipient_type: 'individual', ...recipientFields(to), type: 'interactive',
    interactive: {
      type: 'flow',
      body: { text: bodyText || 'Tap below to book your first visit.' },
      action: {
        name: 'flow',
        parameters: {
          mode: 'published', flow_message_version: '3', flow_token: flowToken, flow_id: flowId,
          flow_cta: flowCta || 'Book now', ...actionParams,
        },
      },
    },
  }
}

export async function sendFlowMessage(to, opts = {}) {
  const config = await resolveConfig(opts)
  const response = await fetch(`${META_API_URL}/${config.phoneNumberId}/messages`, {
    method: 'POST', headers: headersFor(config), body: JSON.stringify(buildFlowPayload(to, opts)),
  })
  const result = await response.json()
  if (result.error) {
    console.error('WhatsApp flow send error:', result.error)
    throw new Error(result.error.message || 'Failed to send WhatsApp flow message')
  }
  return { messageId: result.messages?.[0]?.id, status: result.messages?.[0]?.message_status || 'sent' }
}

// C3 — session cta_url message: a tappable, branded URL button instead of a
// raw pasted link (higher tap-through; opens in-chat webview). 24h window only,
// same as any session message.
export function buildCtaUrlPayload(to, { bodyText, buttonText, url }) {
  return {
    messaging_product: 'whatsapp', recipient_type: 'individual', ...recipientFields(to), type: 'interactive',
    interactive: {
      type: 'cta_url',
      body: { text: bodyText },
      action: { name: 'cta_url', parameters: { display_text: buttonText, url } },
    },
  }
}

export async function sendCtaUrlMessage(to, { bodyText, buttonText, url }, opts = {}) {
  const config = await resolveConfig(opts)
  const response = await fetch(`${META_API_URL}/${config.phoneNumberId}/messages`, {
    method: 'POST', headers: headersFor(config), body: JSON.stringify(buildCtaUrlPayload(to, { bodyText, buttonText, url })),
  })
  const result = await response.json()
  if (result.error) {
    console.error('WhatsApp cta_url send error:', result.error)
    throw new Error(result.error.message || 'Failed to send WhatsApp link message')
  }
  return { messageId: result.messages?.[0]?.id, status: result.messages?.[0]?.message_status || 'sent' }
}

/**
 * If `text` ENDS with a single http(s) URL (optionally wrapped in trailing
 * punctuation/whitespace), split it: { body, url }. Returns null when the text
 * doesn't end in a URL, is ONLY a URL (no body left), or contains additional
 * URLs earlier (ambiguous — leave as plain text). Pure.
 */
export function splitTrailingUrl(text) {
  const s = String(text || '').trim()
  const m = s.match(/(https?:\/\/[^\s]+?)[)\].,!?]*$/)
  if (!m) return null
  const url = m[1]
  const body = s.slice(0, m.index).trim().replace(/[:\-–—]\s*$/, '').trim()
  if (!body) return null
  if (/(https?:\/\/)/.test(body)) return null // another URL earlier — ambiguous
  return { body, url }
}

// C4 — in-session media carousel (2-10 swipeable image cards, no template
// approval; 24h window only). Meta requires consistent button config across
// cards: all-or-none links, validated here and in the settings UI.
//
// Per-card mapping isolated in ONE pure function. Live-verified 2026-07-02:
// Meta requires a card-level `type` naming the card's button kind — omitting
// it fails with "violated JSON schema constraint 'required' ... missing:
// 'type'". Linked cards are `type: 'cta_url'` + the action block. Unlinked
// cards (no button) remain UNVERIFIED against live Meta — its docs describe
// one CTA button per card, so buttonless sets may be rejected outright; if an
// operator hits that, this function is still the only thing to change.
function buildCarouselCard(c, i) {
  return {
    card_index: i,
    ...(c.link_url ? { type: 'cta_url' } : {}),
    ...(c.title || c.body ? { body: { text: [c.title, c.body].filter(Boolean).join('\n') } } : {}),
    header: { type: 'image', image: { link: c.image_url } },
    ...(c.link_url ? { action: { name: 'cta_url', parameters: { display_text: (c.link_text || 'Open').slice(0, 20), url: c.link_url } } } : {}),
  }
}

export function buildMediaCarouselPayload(to, { bodyText, cards }) {
  const withLinks = cards.filter((c) => c.link_url)
  if (withLinks.length !== 0 && withLinks.length !== cards.length) {
    throw new Error('Carousel cards must all have a link, or none')
  }
  if (cards.length < 2 || cards.length > 10) throw new Error('Carousel needs 2-10 cards')
  return {
    messaging_product: 'whatsapp', recipient_type: 'individual', ...recipientFields(to), type: 'interactive',
    interactive: {
      type: 'carousel',
      body: { text: bodyText },
      action: { cards: cards.map(buildCarouselCard) },
    },
  }
}

export async function sendMediaCarousel(to, { bodyText, cards }, opts = {}) {
  const config = await resolveConfig(opts)
  const response = await fetch(`${META_API_URL}/${config.phoneNumberId}/messages`, {
    method: 'POST', headers: headersFor(config), body: JSON.stringify(buildMediaCarouselPayload(to, { bodyText, cards })),
  })
  const result = await response.json()
  if (result.error) {
    console.error('WhatsApp carousel send error:', result.error)
    throw new Error(result.error.message || 'Failed to send WhatsApp carousel message')
  }
  return { messageId: result.messages?.[0]?.id, status: result.messages?.[0]?.message_status || 'sent' }
}

/**
 * Send a template message (works anytime — no 24h window needed)
 */
export async function sendTemplateMessage(to, templateName, language = 'en', components = [], opts = {}) {
  const config = await resolveConfig(opts, { template: true })

  const body = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    ...recipientFields(to),
    type: 'template',
    template: {
      name: templateName,
      language: { code: language },
    },
  }

  // Add components if provided (header params, body params, buttons)
  if (components.length > 0) {
    body.template.components = components
  }

  const response = await fetch(`${META_API_URL}/${config.phoneNumberId}/messages`, {
    method: 'POST',
    headers: headersFor(config),
    body: JSON.stringify(body),
  })

  const result = await response.json()
  if (result.error) {
    // Full object server-side; code/subcode also ride the thrown
    // message because the Vercel log table truncates console output
    // (the embed-diagnostics lesson) and the operator-facing alert is
    // otherwise just Meta's useless generic text.
    console.error('WhatsApp template send error:', JSON.stringify(result.error))
    const codeSuffix = result.error.code
      ? ` (Meta code ${result.error.code}${result.error.error_subcode ? '/' + result.error.error_subcode : ''})`
      : ''
    throw new Error((result.error.message || 'Failed to send template message') + codeSuffix)
  }

  return {
    messageId: result.messages?.[0]?.id,
    status: result.messages?.[0]?.message_status || 'sent',
  }
}

/**
 * Send a media message (image, video, document, audio) — 24h window only.
 * `opts.voice: true` (audio only) renders a true voice note — mic icon,
 * sender avatar, waveform — instead of an audio-file card. Captions are
 * unsupported on audio either way.
 */
export async function sendMediaMessage(to, type, mediaUrl, caption, opts = {}) {
  const config = await resolveConfig(opts)

  const mediaTypes = {
    image: { image: { link: mediaUrl, caption } },
    video: { video: { link: mediaUrl, caption } },
    // WAATTACH.1 — opts.filename (the picked file's name) when the caller has
    // one; the caption-as-filename fallback is what every other caller had.
    document: { document: { link: mediaUrl, caption, filename: opts.filename || caption || 'document' } },
    audio: { audio: opts.voice === true ? { link: mediaUrl, voice: true } : { link: mediaUrl } },
  }

  const response = await fetch(`${META_API_URL}/${config.phoneNumberId}/messages`, {
    method: 'POST',
    headers: headersFor(config),
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      ...recipientFields(to),
      type,
      ...mediaTypes[type],
    }),
  })

  const result = await response.json()
  if (result.error) throw new Error(result.error.message)

  return {
    messageId: result.messages?.[0]?.id,
    status: result.messages?.[0]?.message_status || 'sent',
  }
}

/**
 * React to a message with an emoji (empty string removes the reaction).
 * Reactions only get a 'sent' status webhook — no delivered/read.
 */
export async function sendReaction(to, messageId, emoji, opts = {}) {
  const config = await resolveConfig(opts)

  const response = await fetch(`${META_API_URL}/${config.phoneNumberId}/messages`, {
    method: 'POST',
    headers: headersFor(config),
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      ...recipientFields(to),
      type: 'reaction',
      reaction: { message_id: messageId, emoji: emoji || '' },
    }),
  })

  const result = await response.json()
  if (result.error) {
    console.error('WhatsApp reaction error:', result.error)
    throw new Error(result.error.message || 'Failed to send reaction')
  }

  return { messageId: result.messages?.[0]?.id }
}

/**
 * Mark a message as read (sends blue ticks)
 */
export async function markAsRead(messageId, opts = {}) {
  const config = await resolveConfig(opts)

  await fetch(`${META_API_URL}/${config.phoneNumberId}/messages`, {
    method: 'POST',
    headers: headersFor(config),
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      status: 'read',
      message_id: messageId,
    }),
  })
}

/**
 * Mark an inbound message read AND show the "typing…" indicator (one Meta
 * call does both). The indicator auto-dismisses after ~25s or when the reply
 * lands. Per Meta guidance, only fire when a reply is actually coming — the
 * agent calls this after its reply gating + turn claim succeed.
 */
export async function sendTypingIndicator(messageId, opts = {}) {
  const config = await resolveConfig(opts)

  await fetch(`${META_API_URL}/${config.phoneNumberId}/messages`, {
    method: 'POST',
    headers: headersFor(config),
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      status: 'read',
      message_id: messageId,
      typing_indicator: { type: 'text' },
    }),
  })
}

/**
 * WA-BLOCK — block or unblock a WhatsApp user on this phone number (Meta Block
 * API). Blocked users can't message the number and it can't message them —
 * the inbox's spam/abuse action, which also protects the number's quality
 * rating. Meta only allows blocking users who messaged within the last 24h.
 */
export async function setWhatsAppUserBlockState(waPhone, blocked, opts = {}) {
  const config = await resolveConfig(opts)
  const response = await fetch(`${META_API_URL}/${config.phoneNumberId}/block_users`, {
    method: blocked ? 'POST' : 'DELETE',
    headers: headersFor(config),
    body: JSON.stringify({ messaging_product: 'whatsapp', block_users: [{ user: waPhone }] }),
  })
  const result = await response.json()
  if (result.error) {
    console.error('WhatsApp block API error:', result.error)
    throw new Error(result.error.message || 'Failed to update WhatsApp block state')
  }
  return result
}

/**
 * Configure Meta conversational components for this number: the welcome-message
 * event (request_welcome webhook) and up to 4 ice-breaker prompts (max 80 chars
 * each) shown to users opening a fresh chat.
 */
export async function setConversationalAutomation({ enableWelcome = true, prompts = [] }, opts = {}) {
  const config = await resolveConfig(opts)
  const response = await fetch(`${META_API_URL}/${config.phoneNumberId}/conversational_automation`, {
    method: 'POST',
    headers: headersFor(config),
    body: JSON.stringify({
      enable_welcome_message: !!enableWelcome,
      prompts: (prompts || []).map((p) => String(p).slice(0, 80)).filter(Boolean).slice(0, 4),
    }),
  })
  const result = await response.json()
  if (result.error) {
    console.error('WhatsApp conversational_automation error:', result.error)
    throw new Error(result.error.message || 'Failed to update chat openers')
  }
  return result
}

// ============================================================
// TEMPLATE MANAGEMENT
// ============================================================

/**
 * Upload a media asset via Meta's Resumable Upload API and return the
 * `header_handle` ('h:...') string used in template approval payloads.
 *
 * Required env: WHATSAPP_APP_ID (the Meta App ID, NOT the business
 * account ID). The handle is ONLY useful for template approval —
 * runtime sends use a normal public media URL via the messaging API.
 *
 * Two-step protocol per Meta docs:
 *   1. POST {app-id}/uploads?file_length&file_type → { id: 'upload:...' }
 *   2. POST {upload-id} with binary body + file_offset header → { h: 'handle' }
 *
 * @param {Buffer} bytes
 * @param {string} mimeType
 * @returns {Promise<string>} the header handle to use in example.header_handle
 */
export async function uploadMediaForTemplate(bytes, mimeType, opts = {}) {
  const config = await resolveConfig(opts)
  const appId = config.appId || process.env.WHATSAPP_APP_ID
  if (!appId) {
    throw new Error('WhatsApp App ID is not configured. Set it on the location\'s WhatsApp number row or as WHATSAPP_APP_ID env var.')
  }

  // Step 1 — create upload session.
  const sessionRes = await fetch(
    `${META_API_URL}/${appId}/uploads?file_length=${bytes.length}&file_type=${encodeURIComponent(mimeType)}`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.token}` },
    }
  )
  const sessionJson = await sessionRes.json()
  if (sessionJson.error || !sessionJson.id) {
    throw new Error(sessionJson.error?.message || 'Failed to start Meta upload session')
  }

  // Step 2 — POST the bytes against the session id. Auth header here
  // uses 'OAuth' scheme, NOT 'Bearer' — this is a Meta quirk for
  // the resumable upload endpoint specifically.
  const uploadRes = await fetch(`${META_API_URL}/${sessionJson.id}`, {
    method: 'POST',
    headers: {
      Authorization: `OAuth ${config.token}`,
      file_offset: '0',
      'Content-Type': mimeType,
    },
    body: bytes,
  })
  const uploadJson = await uploadRes.json()
  if (uploadJson.error || !uploadJson.h) {
    throw new Error(uploadJson.error?.message || 'Meta upload returned no handle')
  }
  return uploadJson.h
}

/**
 * Create a message template (submits to Meta for approval).
 * Note: templates are scoped to a WhatsApp Business Account, so
 * multi-number locations sharing one WABA share templates. The
 * config's businessAccountId drives the target WABA.
 */
export async function createTemplate({ name, category, language, components, parameterFormat }, opts = {}) {
  const config = await resolveConfig(opts)
  if (!config.businessAccountId) {
    throw new Error('WhatsApp Business Account ID is not configured for this number.')
  }

  const response = await fetch(`${META_API_URL}/${config.businessAccountId}/message_templates`, {
    method: 'POST',
    headers: headersFor(config),
    body: JSON.stringify({
      name,
      category: category || 'MARKETING',
      language: language || 'en',
      components: components || [],
      // NAMED {{param}} templates must declare the format at create time;
      // POSITIONAL is Meta's default so we only send the flag when needed.
      ...(parameterFormat === 'NAMED' ? { parameter_format: 'NAMED' } : {}),
    }),
  })

  const result = await response.json()
  if (result.error) {
    console.error('Template creation error:', result.error)
    // Meta's `message` here is the useless generic "Invalid parameter" —
    // formatMetaError digs out the title/user message that says what to fix.
    throw new Error(formatMetaError(result.error, 'Failed to create template'))
  }

  return {
    id: result.id,
    status: result.status,
    category: result.category,
  }
}

// WAORGNUMBER.2 — a runaway `paging.next` (Meta repeating a cursor) cannot loop
// forever: at 100 a page this is 5,000 templates, past Meta's per-WABA ceiling.
export const TEMPLATE_PAGES_MAX = 50

/**
 * Get templates from Meta: one page of `limit`, or (WAORGNUMBER.2, R5)
 * `opts.all === true` every page, following `paging.next` (the sync read only
 * the first 100 before). A page error throws, so a partial list is never
 * mistaken for the whole account.
 */
export async function getTemplates(limit = 100, opts = {}) {
  const config = await resolveConfig(opts)
  if (!config.businessAccountId) {
    throw new Error('WhatsApp Business Account ID is not configured for this number.')
  }

  let url = `${META_API_URL}/${config.businessAccountId}/message_templates?limit=${limit}`
  const out = []
  for (let page = 0; url && page < TEMPLATE_PAGES_MAX; page++) {
    const response = await fetch(url, { headers: headersFor(config) })
    const result = await response.json()
    if (result.error) throw new Error(result.error.message)
    out.push(...(result.data || []))
    if (opts.all !== true) break
    url = result.paging?.next || null
  }
  return out
}

/**
 * Get a single template by name
 */
export async function getTemplate(templateName, opts = {}) {
  const config = await resolveConfig(opts)
  if (!config.businessAccountId) {
    throw new Error('WhatsApp Business Account ID is not configured for this number.')
  }

  const response = await fetch(
    `${META_API_URL}/${config.businessAccountId}/message_templates?name=${templateName}`,
    { headers: headersFor(config) }
  )

  const result = await response.json()
  if (result.error) throw new Error(result.error.message)

  return result.data?.[0] || null
}

/**
 * Delete a template
 */
export async function deleteTemplate(templateName, opts = {}) {
  const config = await resolveConfig(opts)
  if (!config.businessAccountId) {
    throw new Error('WhatsApp Business Account ID is not configured for this number.')
  }

  const response = await fetch(
    `${META_API_URL}/${config.businessAccountId}/message_templates?name=${templateName}`,
    { method: 'DELETE', headers: headersFor(config) }
  )

  const result = await response.json()
  if (result.error) throw new Error(result.error.message)

  return { success: true }
}

/**
 * Edit an existing template and resubmit it for review (WA-TMPL). Meta's edit
 * endpoint is POST /{template_id} with category + components — name and language
 * are immutable on edit. Allowed for REJECTED/PAUSED templates (the caller gates
 * this). On success Meta puts the template back into review (status → PENDING),
 * which arrives via the message_template_status_update webhook.
 */
export async function editTemplate(metaTemplateId, { category, components }, opts = {}) {
  const config = await resolveConfig(opts)

  const response = await fetch(`${META_API_URL}/${metaTemplateId}`, {
    method: 'POST',
    headers: headersFor(config),
    body: JSON.stringify({
      ...(category ? { category } : {}),
      components: components || [],
    }),
  })

  const result = await response.json()
  if (result.error) {
    console.error('Template edit error:', result.error)
    throw new Error(formatMetaError(result.error, 'Failed to edit template'))
  }

  return { success: result.success !== false }
}

// ============================================================
// AUDIENCE & BROADCAST
// ============================================================

/**
 * The WhatsApp broadcast reachability gate, as single-table predicates on
 * contacts (post mig 422: whatsapp_marketing is denormalized). Shared by the
 * send audience and the pre-send count so they agree by construction:
 * opted into WA marketing, has a normalized WA number, not blocked/opted-out.
 */
export function applyWhatsAppReachability(query) {
  // LOCCOMMS.3 — gates on the VIEW's per-location consent column. Both call
  // sites below build on contact_location_audience (mig 491), so this is
  // always applied to the view, never to `contacts`.
  return query
    .eq('loc_whatsapp_marketing', true)
    .not('wa_phone', 'is', null)
    .neq('wa_status', 'blocked')
    .neq('wa_status', 'opted_out')
    .neq('wa_status', 'undeliverable')
}

/**
 * Reachability breakdown for an audience_filter at a location, as single-table
 * head:true counts on contacts (safe post mig 422). Shared by the pre-send
 * count endpoint and the persisted delivery_summary so the number the operator
 * sees before sending matches what actually goes out.
 *
 * Reason counts (no_number / no_consent / opted_out / undeliverable) are
 * independent and may overlap; the true excluded total is matched - reachable.
 *
 * FILTER-C.5 — `reachable` is built by the SEND builder itself
 * (buildWhatsAppAudienceAsync — the same function buildEligibleAudienceQuery
 * delegates to for this channel), not by re-applying the gates here. It used to
 * be the latter: the same five predicates, spelled at a second call site and
 * applied in a different order relative to the operator's filter. That is two
 * definitions of one number, which is how a pre-send count and a send drift
 * apart — FILTER-B.8 removed exactly this for SMS, whose three gates had been
 * hand-copied from sms.js. WhatsApp's extra gates are no obstacle: wa_status,
 * the wa_phone-presence test and the per-location consent column all live
 * INSIDE applyWhatsAppReachability, which the send builder already applies.
 * Template/session rules are not audience predicates (a broadcast sends a
 * template, so there is no 24h window to filter on), and the blast-time
 * frequency cap / resume set are decisions the sender makes over the rows this
 * query returns — the same shape of post-query gate every channel has.
 *
 * The `excluded` sub-counts below stay hand-built on purpose: they are
 * diagnostic breakdowns of WHY people fell out, not the number anything sends
 * on, and each one deliberately isolates a single reason.
 *
 * @returns {Promise<{matched:number, reachable:number, excluded:{no_number:number,no_consent:number,opted_out:number,undeliverable:number}}>}
 */
export async function computeWhatsAppReachabilitySummary(db, filter, locationId) {
  const countOf = async (extra) => {
    // LOCCOMMS.3 — per-location audience via the view (mig 491). Still a
    // single-table head:true count, which is what mig 422 made safe.
    const selectOpts = { count: 'exact', head: true }
    const base = db.from('contact_location_audience').select('id', selectOpts).eq('audience_location_id', locationId)
    // AUDIENCEIDS.1 — the same base on the view's scoped rpc twin (mig 795)
    // when the filter's id list does not fit the GET URL.
    const rebase = (sets) => scopedAudienceSource(db, 'contact_location_audience', { locationId, ...sets, columns: 'id', selectOpts })
      .eq('audience_location_id', locationId)
    const { query } = await applyAudienceFilterAsync({ db, query: base, filter, locationId, rebase })
    const { count, error } = await (extra ? extra(query) : query)
    // A failed count THROWS: it used to read as 0, so a count the database
    // refused (a timeout, an over-long request) showed "0 reachable".
    if (error) throw new Error(`WhatsApp audience count failed: ${error.message || 'no message'}`)
    return count || 0
  }
  // Order matters — keep aligned with the test's call sequence.
  const matched = await countOf(null)
  const { query: eligible } = await buildWhatsAppAudienceAsync(db, filter, locationId, {
    columns: 'id', selectOpts: { count: 'exact', head: true },
  })
  const { count: reachableCount, error: reachableError } = await eligible
  if (reachableError) throw new Error(`WhatsApp audience count failed: ${reachableError.message || 'no message'}`)
  const reachable = reachableCount || 0
  const no_number = await countOf((q) => q.is('wa_phone', null))
  const no_consent = await countOf((q) => q.eq('loc_whatsapp_marketing', false))
  const opted_out = await countOf((q) => q.in('wa_status', ['blocked', 'opted_out']))
  const undeliverable = await countOf((q) => q.eq('wa_status', 'undeliverable'))
  return { matched, reachable, excluded: { no_number, no_consent, opted_out, undeliverable } }
}

// Recipient statuses that mean the message successfully left our system and was
// accepted by Meta. Defined with the counter rule in whatsapp-broadcast-counters.js
// (WABLASTCOUNTERS.1) and re-exported here for the readers that import it from
// this module.
export { DISPATCHED_STATUSES }

// True when a send failure means the recipient is not a reachable WhatsApp
// account (permanent) — vs a transient/policy failure (rate limit, 24h
// re-engagement, frequency cap) which must NOT permanently exclude the contact.
// Meta surfaces "Message undeliverable" / error code 131026 for a number that
// isn't a WhatsApp user. We match that narrowly; everything else is retryable.
// The resulting wa_status='undeliverable' is reversible — an inbound message
// from the contact reactivates them (see the webhook inbound handler).
export function isUndeliverableError({ code, message } = {}) {
  if (code != null && String(code) === '131026') return true
  return /undeliverable/i.test(String(message || ''))
}

// Meta 131049: the recipient hit the CROSS-BUSINESS marketing frequency cap
// ("to maintain a healthy ecosystem engagement"). Temporary saturation, not a
// bad number — drips park these as 'capped' and retry after CAPPED_RETRY_HOURS.
export function isFrequencyCapError({ code, message } = {}) {
  if (code != null && String(code) === '131049') return true
  return /healthy ecosystem/i.test(String(message || ''))
}

export const CAPPED_RETRY_HOURS = 20

// WA-QUALITY.2 — blast preflight quality gate. A RED/FLAGGED number is one
// strike from a Meta messaging ban; blasting the whole list into it is how a
// number dies. Returns the operator-facing refusal, or null to proceed.
// GREEN/YELLOW/unknown (null: never polled) pass. Pure.
export function broadcastQualityBlockError(qualityRating) {
  if (qualityRating !== 'RED' && qualityRating !== 'FLAGGED') return null
  return `This location's WhatsApp number quality is ${qualityRating} — sending paused to protect the number. ` +
    'Wait for the rating to recover in WhatsApp Manager before broadcasting again.'
}

// WA-QUALITY.4 — classify one blast send failure. Meta's cross-business
// frequency cap (131049) is temporary saturation of the RECIPIENT, not a bad
// number and not our problem: record it distinctly as 'capped' (never
// undeliverable) and keep it out of the circuit breaker. Everything else is a
// real failure that counts toward the consecutive-failure abort. Pure.
export function classifyBlastFailure({ code, message } = {}) {
  if (isFrequencyCapError({ code, message })) {
    return { recipientStatus: 'capped', countsTowardBreaker: false }
  }
  return { recipientStatus: 'failed', countsTowardBreaker: true }
}

// WA-QUALITY.3 — broadcast row patch when the blast circuit breaker trips.
// State choice: flip BACK to 'draft' (not a new status, not 'cancelled').
// The send route's draft→sending CAS is the only blast entry, so 'draft' is
// the one state an operator can re-send from without DB surgery; the resume
// pass skips every already-recorded recipient (fetchDripDoneContactIds), so
// pressing Send again only attempts the untouched remainder. paused_at +
// delivery_summary.aborted record why it stopped (cleared/overwritten when a
// later pass completes). Pure — unit-tested in whatsapp-drip-hardening.test.js.
export function blastAbortPatch({ deliverySummary, consecutiveFailures, lastError }, nowIso) {
  return {
    status: 'draft',
    paused_at: nowIso,
    delivery_summary: {
      ...(deliverySummary || {}),
      aborted: {
        reason: 'consecutive_send_failures',
        consecutive_failures: consecutiveFailures,
        last_error: lastError || null,
        at: nowIso,
      },
    },
  }
}

// Manager push for a tripped blast breaker. Pure.
export function blastAbortNotification(broadcast = {}, consecutiveFailures, lastError) {
  const name = broadcast.name ? `"${broadcast.name}"` : 'A WhatsApp broadcast'
  return {
    title: 'WhatsApp broadcast auto-stopped',
    body: `🚨 ${name} was stopped after ${consecutiveFailures} consecutive send failures` +
      `${lastError ? ` (last error: ${lastError})` : ''}. Already-sent messages are unaffected. ` +
      'Fix the number/token, then press Send again to deliver the remainder.',
  }
}

// A contact is flagged undeliverable after this many undeliverable failures.
// Operator policy (Richard, 2026-06-29): suppress on the FIRST undeliverable
// failure — stop marketing re-hitting a number that looks dead rather than
// waiting for a second strike. Meta's 131026 ("Message undeliverable") is an
// OVERLOADED code (besides "not a WhatsApp user" it can fire for transient
// frequency-capping / quality throttling), so one failure isn't *proof* a number
// is dead — accepted trade-off because the resulting wa_status='undeliverable'
// is REVERSIBLE: any inbound message from the contact reactivates them (see the
// webhook inbound handler). Only genuine 131026 / "undeliverable" failures count
// toward this — transient rate-limit / 24h-window errors are already excluded by
// isUndeliverableError(), so they never trip it.
export const UNDELIVERABLE_FAILURE_THRESHOLD = 1

// Flag a contact's number as undeliverable (not on WhatsApp) once it has hit
// UNDELIVERABLE_FAILURE_THRESHOLD permanent-looking send failures (now 1 — the
// first one), so future audiences skip it (applyWhatsAppReachability excludes
// wa_status='undeliverable'). Only flips an 'active' contact — never overrides
// an explicit opted_out/blocked, idempotent. Reversible: an inbound message
// reactivates the contact. Best-effort — must never throw into a send/webhook.
// The just-recorded failure row is included in the count (callers insert it
// before calling this), so at threshold 1 the triggering failure suffices.
export async function markUndeliverableIfPermanent(db, contactId, { code, message } = {}) {
  if (!contactId || !isUndeliverableError({ code, message })) return
  try {
    const { count } = await db.from('whatsapp_broadcast_recipients')
      .select('id', { count: 'exact', head: true })
      .eq('contact_id', contactId)
      .eq('status', 'failed')
      .ilike('error_message', '%undeliverable%')
    if ((count || 0) < UNDELIVERABLE_FAILURE_THRESHOLD) return
    await db.from('contacts')
      .update({ wa_status: 'undeliverable' })
      .eq('id', contactId)
      .eq('wa_status', 'active')
  } catch (e) {
    console.error(`[wa] mark-undeliverable failed for contact ${contactId}:`, e?.message || e)
  }
}

/**
 * Build audience query for WhatsApp broadcasts. Single-table on contacts now
 * that whatsapp_marketing is denormalized (mig 422) — no contact_preferences
 * embed, so head:true counts over this gate are safe.
 */
function whatsAppAudienceBase(db, locationId, { columns = '*', selectOpts } = {}) {
  return applyWhatsAppReachability(
    // LOCCOMMS.3 — per-location audience via the view (mig 491).
    // FILTER-B.4 — columns/selectOpts are overridable so a count (head:true)
    // and a preview projection travel through THIS builder rather than a
    // parallel query. They must ride the FIRST select() after .from() or
    // postgrest-js silently drops them (buildAudienceQuery's CAMPAIGN.10 note).
    db.from('contact_location_audience').select(columns, selectOpts).eq('audience_location_id', locationId)
  )
}

export function buildWhatsAppAudience(db, filter, locationId) {
  // Apply user-supplied filters via the whitelisted helper. Throws
  // InvalidAudienceFilterError on unknown field or unsupported op.
  // Sync path skips virtual fields (event_registration / tag).
  return applyAudienceFilter(whatsAppAudienceBase(db, locationId), filter)
}

// Async sibling — resolves virtual fields (event_registration + tag) into
// the contacts.id constraint, then applies scalar filters. Returns the
// wrapped { query } so the caller can chain .order()/.range() (paged path)
// or await it directly (single-shot).
export async function buildWhatsAppAudienceAsync(db, filter, locationId, opts) {
  // AUDIENCEIDS.1 — rebase onto the view's scoped rpc twin (mig 795) when the
  // filter's id list does not fit the GET URL; the reachability gates are the
  // same function either way.
  const { columns = '*', selectOpts, virtualSets } = opts || {}
  const rebase = (sets) => applyWhatsAppReachability(
    scopedAudienceSource(db, 'contact_location_audience', { locationId, ...sets, columns, selectOpts })
      .eq('audience_location_id', locationId)
  )
  return applyAudienceFilterAsync({ db, query: whatsAppAudienceBase(db, locationId, opts), filter, locationId, rebase, virtualSets })
}

// Paginate the full WhatsApp-eligible audience (consent + opt-out + wa_phone + the
// operator's audience_filter). buildWhatsAppAudience awaited is capped at the
// project's 1000-row PostgREST limit, so a drip over a large lead list MUST page —
// the >1k pattern from pipeline-reclassify.js. Deterministic order by id so paging
// is stable. Rebuilds the query per page (builders are single-use).
export async function fetchAllWhatsAppAudience(db, filter, locationId) {
  const PAGE = 1000
  const HARD_LIMIT = 50_000
  const rows = []
  let start = 0
  // AUDONCE.1 — the virtual fields (tags, events, members, recent buyers…)
  // are resolved ONCE for the whole read, so every page is cut from the same
  // set of people and a large lookup is not repeated per page.
  const virtualSets = await resolveVirtualIdSets({ db, filter, locationId })
  while (true) {
    const end = Math.min(start + PAGE - 1, HARD_LIMIT - 1)
    // Rebuild the wrapped query each page (builders are single-use; mirrors
    // segment-sync.js).
    const { query } = await buildWhatsAppAudienceAsync(db, filter, locationId, { virtualSets })
    const { data: page, error } = await query
      .order('id', { ascending: true })
      .range(start, end)
    if (error) throw new Error(`Audience query failed: ${error.message}`)
    if (!Array.isArray(page) || page.length === 0) break
    rows.push(...page)
    if (page.length < PAGE) break
    if (rows.length >= HARD_LIMIT) break
    start += PAGE
  }
  return rows
}

// BAREWRITE.5 — HOW LONG A DRIP CLAIM IS GOOD FOR.
//
// The claim below is taken BEFORE the template goes out, so a process kill in
// between (a Vercel timeout, an OOM, a deploy mid-request) leaves a row at
// 'pending' with nothing sent. Without a lease that row is FOREVER: 'pending'
// is not retryable in fetchDripDoneContactIds, claimDripRecipient will not
// re-claim it, and it is not rendered on any surface either — the only figure
// that counts it (`unaccounted`, whatsapp-broadcast-stats.js) is printed solely
// when the broadcast also has capped rows, and then it is labelled "have not
// been attempted yet". So a stuck claim was a permanent, invisible loss of a
// marketing message main WOULD have sent, which is the one thing this whole
// campaign says never to trade for.
//
// The lease converts that permanent loss back into a bounded duplicate RISK,
// which is the direction this codebase has agreed to fail in. It is safe to
// make it short-ish: the drip cron is every 15 minutes and its route caps at
// maxDuration = 300s, so no honest in-flight tick can still be holding a claim
// an hour later. Anything still 'pending' after that is not in flight, it is
// abandoned.
export const STUCK_CLAIM_MINUTES = 60

// Statuses that still OWE the contact a tick, so a drip carrying any of them must
// NOT go terminal. Shared by both finalisation branches in sendDripChunk on
// purpose: they used to spell the list out separately, one counted only 'capped',
// and a 'pending' lease finalised over was stranded for good — the broadcast went
// terminal, no later tick ran, and the STUCK_CLAIM_MINUTES re-claim never fired.
// Two copies of one rule is how that happened; keep it one copy.
export const OWED_RETRY_STATUSES = ['capped', 'pending']

// Paginate the already-processed contact_ids for one broadcast (sent OR failed —
// both insert a recipients row, so both are skipped on resume). Also >1k-safe: a
// long-running drip accumulates thousands of recipient rows.
export async function fetchDripDoneContactIds(db, broadcastId) {
  const PAGE = 1000
  const HARD_LIMIT = 200_000
  // 'capped' rows (Meta frequency cap, 131049) re-open after this long — the
  // recipient is retried by a later tick instead of being done forever.
  const retryBefore = Date.now() - CAPPED_RETRY_HOURS * 60 * 60 * 1000
  // An abandoned claim re-opens after this long — see STUCK_CLAIM_MINUTES.
  const claimExpiredBefore = Date.now() - STUCK_CLAIM_MINUTES * 60 * 1000
  const ids = []
  let start = 0
  while (true) {
    const end = Math.min(start + PAGE - 1, HARD_LIMIT - 1)
    const { data: page, error } = await db
      .from('whatsapp_broadcast_recipients')
      .select('contact_id, status, failed_at, created_at')
      .eq('broadcast_id', broadcastId)
      .order('contact_id', { ascending: true })
      .range(start, end)
    if (error) throw new Error(`Recipients query failed: ${error.message}`)
    if (!Array.isArray(page) || page.length === 0) break
    for (const r of page) {
      if (!r.contact_id) continue
      const cappedRetryable = r.status === 'capped' && r.failed_at && new Date(r.failed_at).getTime() <= retryBefore
      // A claim nobody finished. Treated exactly like a capped park: re-opened
      // for a later tick rather than counted as done. A missing created_at is
      // NOT treated as expired — an unknown age must not re-send a message.
      const claimAbandoned = r.status === 'pending' && r.created_at
        && new Date(r.created_at).getTime() <= claimExpiredBefore
      if (!cappedRetryable && !claimAbandoned) ids.push(r.contact_id)
    }
    if (page.length < PAGE) break
    if (ids.length >= HARD_LIMIT) break
    start += PAGE
  }
  return ids
}

/**
 * CLAIM one drip recipient BEFORE the template goes out — the per-recipient
 * mutex, not just a dedupe.
 *
 * BAREWRITE.2 moved the drip's recipient write ahead of the send and said it
 * mirrored the blast sender. It did not: the blast INSERTs, so the UNIQUE
 * (broadcast_id, contact_id) constraint (mig 331) rejects a concurrent pass and
 * the template goes out exactly once. The drip UPSERTed, which succeeds on
 * conflict — so two overlapping cron ticks (Vercel cron does NOT skip an
 * overlapping run; campaign-sender.js documents that hazard) both "claimed" the
 * same contact and both sent. Dedupe across ticks, no mutex within them.
 *
 * The upsert was not gratuitous, which is why this is not a one-word revert: a
 * contact parked as 'capped' (Meta 131049) is deliberately re-selected by
 * fetchDripDoneContactIds after CAPPED_RETRY_HOURS, and by then a row EXISTS,
 * so a bare insert would fail and the retry would never send. Each path
 * therefore gets its own CAS:
 *   • no row yet   → INSERT; the UNIQUE constraint is the mutex.
 *   • 'capped' row → UPDATE … WHERE status = 'capped' RETURNING id; the status
 *     transition is the mutex (whichever tick flips it first wins, the other
 *     matches zero rows and skips).
 *   • ABANDONED 'pending' row → UPDATE … WHERE status = 'pending'
 *     AND created_at < now − STUCK_CLAIM_MINUTES RETURNING id.
 *
 * THE THIRD PATH IS THE HONEST PRICE OF CLAIMING FIRST, so state the trade
 * rather than bury it. Claiming before the send means a process kill in between
 * (Vercel timeout, OOM, deploy mid-request) leaves a 'pending' row with nothing
 * sent. BAREWRITE.2/.3 shipped exactly that and defended it as "a stuck
 * 'pending' is visible". It was not: nothing re-opens 'pending', and no surface
 * shows it (see STUCK_CLAIM_MINUTES). That is a permanent, silent loss of a
 * message main would have sent — worse than main, and the one outcome this
 * campaign refuses.
 *
 * So the claim is a LEASE, not a tombstone. What each choice actually costs:
 *   no claim at all  → two overlapping ticks both send. A duplicate marketing
 *                      template, every time they overlap.
 *   claim, no lease  → a process kill silently drops that contact's drip step
 *                      forever, and nobody finds out.
 *   claim + lease    → concurrent ticks still cannot both send (the CAS is a
 *                      real mutex within the lease), and an abandoned claim is
 *                      retried after STUCK_CLAIM_MINUTES. The residual risk is
 *                      a DUPLICATE in the narrow case where the send actually
 *                      reached Meta but the promote write did not — the message
 *                      goes out twice, an hour apart.
 * The third is chosen because a duplicate is visible to the customer and
 * survivable; a silent drop is neither. It is the same reasoning as
 * race-confirmations' send-then-stamp, reaching a different mechanism only
 * because this row HAS somewhere to hang a lease and that one does not.
 *
 * The re-claim rewrites `created_at`, which is what makes the lease restart and
 * what makes the CAS exclusive: a second tick arriving after the first has
 * re-claimed no longer matches `created_at < cutoff`. Nothing reads
 * `created_at` on this table for any other purpose (checked across src/ —
 * the only other recipient-row ordering was on `sms_broadcast_recipients`,
 * dropped with SMS in mig 688).
 *
 * Any other existing status ('sent' / 'delivered' / 'read' / 'failed', or a
 * 'pending' still inside its lease) means somebody else holds it — skip,
 * exactly as the blast does.
 *
 * @returns {Promise<{claimed: boolean, reason?: 'already_claimed'|string, retry?: boolean, reclaimed?: boolean}>}
 */
export async function claimDripRecipient(db, broadcastId, contactId, now = Date.now()) {
  const nowIso = new Date(now).toISOString()
  const { error: insertErr } = await db.from('whatsapp_broadcast_recipients').insert({
    broadcast_id: broadcastId,
    contact_id: contactId,
    status: 'pending',
    // Written explicitly rather than left to the column default: created_at is
    // the lease stamp, so the value the lease is measured against must be the
    // one this claim wrote.
    created_at: nowIso,
  })
  if (!insertErr) return { claimed: true }
  if (!isUniqueViolation(insertErr)) return { claimed: false, reason: insertErr.message }

  const { data, error: retryErr } = await db.from('whatsapp_broadcast_recipients')
    .update({ status: 'pending', error_message: null, failed_at: null, created_at: nowIso })
    .eq('broadcast_id', broadcastId)
    .eq('contact_id', contactId)
    .eq('status', 'capped')
    .select('id')
  if (retryErr) return { claimed: false, reason: retryErr.message }
  if (Array.isArray(data) && data.length > 0) return { claimed: true, retry: true }

  // Nothing capped. Last chance: an abandoned claim whose lease has run out.
  const staleBefore = new Date(now - STUCK_CLAIM_MINUTES * 60 * 1000).toISOString()
  const { data: reclaimed, error: reclaimErr } = await db.from('whatsapp_broadcast_recipients')
    .update({ status: 'pending', error_message: null, failed_at: null, created_at: nowIso })
    .eq('broadcast_id', broadcastId)
    .eq('contact_id', contactId)
    .eq('status', 'pending')
    .lt('created_at', staleBefore)
    .select('id')
  if (reclaimErr) return { claimed: false, reason: reclaimErr.message }
  if (!Array.isArray(reclaimed) || reclaimed.length === 0) return { claimed: false, reason: 'already_claimed' }
  return { claimed: true, reclaimed: true }
}

// Postgres unique_violation. Matched on the code, with the message as a
// fallback for clients that surface only prose.
function isUniqueViolation(error) {
  if (!error) return false
  if (error.code === '23505') return true
  return /duplicate key value|already exists/i.test(error.message || '')
}

/**
 * CLAIM one BLAST recipient before the template goes out — the blast's half of
 * the lease claimDripRecipient describes (WABLASTCOUNTERS.1).
 *
 * The blast claimed with a bare INSERT: the unique (broadcast_id, contact_id)
 * key (mig 331) is the per-recipient mutex, and a conflict meant "someone
 * holds it, skip". That is right for every status but one. A pass killed
 * between the claim and the send (the 2026-10-31 Vercel 504, 308 sends in)
 * leaves a 'pending' row with nothing sent; fetchDripDoneContactIds re-opens
 * it after STUCK_CLAIM_MINUTES, so the resume re-selected the contact, and
 * then the INSERT hit the key and skipped it — for ever, silently, on every
 * resume. The drip has re-claimed such a row since BAREWRITE.5; the blast now
 * shares the rule, and the trade is the same one: a bounded duplicate (the
 * send reached Meta but the promote write did not) over a certain silent loss.
 *
 * What a blast does NOT re-claim, deliberately: a 'capped' row (Meta 131049).
 * WA-QUALITY.4 says a blast attempts a frequency-capped recipient at most once
 * — the park is the record, there is no blast retry machinery — so a capped
 * row that fetchDripDoneContactIds re-opens after CAPPED_RETRY_HOURS still
 * answers already_claimed here. Only the drip retries capped.
 *
 * @returns {Promise<{claimed: boolean, reason?: 'already_claimed'|string, reclaimed?: boolean}>}
 */
export async function claimBlastRecipient(db, broadcastId, contactId, now = Date.now()) {
  const nowIso = new Date(now).toISOString()
  const { error: insertErr } = await db.from('whatsapp_broadcast_recipients').insert({
    broadcast_id: broadcastId,
    contact_id: contactId,
    status: 'pending',
    // The lease stamp — written, not defaulted, so the lease is measured from
    // the value this claim wrote (as the drip's claim does).
    created_at: nowIso,
  })
  if (!insertErr) return { claimed: true }
  if (!isUniqueViolation(insertErr)) return { claimed: false, reason: insertErr.message }

  // An abandoned claim whose lease has run out. The CAS on status + created_at
  // is exclusive: a second pass arriving after this one re-stamped no longer
  // matches `created_at < cutoff`.
  const staleBefore = new Date(now - STUCK_CLAIM_MINUTES * 60 * 1000).toISOString()
  const { data: reclaimed, error: reclaimErr } = await db.from('whatsapp_broadcast_recipients')
    .update({ status: 'pending', error_message: null, failed_at: null, created_at: nowIso })
    .eq('broadcast_id', broadcastId)
    .eq('contact_id', contactId)
    .eq('status', 'pending')
    .lt('created_at', staleBefore)
    .select('id')
  if (reclaimErr) return { claimed: false, reason: reclaimErr.message }
  if (!Array.isArray(reclaimed) || reclaimed.length === 0) return { claimed: false, reason: 'already_claimed' }
  return { claimed: true, reclaimed: true }
}

// AGENT-TAKEOVER — should Mia be paused on each recipient's thread for this
// send? True when the operator is personally managing the replies: an
// INDIVIDUAL targeted send (audience of 1 — a 1:1 message that just happens to
// use the broadcast machinery) always pauses; a BULK send pauses only when the
// operator opted in via handle_replies_manually. Pure — exported for tests.
export function shouldPauseAgentForBroadcast(broadcast, recipientCount) {
  return broadcast?.handle_replies_manually === true || recipientCount === 1
}

// Take Mia off a recipient's thread after an operator-managed send. Mirrors the
// manual-send take-over (agent/core.js manualTakeoverPatch): agent_active=false
// + a handoff stamp so it AUTO-re-arms after the cooldown (never permanent-off).
// Best-effort — a pause failure must never break the send.
async function pauseAgentOnThread(db, conversationId) {
  if (!conversationId) return
  try {
    await db.from('whatsapp_conversations')
      .update({ agent_active: false, agent_handed_off_at: new Date().toISOString() })
      .eq('id', conversationId)
      .eq('agent_active', true)
  } catch (e) {
    console.error('[wa] pause-agent-on-thread failed:', e?.message || e)
  }
}

/**
 * Send a broadcast — template message to filtered audience.
 *
 * @param {string} broadcastId
 * @param {object} [opts]
 * @param {boolean} [opts.force=false]  WA-QUALITY.2 — bypass the number-quality
 *   preflight refusal (explicit operator override; the gate exists to protect
 *   the number, not to hard-lock it).
 * @param {number} [opts.maxRecipients]  WA-SCHEDULE — per-invocation recipient
 *   cap for cron-driven runs (mirrors the SMS engine's chunked-resume). When
 *   the pending audience exceeds it, this pass sends the first chunk and
 *   leaves the row 'sending'; the cron resumes the remainder next tick. The
 *   tier-budget preflight still evaluates the FULL pending audience, so
 *   chunking can never smuggle an over-budget blast past WA-BUDGET.1.
 *   Omitted (the operator /send route) → whole audience, behaviour unchanged.
 */
export async function sendBroadcast(broadcastId, { force = false, maxRecipients } = {}) {
  const db = createServerClient()

  // Get broadcast with template
  const { data: broadcast, error: bErr } = await db.from('whatsapp_broadcasts')
    .select('*, whatsapp_templates(*)')
    .eq('id', broadcastId)
    .single()

  if (bErr || !broadcast) throw new Error('Broadcast not found')
  if (!broadcast.whatsapp_templates) throw new Error('No template selected')
  if (broadcast.whatsapp_templates.status !== 'APPROVED') throw new Error('Template not approved by Meta')
  // A dynamic-URL template with no link value would fail per recipient at Meta
  // (132012), draining the list into errors. Refuse here — before the status
  // flip, like the wallet gate — so a refusal leaves the broadcast as it was.
  const urlSendBlock = urlButtonSendBlock(broadcast.whatsapp_templates, broadcast.variable_mapping || {})
  if (urlSendBlock) throw new Error(urlSendBlock)

  // Guard the entry state: only a draft (operator clicked Send) or a
  // 'sending' broadcast left mid-flight by an earlier crash may run.
  // Without this a second POST /send re-ran the WHOLE audience and
  // re-blasted everyone (the recipient insert was post-send and the table
  // had no unique key, so it couldn't even de-dupe the record).
  if (broadcast.status !== 'draft' && broadcast.status !== 'sending') {
    throw new Error(`Broadcast is in '${broadcast.status}' state — only draft / sending can be sent`)
  }

  // C120 GATES-3 (e) — a DRIP is STARTED here, never blasted: the operator's
  // Send (and the composer's send-now drip, created as a draft since GATES-3)
  // runs the entry checks below, flips draft→sending, and returns; the
  // run-whatsapp-broadcasts cron paces it inside its window from there
  // (sendDripChunk). One already 'sending' belongs to the cron: return without
  // touching it (this used to blast the whole remaining audience at once).
  const isDrip = broadcast.delivery_mode === 'drip'
  if (isDrip && broadcast.status === 'sending') {
    return { status: 'sending', mode: 'drip', sent: 0, failed: 0, total: 0, skipped: 'already-sending' }
  }

  // WAORGNUMBER.4 (R7) — blast sign-off. While the studio's sign-off window
  // is open, an unsigned broadcast is refused here, before any status flip:
  // the send route answers 409, and the cron's refused-start path keeps a
  // scheduled row a draft and pushes the managers. The studio read fails
  // closed (throws); a signed row skips it.
  if (!broadcast.signed_off_by) {
    const signoffLocation = await readSignoffLocation(db, broadcast.location_id)
    const signoffBlock = broadcastSignoffBlock(signoffLocation, broadcast)
    if (signoffBlock) throw new BlastSignoffRequiredError(signoffBlock)
  }

  // WA-MULTI.1 — resolve the location's WA config ONCE upfront and
  // reuse for every recipient. Cheaper than re-resolving per-send;
  // also ensures the whole broadcast goes from one consistent
  // number even if someone reconfigures defaults mid-send.
  // Resolved BEFORE the status flip so a refusal (quality gate below, or an
  // unconfigured location) leaves the broadcast in its entry state instead of
  // stranding it at 'sending'.
  // WAORGNUMBER.2 (R5) — from the studio's number on the TEMPLATE's WABA (Meta
  // sends a template only from a number on its own account); none switched on
  // there refuses exactly like a studio with no number.
  const broadcastConfig = await resolveConfig({
    locationId: broadcast.location_id,
    businessAccountId: broadcast.whatsapp_templates.business_account_id || null,
  }, { template: true })

  // WA-QUALITY.2 — preflight quality gate: refuse to start (or resume) a blast
  // from a RED/FLAGGED number. Every blast entry funnels through this function,
  // so the gate covers them all; `force: true` is the explicit operator override.
  const qualityBlock = broadcastQualityBlockError(broadcastConfig.qualityRating)
  if (qualityBlock && !force) throw new Error(qualityBlock)

  // INTEG-C3 — per-location prepaid wallet gate (composes with, never
  // replaces, the Meta tier budget below — both apply): a tier-pinned
  // location whose monthly WhatsApp allowance is used up AND whose
  // wallet is empty pauses marketing blasts. Checked BEFORE the status
  // flip so a refusal leaves the broadcast in its entry state (same
  // posture as the quality gate); a scheduled blast's refusal is
  // caught by the cron, which pushes the managers. Unpinned locations
  // answer 'unpinned' → byte-identical old behaviour. Deliberately NOT
  // force-bypassable and FAIL-OPEN on any error (checkSpend never
  // throws; the try/catch is belt-and-braces per the C3 spec).
  let walletBlock = null
  try {
    const spend = await checkSpend(db, broadcast.location_id, 'wa_template_send', 'marketing')
    if (!spend.allow) {
      walletBlock = 'Monthly WhatsApp allowance is used up and the prepaid wallet is empty — marketing sends are paused. ' +
        'Top up the wallet, then press Send again to deliver this broadcast.'
    }
  } catch { /* fail open */ }
  if (walletBlock) throw new Error(walletBlock)

  // Compare-and-swap the draft→sending flip so two concurrent clicks can't
  // both start a pass — only the request that actually flips it proceeds.
  // A broadcast already 'sending' is a legitimate resume (the per-recipient
  // claim below de-dupes that path), so fall through. Clearing paused_at here
  // re-opens a breaker-aborted broadcast the operator re-sends (WA-QUALITY.3).
  if (broadcast.status !== 'sending') {
    const { data: claimed, error: claimErr } = await db.from('whatsapp_broadcasts')
      .update({ status: 'sending', paused_at: null })
      .eq('id', broadcastId)
      .eq('status', broadcast.status)
      .select('id')
    // GATES-3 (e) — a failed flip is not "someone else claimed it": throw
    // (the row is still in its entry state, like every refusal above).
    if (claimErr) throw new Error(`Could not start the broadcast: ${claimErr.message}`)
    if (!claimed?.length) {
      return { sent: 0, failed: 0, total: 0, skipped: 'already-sending' }
    }
  }

  // GATES-3 (e) — the drip is started; the cron sends it.
  if (isDrip) return { status: 'sending', mode: 'drip', sent: 0, failed: 0, total: 0 }

  // Get audience — AUDIT P1-2: route the blast through the paginated
  // fetchAllWhatsAppAudience (the drip path already does) instead of awaiting
  // the builder once. Awaiting buildWhatsAppAudienceAsync directly capped the
  // blast at the PostgREST 1000-row limit, so a broadcast to a >1k audience
  // silently sent to only the first 1000 contacts. Same builder + columns, so
  // the per-contact shape (wa_phone, id) is unchanged. Throws on query error.
  const contacts = await fetchAllWhatsAppAudience(db, broadcast.audience_filter, broadcast.location_id)

  // Reachability snapshot for the record/list — best-effort. A count failure must
  // never abort the send (CLAUDE.md: side effects don't fail the primary response).
  let deliverySummary = null
  try {
    const summary = await computeWhatsAppReachabilitySummary(db, broadcast.audience_filter, broadcast.location_id)
    deliverySummary = { ...summary, reachable: contacts?.length || 0 }
  } catch (e) {
    console.error(`[broadcast ${broadcastId}] reachability summary failed:`, e?.message || e)
  }

  if (!contacts?.length) {
    await db.from('whatsapp_broadcasts').update({
      status: 'sent',
      sent_at: new Date().toISOString(),
      total_recipients: 0,
      delivery_summary: deliverySummary,
    }).eq('id', broadcastId)
    return { status: 'sent', sent: 0, delivery_summary: deliverySummary }
  }

  // Resume support: skip contacts already recorded by a previous pass (a
  // crash mid-blast, or a retry). Paginated so a >1000-recipient broadcast
  // doesn't cap the done-set at 1000 and re-send the tail.
  const doneIds = new Set(await fetchDripDoneContactIds(db, broadcastId))
  const pending = contacts.filter(c => !doneIds.has(c.id))

  // FREQ-CAP.1 — cross-channel marketing frequency cap. Runs AFTER the
  // consent/reachability gate (applied by the audience query above) so a
  // suppressed contact is excluded there, never cap-deferred here. Capped
  // contacts (touched by ANY marketing channel inside the operator's
  // window) are dropped from THIS pass WITHOUT a recipient row: they are
  // not in doneIds, so a later pass (cron resume of a 'sending' blast, or
  // an operator re-send of a 'draft') re-evaluates and sends them once
  // their window clears. A blast that completes without them is accepted
  // — a blast is a point-in-time message; guaranteed eventual delivery is
  // drip territory. The count lands in delivery_summary for visibility.
  const capSetting = await getLocationFrequencyCap(db, broadcast.location_id)
  const eligible = capSetting.enabled
    ? pending.filter(c => !isFrequencyCapped(c, capSetting))
    : pending
  const capDeferredCount = pending.length - eligible.length
  if (deliverySummary && capDeferredCount > 0) {
    deliverySummary = { ...deliverySummary, frequency_capped: capDeferredCount }
  }

  // WA-BUDGET.1 — tier budget preflight: refuse to start a blast whose PENDING
  // audience (already-recorded recipients excluded, so a resume only needs
  // budget for the remainder) exceeds the number's remaining Meta daily
  // headroom. Deliberately NOT bypassed by `force` (unlike the quality gate) —
  // the tier is Meta's hard limit and over-tier sends hard-reject anyway.
  // Gated AFTER the pending count is known, so on refusal we un-strand the row
  // this call just flipped draft→sending; a 'sending' entry (crash resume)
  // stays 'sending' — re-running later is legitimate.
  const budget = await getSendBudget(db, { numberId: broadcastConfig.id, locationId: broadcast.location_id, tier: broadcastConfig.messagingLimitTier })
  const budgetBlock = blastBudgetBlockError(budget, pending.length)
  if (budgetBlock) {
    if (broadcast.status === 'draft') {
      await db.from('whatsapp_broadcasts').update({ status: 'draft' })
        .eq('id', broadcastId).eq('status', 'sending')
    }
    throw new Error(budgetBlock)
  }

  // WA-SCHEDULE — cap this pass to the caller's chunk AFTER the budget gate
  // (which deliberately saw the full pending set — INCLUDING cap-deferred
  // contacts, since a 'sending' resume may still deliver them later today
  // once their window clears; counting them keeps WA-BUDGET.1's "the whole
  // blast fits today's headroom" invariant conservative). Deferred
  // recipients stay unclaimed; the cron's resume pass picks them up next tick.
  const { batch, deferred } = sliceBlastChunk(eligible, maxRecipients)

  const template = broadcast.whatsapp_templates
  const variableMapping = broadcast.variable_mapping || {}
  // A dynamic-URL template with no link value set would fail per recipient at
  // Meta — refuse the whole send instead, the way the budget gate does above.
  const urlBlock = urlButtonSendBlock(template, variableMapping)
  if (urlBlock) throw new Error(urlBlock)
  const branding = await getLocationBranding(db, broadcast.location_id)
  let sentCount = 0
  let failedCount = 0
  // WA-QUALITY.3 — circuit breaker mirroring the drip's auto-pause: a run of
  // consecutive hard failures (dead token, banned number) aborts the loop
  // instead of draining the whole audience into failures.
  let consecutiveFailures = 0
  let abortedAfterFailures = 0
  let lastErrorMessage = null
  // FREQ-CAP.1 — successful sends get their marketing-touch stamp in one
  // batch after the loop (stamped even while the cap is disabled).
  const sentContactIds = []

  // AGENT-TAKEOVER — an individual targeted send (audience of 1), or a bulk
  // send the operator opted to handle, pauses Mia on each recipient thread so
  // she doesn't reply over the operator when the recipient responds.
  const pauseAgent = shouldPauseAgentForBroadcast(broadcast, contacts.length)

  for (const contact of batch) {
    // Claim-first: the recipient row (status 'pending') goes in BEFORE the
    // Meta send. The unique (broadcast_id, contact_id) constraint (mig 331)
    // makes this the per-recipient mutex — a concurrent pass that already
    // claimed this contact fails the insert and we skip, so the template
    // goes out exactly once even though doneIds was read before the race.
    // Since WABLASTCOUNTERS.1 the claim is a lease: a 'pending' row a killed
    // pass abandoned more than STUCK_CLAIM_MINUTES ago is re-claimed and sent
    // (see claimBlastRecipient for the trade; it used to be skipped for ever).
    const claim = await claimBlastRecipient(db, broadcastId, contact.id)
    if (!claim.claimed) {
      // A DB error on the claim used to be swallowed with the conflicts: the
      // contact was neither attempted nor recorded, and nothing said so.
      if (claim.reason !== 'already_claimed') {
        console.error(`[broadcast ${broadcastId}] could not claim recipient ${contact.id} — skipped rather than sent unrecorded:`, claim.reason)
      }
      continue
    }

    try {
      // Build template components with variable substitution
      const components = buildTemplateComponents(template, contact, variableMapping, broadcast.header_media_url, { companyName: branding.companyName, locationName: branding.locationName, locationId: broadcast.location_id })

      const result = await sendTemplateMessage(
        contact.wa_phone,
        template.name,
        template.language,
        components,
        { config: broadcastConfig }
      )

      // Promote the claimed row to 'sent'. A DB hiccup here can't re-send.
      await db.from('whatsapp_broadcast_recipients').update({
        wa_message_id: result.messageId,
        status: 'sent',
        sent_at: new Date().toISOString(),
      }).eq('broadcast_id', broadcastId).eq('contact_id', contact.id)

      // Log to messages table
      const conversationId = await getOrCreateConversation(db, contact, broadcast.location_id)
      await db.from('whatsapp_messages').insert({
        conversation_id: conversationId,
        contact_id: contact.id,
        location_id: broadcast.location_id,
        wa_message_id: result.messageId,
        direction: 'outbound',
        message_type: 'template',
        template_name: template.name,
        template_variables: variableMapping,
        body: renderTemplateBody(template, contact, variableMapping, { companyName: branding.companyName, locationName: branding.locationName }),
        status: 'sent',
        broadcast_id: broadcastId,
        sent_at: new Date().toISOString(),
      })
      // Operator-managed send → keep Mia off this thread.
      if (pauseAgent) await pauseAgentOnThread(db, conversationId)

      sentCount++
      sentContactIds.push(contact.id)
      consecutiveFailures = 0

      // Rate limiting — Meta allows ~80 messages/second for verified
      // businesses; be conservative with a small pause every 50 sends. It
      // ran at the bottom of the loop until WABLASTCOUNTERS.1, so while
      // sentCount sat at 0 (or on exactly 50, 100, …) EVERY failure paid the
      // second too: a run of refusals cost a second each toward the route's
      // time limit without a single send to pace.
      if (sentCount % 50 === 0) {
        await new Promise(r => setTimeout(r, 1000))
      }
    } catch (err) {
      console.error(`Failed to send to ${contact.wa_phone}:`, err.message)

      // WA-QUALITY.4 — a frequency-capped recipient (131049) is parked as
      // 'capped', never marked undeliverable, and doesn't count toward the
      // breaker. No blast retry machinery (that's drip territory): the row is
      // just recorded distinctly instead of being lumped into 'failed' — on a
      // re-send the claim-first insert conflicts and skips it, so it is
      // attempted at most once per blast.
      const { recipientStatus, countsTowardBreaker } = classifyBlastFailure({ message: err.message })

      // Promote the claimed row (it already exists from the claim-first
      // insert above).
      await db.from('whatsapp_broadcast_recipients').update({
        status: recipientStatus,
        error_message: err.message,
        failed_at: new Date().toISOString(),
      }).eq('broadcast_id', broadcastId).eq('contact_id', contact.id)

      if (!countsTowardBreaker) continue

      // Permanently-undeliverable number (not on WhatsApp) → flag so future
      // audiences skip it. Reversible (inbound message reactivates). Best-effort.
      await markUndeliverableIfPermanent(db, contact.id, { message: err.message })

      failedCount++
      consecutiveFailures++
      if (consecutiveFailures >= AUTO_PAUSE_CONSECUTIVE_FAILURES) {
        abortedAfterFailures = consecutiveFailures
        lastErrorMessage = err.message
        break
      }
    }
  }

  // FREQ-CAP.1 — stamp the marketing touch for everyone this pass reached
  // (blasts are marketing by definition: the audience gate requires
  // whatsapp_marketing consent). Best-effort inside the helper; stamped
  // regardless of whether the cap is enabled so enabling later has history.
  await stampMarketingTouch(db, sentContactIds)

  // Recompute cumulative metrics from the recipients table — a resumed
  // pass only sent the remainder, so sentCount/failedCount under-count.
  // Count everything dispatched (sent/delivered/read) as sent. The two
  // counters are ALWAYS row counts (WABLASTCOUNTERS.1): the status webhook
  // recounts them the same way when Meta fails a send it had accepted, so
  // the two writers can never disagree about what the column means.
  // A count that could not be read writes NOTHING: `counts.patch` is empty
  // and the stored figures stand (they used to be overwritten with 0 / 0).
  // The answer then falls back to this pass's own tallies, flagged.
  const counts = await countBroadcastSendCounters(db, broadcastId)
  if (!counts.ok) {
    console.error(`[broadcast ${broadcastId}] recipient counters unread — stored total_sent/total_failed left as they were; answering with this pass's tallies:`, counts.error?.message || counts.error)
  }
  const counterPatch = broadcastCountersPatch(counts)
  const cumulativeSent = counts.ok ? counts.total_sent : sentCount
  const cumulativeFailed = counts.ok ? counts.total_failed : failedCount
  const countersFlag = counts.ok ? {} : { counters_unread: true }

  // Update template send count (atomic; best-effort). Only THIS pass's
  // sends — a resume must not double-count rows a prior pass already added.
  try { await db.rpc('increment_whatsapp_template_sent', { p_template_id: template.id, p_delta: sentCount }) } catch {}

  // WA-QUALITY.3 — breaker tripped: park the broadcast back at 'draft' with
  // the abort recorded (see blastAbortPatch for the state-machine rationale),
  // page the location managers, and leave every already-sent recipient as-is.
  if (abortedAfterFailures > 0) {
    const abortPatch = blastAbortPatch({
      deliverySummary,
      consecutiveFailures: abortedAfterFailures,
      lastError: lastErrorMessage,
    }, new Date().toISOString())

    await db.from('whatsapp_broadcasts').update({
      ...abortPatch,
      total_recipients: contacts.length,
      ...counterPatch,
    }).eq('id', broadcastId)

    // Manager push — best-effort, never fails the abort handling.
    try {
      const notify = blastAbortNotification(broadcast, abortedAfterFailures, lastErrorMessage)
      await sendPushToRolesAtLocation(broadcast.location_id, MANAGER_ROLES, {
        title: notify.title,
        body: notify.body,
        category: 'whatsapp', // rides the existing notify_whatsapp opt-in
        data: { type: 'broadcast_aborted', broadcast_id: broadcastId },
      })
    } catch (e) {
      console.error(`[broadcast ${broadcastId}] abort push failed:`, e?.message || e)
    }

    return {
      status: 'draft',
      sent: cumulativeSent,
      failed: cumulativeFailed,
      total: contacts.length,
      ...countersFlag,
      aborted: true,
      abort_reason: `stopped after ${abortedAfterFailures} consecutive send failures`,
      delivery_summary: abortPatch.delivery_summary,
    }
  }

  // WA-SCHEDULE — chunked pass with a remainder: park the row at 'sending'
  // with fresh cumulative metrics and let the cron's resume arm finish it
  // next tick. paused_at untouched (it is null on this path — a breaker
  // abort took the early return above).
  if (deferred > 0) {
    await db.from('whatsapp_broadcasts').update({
      status: 'sending',
      total_recipients: contacts.length,
      ...counterPatch,
      delivery_summary: deliverySummary,
    }).eq('id', broadcastId)
    return {
      status: 'sending',
      sent: cumulativeSent,
      failed: cumulativeFailed,
      total: contacts.length,
      remaining: deferred,
      ...countersFlag,
      delivery_summary: deliverySummary,
    }
  }

  // WABLASTCOUNTERS.1 — a claim still open is a message still owed. Every
  // row this pass claimed has been promoted or parked by now, so a 'pending'
  // row left here belongs to a pass that died between its claim and its send
  // (or to one running alongside). Marking the broadcast 'sent' over it would
  // strand that contact for good: the send route admits draft/sending only,
  // so nothing would ever run the re-claim. Park at 'sending' instead, with
  // the open claim counted as the remainder: the cron resumes a scheduled
  // blast each tick and sends it once the lease has run out; an operator's
  // blast is finished by pressing Send again after STUCK_CLAIM_MINUTES. That
  // held 'sending' is honest — the drip has held itself open over the same
  // row since OWED_RETRY_STATUSES. An unreadable count is logged and the
  // pass completes: a hold on a figure it could not read would be a hold
  // nothing is owed on.
  const openClaims = await countOpenClaims(db, broadcastId)
  if (!openClaims.ok) {
    console.error(`[broadcast ${broadcastId}] open-claim count unread — completing the pass without the lease check:`, openClaims.error?.message || openClaims.error)
  }
  if (openClaims.ok && openClaims.count > 0) {
    await db.from('whatsapp_broadcasts').update({
      status: 'sending',
      total_recipients: contacts.length,
      ...counterPatch,
      delivery_summary: deliverySummary,
    }).eq('id', broadcastId)
    return {
      status: 'sending',
      sent: cumulativeSent,
      failed: cumulativeFailed,
      total: contacts.length,
      remaining: openClaims.count,
      awaiting: 'claim_lease',
      ...countersFlag,
      delivery_summary: deliverySummary,
    }
  }

  // Update broadcast metrics. paused_at cleared: a completed pass supersedes
  // any earlier breaker abort (WA-QUALITY.3).
  await db.from('whatsapp_broadcasts').update({
    status: 'sent',
    sent_at: new Date().toISOString(),
    paused_at: null,
    total_recipients: contacts.length,
    ...counterPatch,
    delivery_summary: deliverySummary,
  }).eq('id', broadcastId)

  return { status: 'sent', sent: cumulativeSent, failed: cumulativeFailed, total: contacts.length, ...countersFlag, delivery_summary: deliverySummary }
}

/**
 * Send one cron tick's worth of a paced WhatsApp broadcast (WA-DRIP).
 *
 * Mirrors the blast sendBroadcast send loop but: (1) caps the tick to the rolling
 * -24h headroom and PER_TICK_MAX, (2) resumes via the recipients table, (3) auto-
 * pauses on a run of failures, (4) leaves the row 'sending' until the audience is
 * exhausted. The run-whatsapp-broadcasts cron gates the send window and only calls
 * this for delivery_mode='drip', status='sending', paused_at IS NULL.
 *
 * Concurrency: the 15-min cadence + a fast tick (<=100 sends) means two ticks for
 * the same drip never overlap, so pre-filtering done-ids is sufficient; the unique
 * (broadcast_id, contact_id) constraint is the belt-and-braces backstop.
 *
 * @param {string} broadcastId
 * @param {object} [opts]
 * @param {number} [opts.perTickMax=PER_TICK_MAX]
 * @returns {Promise<{status:string, sent:number, failed:number, recipients?:number, paused?:boolean, skipped?:string}>}
 */
export async function sendDripChunk(broadcastId, { perTickMax = PER_TICK_MAX } = {}) {
  const db = createServerClient()

  const { data: broadcast, error: bErr } = await db.from('whatsapp_broadcasts')
    .select('*, whatsapp_templates(*)')
    .eq('id', broadcastId)
    .single()
  if (bErr || !broadcast) throw new Error('Broadcast not found')
  if (broadcast.delivery_mode !== 'drip') throw new Error('Not a drip broadcast')
  if (broadcast.status !== 'sending') return { status: broadcast.status, skipped: 'not_sending', sent: 0, failed: 0 }
  if (broadcast.paused_at) return { status: 'sending', skipped: 'paused', sent: 0, failed: 0 }

  // Template gate — also covers Meta disabling a template mid-drip: auto-pause so
  // the operator notices rather than the list draining into template errors.
  const template = broadcast.whatsapp_templates
  if (!template || template.status !== 'APPROVED') {
    await db.from('whatsapp_broadcasts')
      .update({ paused_at: new Date().toISOString() })
      .eq('id', broadcastId)
    return { status: 'sending', skipped: 'template_not_approved', paused: true, sent: 0, failed: 0 }
  }
  // Same posture for a dynamic-URL template with no link value: pause rather
  // than throw, so the cron doesn't error-loop every tick, and the operator
  // sees a paused broadcast instead of a drained list of 132012s.
  if (urlButtonSendBlock(template, broadcast.variable_mapping || {})) {
    await db.from('whatsapp_broadcasts')
      .update({ paused_at: new Date().toISOString() })
      .eq('id', broadcastId)
    return { status: 'sending', skipped: 'url_button_value_missing', paused: true, sent: 0, failed: 0 }
  }

  // WAORGNUMBER.4 (R7) — an unsigned drip at a studio inside its sign-off
  // window pauses (a throw would error-loop every tick); an org admin's
  // Resume (POST …/pause { paused: false }) signs it off and resumes it. The
  // studio read throws on failure, so
  // the tick sends nothing.
  if (!broadcast.signed_off_by) {
    const signoffLocation = await readSignoffLocation(db, broadcast.location_id)
    if (broadcastSignoffBlock(signoffLocation, broadcast)) {
      // Conditional: an org admin's resume (which signs it off) landing
      // between this tick's read and here is never undone.
      const { error: pauseErr } = await db.from('whatsapp_broadcasts')
        .update({ paused_at: new Date().toISOString() })
        .eq('id', broadcastId)
        .is('signed_off_by', null)
        .is('paused_at', null)
      if (pauseErr) throw new Error(`Could not pause the unsigned drip: ${pauseErr.message}`)
      return { status: 'sending', skipped: 'needs_signoff', paused: true, sent: 0, failed: 0 }
    }
  }

  // Resolve the location's WA config once for the whole tick (as the blast
  // does). Resolved up here (moved from below the recipient selection) because
  // the tier-budget layer needs config.messagingLimitTier before sizing the tick.
  // WACONFIGFALLBACK.1 — a location with no number of its own (it used to send
  // from the global env number) PAUSES the drip like an unapproved template:
  // a throw would error-loop every cron tick, and the operator sees a paused
  // broadcast they can resume once a number is connected.
  let config
  try {
    // WAORGNUMBER.2 (R5) — the studio's number on the template's WABA; none
    // there pauses the drip like no number at all.
    config = await resolveConfig({
      locationId: broadcast.location_id,
      businessAccountId: template.business_account_id || null,
    }, { template: true })
  } catch (e) {
    if (!isWhatsAppNumberMissing(e)) throw e
    await db.from('whatsapp_broadcasts')
      .update({ paused_at: new Date().toISOString() })
      .eq('id', broadcastId)
    return { status: 'sending', skipped: 'no_whatsapp_number', paused: true, sent: 0, failed: 0 }
  }

  // Rolling-24h headroom. head:true count — the .select() is the first one off
  // .from() so it reads the count option (see CLAUDE.md postgrest two-overload lesson).
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  const { count: sentLast24h } = await db.from('whatsapp_broadcast_recipients')
    .select('id', { count: 'exact', head: true })
    .eq('broadcast_id', broadcastId)
    // Count everything DISPATCHED in the window, not just rows still in 'sent' —
    // a status webhook promoting sent→delivered→read must NOT free up headroom,
    // or the rolling-24h consumption under-counts and the drip exceeds daily_cap.
    .in('status', DISPATCHED_STATUSES)
    .gt('sent_at', since)
  const capHeadroom = rollingHeadroom(broadcast.daily_cap, sentLast24h || 0)
  if (capHeadroom <= 0) return { status: 'sending', skipped: 'no_headroom', headroom: 0, sent: 0, failed: 0 }

  // WA-BUDGET.2 — layer the GLOBAL cross-sender tier budget on top of the
  // per-broadcast daily_cap above: that cap only counts THIS broadcast's
  // recipients, so two concurrent drips (or a drip beside a blast/sequence
  // spike) could jointly blow the number's Meta tier. The tick is capped to
  // whatever the tier has left; a fully-spent tier parks the drip until
  // earlier sends age out of the rolling 24h window (no pause needed — the
  // next tick re-checks). Ungated tier (null budget) changes nothing.
  const budget = await getSendBudget(db, { numberId: config.id, locationId: broadcast.location_id, tier: config.messagingLimitTier })
  const headroom = effectiveTickHeadroom(capHeadroom, budget)
  if (headroom <= 0) return { status: 'sending', skipped: 'no_tier_headroom', headroom: 0, sent: 0, failed: 0 }

  // INTEG-C3 — per-location prepaid wallet gate (composes with the
  // per-broadcast daily_cap and Meta tier budget above — all apply):
  // allowance exhausted + wallet empty parks THIS tick; the drip stays
  // 'sending' and a later tick re-checks, so a top-up resumes it with
  // no operator action (the no_headroom posture). Unpinned locations
  // answer 'unpinned' → byte-identical old behaviour. Fail-open.
  try {
    const spend = await checkSpend(db, broadcast.location_id, 'wa_template_send', 'marketing')
    if (!spend.allow) return { status: 'sending', skipped: 'wallet_empty', sent: 0, failed: 0 }
  } catch { /* fail open */ }

  // Eligible audience (paginated) minus already-processed, capped to this tick.
  const audience = await fetchAllWhatsAppAudience(db, broadcast.audience_filter, broadcast.location_id)
  if (audience.length === 0) {
    let deliverySummary = null
    try {
      const summary = await computeWhatsAppReachabilitySummary(db, broadcast.audience_filter, broadcast.location_id)
      deliverySummary = { ...summary, reachable: 0 }
    } catch (e) { console.error(`[drip ${broadcastId}] reachability summary failed:`, e?.message || e) }
    await db.from('whatsapp_broadcasts').update({
      status: 'sent', sent_at: new Date().toISOString(), total_recipients: 0,
      delivery_summary: deliverySummary,
    }).eq('id', broadcastId)
    return { status: 'sent', sent: 0, failed: 0, recipients: 0 }
  }
  const doneIds = await fetchDripDoneContactIds(db, broadcastId)
  // FREQ-CAP.1 — cross-channel marketing frequency cap: contacts touched by
  // ANY marketing channel inside the operator's window are held out of THIS
  // tick via the selection predicate (no recipient row written — they're not
  // in doneIds, so a later tick re-picks them once the window clears, and
  // `deferred` > 0 blocks exhaustion so the drip stays open until then).
  // Runs after the consent/reachability audience gate by construction.
  // See selectDripRecipients for why this beats the 131049 'capped' park.
  const capSetting = await getLocationFrequencyCap(db, broadcast.location_id)
  // Per-drip burstiness override (mig 328) — falls back to the code default.
  const { toSend, exhausted, deferred } = selectDripRecipients({
    audience,
    doneIds,
    headroom,
    perTickMax: broadcast.per_tick_max || perTickMax,
    isEligible: (c) => !isFrequencyCapped(c, capSetting),
  })

  if (toSend.length === 0) {
    if (exhausted) {
      // Hold the drip open while anything still owes the contact a tick — see
      // OWED_RETRY_STATUSES for why 'pending' counts as well as 'capped'.
      const { count: owedRetry } = await db.from('whatsapp_broadcast_recipients')
        .select('id', { count: 'exact', head: true }).eq('broadcast_id', broadcastId).in('status', OWED_RETRY_STATUSES)
      if ((owedRetry || 0) > 0) {
        return { status: 'sending', skipped: 'awaiting_capped_retry', capped: owedRetry, sent: 0, failed: 0 }
      }
      let deliverySummary = null
      try {
        const summary = await computeWhatsAppReachabilitySummary(db, broadcast.audience_filter, broadcast.location_id)
        deliverySummary = { ...summary, reachable: audience.length }
      } catch (e) { console.error(`[drip ${broadcastId}] reachability summary failed:`, e?.message || e) }
      await db.from('whatsapp_broadcasts').update({
        status: 'sent', sent_at: new Date().toISOString(), total_recipients: audience.length,
        delivery_summary: deliverySummary,
      }).eq('id', broadcastId)
      return { status: 'sent', sent: 0, failed: 0, recipients: audience.length }
    }
    // FREQ-CAP.1 — everyone still owed a send is inside their cap window:
    // hold the drip open and let a later tick re-pick them.
    if (deferred > 0) {
      return { status: 'sending', skipped: 'awaiting_frequency_cap', deferred, sent: 0, failed: 0 }
    }
    return { status: 'sending', skipped: 'no_capacity', sent: 0, failed: 0 }
  }

  const branding = await getLocationBranding(db, broadcast.location_id)
  const variableMapping = broadcast.variable_mapping || {}
  // AGENT-TAKEOVER — pause Mia on each recipient thread for an individual send
  // (audience of 1) or an opt-in bulk drip the operator is handling.
  const pauseAgent = shouldPauseAgentForBroadcast(broadcast, audience.length)
  let sent = 0, failed = 0, capped = 0, consecutiveFailures = 0, autoPaused = false
  // FREQ-CAP.1 — batch marketing-touch stamp after the loop (always stamped,
  // even while the cap is disabled, so enabling it later has history).
  const dripSentContactIds = []

  for (const contact of toSend) {
    // CLAIM-FIRST WITH A LEASE — see claimDripRecipient for the trade-off, in
    // full, including what it costs. Short version: the recipients row is the
    // ONLY dedupe this drip has (fetchDripDoneContactIds excludes every contact
    // that already has one), and on main it was written AFTER the template went
    // out with a bare `await` whose error nothing could see, so a lost row
    // re-selected the contact next tick and re-sent the same marketing
    // template. Claiming first closes that; leasing the claim stops the fix
    // becoming a permanent silent DROP when the process dies between the claim
    // and the send. The residual risk is a duplicate an hour later, never a
    // message that quietly never happened.
    const claim = await claimDripRecipient(db, broadcastId, contact.id)
    if (!claim.claimed) {
      if (claim.reason !== 'already_claimed') {
        console.error(`[drip ${broadcastId}] could not claim recipient ${contact.id} — skipping rather than sending unrecorded:`, claim.reason)
      }
      continue
    }
    try {
      const components = buildTemplateComponents(template, contact, variableMapping, broadcast.header_media_url, { companyName: branding.companyName, locationName: branding.locationName, locationId: broadcast.location_id })
      const result = await sendTemplateMessage(contact.wa_phone, template.name, template.language, components, { config })

      // Promote the claimed row. Upsert (not update): the claim above may have
      // raced, and a contact retried after a 'capped' park already has a row.
      const { error: promoteErr } = await db.from('whatsapp_broadcast_recipients').upsert({
        broadcast_id: broadcastId, contact_id: contact.id,
        wa_message_id: result.messageId, status: 'sent', sent_at: new Date().toISOString(),
      }, { onConflict: 'broadcast_id,contact_id' })
      // A lost promote leaves the row at 'pending' with the message ALREADY
      // out. The lease then re-opens it after STUCK_CLAIM_MINUTES and a later
      // tick sends it a second time. That is the duplicate this ordering
      // deliberately accepts rather than risk a silent drop — say so, loudly,
      // because it is the one case where the recovery causes the harm.
      if (promoteErr) console.error(`[drip ${broadcastId}] sent to ${contact.id} but the recipient row stayed 'pending' — the claim lease will re-open it in ${STUCK_CLAIM_MINUTES}m and this contact may receive the template TWICE:`, promoteErr.message)
      const conversationId = await getOrCreateConversation(db, contact, broadcast.location_id)
      await db.from('whatsapp_messages').insert({
        conversation_id: conversationId,
        contact_id: contact.id, location_id: broadcast.location_id,
        wa_message_id: result.messageId, direction: 'outbound', message_type: 'template',
        template_name: template.name, template_variables: variableMapping,
        body: renderTemplateBody(template, contact, variableMapping, { companyName: branding.companyName, locationName: branding.locationName }),
        status: 'sent', broadcast_id: broadcastId, sent_at: new Date().toISOString(),
      })
      if (pauseAgent) await pauseAgentOnThread(db, conversationId)
      sent++; consecutiveFailures = 0
      dripSentContactIds.push(contact.id)
    } catch (err) {
      // Meta's cross-business per-user marketing frequency cap (131049) is a
      // SOFT failure: the user is temporarily saturated, not unreachable. Park
      // the row as 'capped' — fetchDripDoneContactIds re-opens it after
      // CAPPED_RETRY_HOURS so the next day's tick retries — and never let it
      // mark the number undeliverable or trip the auto-pause.
      if (isFrequencyCapError({ message: err.message })) {
        console.warn(`[drip ${broadcastId}] frequency-capped ${contact.wa_phone} — retrying next day`)
        // A lost park leaves the claim at 'pending'. Nothing was sent, so the
        // right outcome is a retry, and the claim lease gives it one after
        // STUCK_CLAIM_MINUTES instead of the CAPPED_RETRY_HOURS this park would
        // have set. Sooner than intended, never never.
        const { error: parkErr } = await db.from('whatsapp_broadcast_recipients').upsert({
          broadcast_id: broadcastId, contact_id: contact.id,
          status: 'capped', error_message: err.message, failed_at: new Date().toISOString(),
        }, { onConflict: 'broadcast_id,contact_id' })
        if (parkErr) console.error(`[drip ${broadcastId}] could not park ${contact.id} as 'capped' — it stays 'pending' and the claim lease will retry it in ${STUCK_CLAIM_MINUTES}m rather than after ${CAPPED_RETRY_HOURS}h:`, parkErr.message)
        capped++
        continue
      }
      console.error(`[drip ${broadcastId}] send to ${contact.wa_phone} failed:`, err.message)
      const { error: parkErr } = await db.from('whatsapp_broadcast_recipients').upsert({
        broadcast_id: broadcastId, contact_id: contact.id,
        status: 'failed', error_message: err.message, failed_at: new Date().toISOString(),
      }, { onConflict: 'broadcast_id,contact_id' })
      if (parkErr) console.error(`[drip ${broadcastId}] could not park ${contact.id} as 'failed' — it stays 'pending' and the claim lease will retry the send in ${STUCK_CLAIM_MINUTES}m:`, parkErr.message)
      // Permanently-undeliverable number → flag so future audiences skip it.
      await markUndeliverableIfPermanent(db, contact.id, { message: err.message })
      failed++; consecutiveFailures++
      if (consecutiveFailures >= AUTO_PAUSE_CONSECUTIVE_FAILURES) { autoPaused = true; break }
    }
    // Same conservative rate-limit as the blast sender (~50/sec ceiling).
    if (sent % 50 === 0 && sent > 0) await new Promise(r => setTimeout(r, 1000))
  }

  // FREQ-CAP.1 — marketing-touch stamp for this tick's successful sends.
  await stampMarketingTouch(db, dripSentContactIds)

  // Cumulative totals from the recipients table. "Sent" = successfully dispatched,
  // which includes rows the status webhook has since moved to delivered/read —
  // counting only status='sent' makes the tally SHRINK as receipts arrive.
  // WABLASTCOUNTERS.1 — the same recount the blast and the webhook use; an
  // unreadable count writes no counter (the stored figures stand) instead of 0.
  const dripCounts = await countBroadcastSendCounters(db, broadcastId)
  if (!dripCounts.ok) {
    console.error(`[drip ${broadcastId}] recipient counters unread — stored total_sent/total_failed left as they were:`, dripCounts.error?.message || dripCounts.error)
  }

  // We truly exhausted the audience only if we sent the last batch WITHOUT auto-
  // pausing partway (a pause leaves unsent contacts for the resume), and nothing
  // is still owed a tick — see OWED_RETRY_STATUSES. Going terminal over either a
  // parked 'capped' row or an outstanding 'pending' lease strands that contact for
  // good, because no later tick will run.
  let owedRetry = 0
  if (exhausted && !autoPaused) {
    const { count } = await db.from('whatsapp_broadcast_recipients')
      .select('id', { count: 'exact', head: true }).eq('broadcast_id', broadcastId).in('status', OWED_RETRY_STATUSES)
    owedRetry = count || 0
  }
  const reallyExhausted = exhausted && !autoPaused && (sent + failed + capped) >= toSend.length && owedRetry === 0
  const outcome = dripOutcome({ autoPaused, exhausted: reallyExhausted }, new Date().toISOString())

  await db.from('whatsapp_broadcasts').update({
    ...outcome,
    total_recipients: audience.length,
    ...broadcastCountersPatch(dripCounts),
  }).eq('id', broadcastId)

  return { status: outcome.status, paused: !!outcome.paused_at, sent, failed, recipients: audience.length }
}

/**
 * Build template components with contact-specific variable
 * substitution. Exported so the sequence runner can reuse the
 * exact same resolution logic used by broadcasts.
 */
/**
 * WA-TMPL-SEND.1 — the media-header parameter for a template send,
 * or null when the template has no media header / no URL is known.
 * Shared by buildTemplateComponents (broadcasts + sequence steps) AND
 * the conversation send route, so a media-header template can never
 * again be sent header-less from any path (Meta rejects those with
 * the generic "unexpected error", not a clean validation message).
 * Pure — unit-tested in whatsapp-template-components.test.js.
 */
export function headerComponentFor(templateComponents, mediaUrl) {
  const headerComp = (templateComponents || []).find(c => c?.type === 'HEADER')
  if (!headerComp || !['IMAGE', 'VIDEO', 'DOCUMENT'].includes(headerComp.format) || !mediaUrl) {
    return null
  }
  const kind = headerComp.format.toLowerCase()
  return { type: 'header', parameters: [{ type: kind, [kind]: { link: mediaUrl } }] }
}

export function buildTemplateComponents(template, contact, variableMapping, headerMediaUrl, opts = {}) {
  const components = []
  const templateComponents = template.components || []

  // Check if template has a header with media. A media-header template
  // MUST be sent with a matching header parameter or Meta rejects the
  // send with (#132012) "Parameter format does not match format in the
  // created template" — so when the caller has no per-send override
  // (broadcast.header_media_url / step.whatsapp_header_media_url are
  // optional and usually null), fall back to the URL persisted on the
  // template row at upload time. This bit the first video-header
  // broadcast (2026-06-11): the template was APPROVED but the broadcast
  // carried no URL, the header param was silently omitted, and every
  // recipient failed.
  const mediaUrl = headerMediaUrl || template.header_media_url || null
  const headerComponent = headerComponentFor(templateComponents, mediaUrl)
  if (headerComponent) components.push(headerComponent)

  // Check if template has body variables
  const bodyComp = templateComponents.find(c => c.type === 'BODY')
  if (bodyComp && bodyComp.text) {
    const namedVars = extractNamedVariables(bodyComp.text)
    if (namedVars.length) {
      components.push({
        type: 'body',
        parameters: namedVars.map((n) => ({
          type: 'text',
          parameter_name: n,
          // mapping override wins; default: the param name IS the contact field.
          // Meta rejects empty strings — ' ' placeholder for blanks.
          text: resolveContactField((variableMapping || {})[n] || n, contact, opts) || ' ',
        })),
      })
    } else {
      const values = resolveTemplateVariableValues(template, contact, variableMapping, opts)
      if (values.length > 0) {
        components.push({
          type: 'body',
          // Meta rejects empty strings — ' ' placeholder for blanks.
          parameters: values.map((v) => ({ type: 'text', text: v || ' ' })),
        })
      }
    }
  }

  // FLOW-button templates: Meta requires a per-send button action parameter
  // (proven live: omitting it → 131009). Auto-attach the per-contact
  // flow_token when the caller supplies locationId (broadcast/drip paths);
  // callers that mint their own token (the welcome path) pass no locationId
  // and keep appending their own component.
  // WATPLSEND.1 — the token format and the button parameter each live in ONE
  // place (flowTokenFor / flowButtonComponentFor), shared with the inbox send.
  const flowToken = opts.flowToken || (opts.locationId ? flowTokenFor(contact?.id, opts.locationId) : null)
  const flowComponent = flowButtonComponentFor(templateComponents, flowToken)
  if (flowComponent) components.push(flowComponent)

  // Dynamic URL buttons: the approved template's link ends in a variable, so
  // every send must carry its value or Meta rejects the message (132012). The
  // value comes from the reserved mapping key and resolves like a body variable
  // — a contact field, or a literal (a campaign code) via the literal fallback.
  // Sends with nothing mapped are refused upstream by urlButtonSendBlock(); the
  // omission here is the belt to that braces.
  const urlIdx = dynamicUrlButtonIndex(templateComponents)
  if (urlIdx >= 0) {
    const mapped = (variableMapping || {})[URL_BUTTON_MAPPING_KEY]
    const value = hasVariableValue(mapped) ? resolveContactField(mapped, contact, opts) : ''
    if (value) {
      components.push({ type: 'button', sub_type: 'url', index: String(urlIdx), parameters: [{ type: 'text', text: value }] })
    }
  }

  return components
}

/**
 * Resolve a template's {{1}}..{{n}} body variables to concrete values
 * for one contact. Extracted from buildTemplateComponents so the same
 * resolution drives BOTH the send-time parameters and the rendered
 * body text we persist on whatsapp_messages (the inbox thread shows
 * what was actually sent instead of a "[template]" placeholder).
 */
export function resolveTemplateVariableValues(template, contact, variableMapping, opts = {}) {
  // TPLVARORDER.1 — one value per DISTINCT {{n}}, ascending, each resolved
  // from mapping key n. Meta fills a positional template by number (parameter
  // i is the i-th distinct slot), so mapping occurrence i to key i+1 sent the
  // wrong value once a template repeated a variable or put {{2}} before {{1}}.
  // Same slot order the inbox send uses (shared/wa-template-send.js).
  return bodyVariableSlots(template).map((n) => resolveContactField((variableMapping || {})[String(n)], contact, opts))
}

/**
 * One contact field name → its concrete value for a send. Shared by the
 * positional ({{1}} + variableMapping) and NAMED ({{first_name}}) paths so
 * both resolve identically. Unknown names fall back to the literal string,
 * matching the historical positional behaviour.
 */
function resolveContactField(fieldName, contact, opts = {}) {
  if (!fieldName) return ''
  // MCPWABROADCAST.2 — a TYPED value ({ text }) is sent as written and is never
  // read as a field, whatever it says (src/lib/whatsapp-variable-values.js).
  if (isTypedValue(fieldName)) return fieldName.text
  // Anything else that is not a string (a number someone stored) is sent as its text.
  if (typeof fieldName !== 'string') return typeof fieldName === 'object' ? '' : String(fieldName)
  if (fieldName === 'first_name') return contact.first_name || contact.name?.split(' ')[0] || ''
  if (fieldName === 'name') return contact.name || ''
  if (fieldName === 'email') return contact.email || ''
  if (fieldName === 'phone') return contact.phone || contact.wa_phone || ''
  // W1.S3 — `location_name` has always rendered the BRAND on WhatsApp (the
  // approved templates were authored that way), so it keeps doing so and the
  // studio's own label is its fallback; `company_name` is the same brand under
  // the name email uses, so a template mapped on either channel agrees.
  // Both come from getLocationBranding at the call site; never a literal gym.
  if (fieldName === 'location_name') return opts.companyName || opts.locationName || ''
  if (fieldName === 'company_name') return opts.companyName || opts.locationName || ''
  // PAYLINK.6 — reserved names for the overdue-payment reminder, resolved
  // from the RUN (opts.payment, off sequence_enrollments.metadata) and never
  // from the contact, so a contact column of the same name can't leak in.
  if (fieldName === 'pay_amount') return opts.payment?.amount || ''
  if (fieldName === 'pay_link_suffix') return opts.payment?.link_suffix || ''
  // TRIALABANDON.1 — reserved names for the abandoned €39 checkout follow-up,
  // resolved from the RUN (opts.trialResume, built by the sequence step from
  // sequence_enrollments.metadata), never from the contact. Empty elsewhere.
  if (fieldName === 'trial_resume_url') return opts.trialResume?.url || ''
  if (fieldName === 'trial_resume_suffix') return opts.trialResume?.suffix || ''
  // The broadcast editor's old "Pipeline Stage" choice stored `pipeline_stage`,
  // which is not a column: the fallback below sent the words "pipeline_stage"
  // to every recipient. It now reads the stage (its slug, as words).
  if (fieldName === 'pipeline_stage') return String(contact.pipeline_stage_slug || '').replace(/_/g, ' ')
  return contact[fieldName] || fieldName // literal fallback, as today
}

/**
 * Substitute {{n}} placeholders BY NUMBER. `values` holds one value per
 * distinct slot in ascending order (what resolveTemplateVariableValues
 * returns and what Meta receives); every occurrence of {{n}} gets slot n's
 * value, a missing one renders blank. TPLVARORDER.1 — fills through the same
 * renderSentTemplateBody the inbox send route logs with, so the two cannot drift.
 */
export function substituteTemplateBody(bodyText, values) {
  if (!bodyText) return null
  const tpl = { components: [{ type: 'BODY', text: bodyText }] }
  const parameters = bodyVariableSlots(tpl).map((_, i) => ({
    type: 'text',
    text: values?.[i] == null ? '' : String(values[i]),
  }))
  return renderSentTemplateBody(tpl, [{ type: 'body', parameters }])
}

/**
 * The human-readable text a template send produces for a contact —
 * persisted as whatsapp_messages.body so threads show real content.
 * Returns null when the template has no BODY text.
 */
export function renderTemplateBody(template, contact, variableMapping, opts = {}) {
  const bodyComp = (template.components || []).find(c => c.type === 'BODY')
  if (!bodyComp?.text) return null
  const namedVars = extractNamedVariables(bodyComp.text)
  if (namedVars.length) {
    // NAMED template: substitute each {{name}} with its resolved value
    // (mapping override wins; default: the param name IS the contact field).
    let text = bodyComp.text
    for (const n of namedVars) {
      const value = resolveContactField((variableMapping || {})[n] || n, contact, opts)
      text = text.replace(new RegExp(`\\{\\{\\s*${n}\\s*\\}\\}`, 'g'), value == null ? '' : String(value))
    }
    return text
  }
  return substituteTemplateBody(bodyComp.text, resolveTemplateVariableValues(template, contact, variableMapping, opts))
}

/**
 * Inbound consent keywords. The broadcast footer promises "Reply STOP
 * to Unsubscribe" — the webhook honours it via this parser. Only an
 * exact (trimmed, case-insensitive) match counts — "please stop
 * texting" is a conversation, not a command.
 *
 * STOPWORDS.1 (Richard, 30 Sep: "unsubscribe should be the used
 * terminology") — the opt-out words are UNSUBSCRIBE and STOP (+ STOP ALL /
 * STOPALL) only. CANCEL, END and QUIT were dropped from Twilio's SMS set:
 * a member who texts just "cancel" means a booking or a membership, and it
 * silently unsubscribed them from WhatsApp marketing. Those words are now
 * ordinary messages that reach Mia or staff. START/UNSTOP/SUBSCRIBE opt back in.
 */
export { CONSENT_STOP_KEYWORDS, CONSENT_START_KEYWORDS, parseConsentKeyword, consentTextOf } from './whatsapp-consent-keywords.js'

/**
 * ORGCONTACTS.3 — which of the contacts sharing the sender's phone an inbound
 * message is FROM (several can: a ClassPass placeholder and the real account,
 * a parent and a child). In order:
 *   1. the match with an ACTIVE contact_studios row at a candidate studio
 *      (the studios the receiving number is switched on at, plus its home),
 *      by latest last_seen_at across its rows at candidates; a tie goes to
 *      the match whose primary studio is a candidate (primaryFirst), then
 *      the lower id;
 *   2. else the match whose primary studio (location_id) is a candidate —
 *      the COMMS-AUDIT 2026-07-10 rule (a member of that gym texting its
 *      number lands on their record there);
 *   3. else the oldest: the caller passes the list ordered oldest first, so
 *      the fallback is stable rather than Postgres row order.
 * studiosByContact is Map contact id → rows ({ location_id, status,
 * last_seen_at }) from studiosOfContacts, or null when the read failed (then
 * tier 1 is skipped). Pure.
 *
 * @param {Array<{id: string, location_id: string}>|null} matches
 * @param {{ candidateLocationIds?: string[], studiosByContact?: Map|null, primaryFirst?: boolean }} opts
 * @returns {object|null}
 */
export function pickInboundContact(matches, { candidateLocationIds = [], studiosByContact = null, primaryFirst = true } = {}) {
  if (!Array.isArray(matches) || matches.length === 0) return null
  const candidates = new Set((candidateLocationIds || []).filter(Boolean))
  const primaryAtCandidate = (m) => !!m?.location_id && candidates.has(m.location_id)
  const seen = (v) => (v ? Date.parse(v) || 0 : 0)

  if (studiosByContact instanceof Map && candidates.size) {
    let best = null
    for (const m of matches) {
      const active = (studiosByContact.get(m?.id) || []).filter((r) => r?.status === 'active' && candidates.has(r.location_id))
      if (!active.length) continue
      const score = Math.max(...active.map((r) => seen(r.last_seen_at)))
      const entry = { m, score, primary: primaryFirst && primaryAtCandidate(m) ? 1 : 0, id: String(m.id) }
      if (!best
        || entry.score > best.score
        || (entry.score === best.score && entry.primary > best.primary)
        || (entry.score === best.score && entry.primary === best.primary && entry.id < best.id)) best = entry
    }
    if (best) return best.m
  }

  const inLocation = matches.find(primaryAtCandidate)
  if (inLocation) return inLocation
  return matches[0]
}

/**
 * Get or create a conversation for a contact. Exported so the
 * sequence runner can attribute its outbound messages to the
 * right conversation row.
 */
export async function getOrCreateConversation(db, contact, locationId) {
  // The unique key on whatsapp_conversations is (location_id, wa_phone) —
  // NOT (location_id, contact_id) (mig 008). The inbound webhook also keys
  // on wa_phone. Looking up by contact_id could MISS a row the webhook
  // already created for this number (e.g. as an unknown sender, contact_id
  // still null), and the INSERT would then violate the wa_phone unique
  // constraint → null id → an orphaned outbound message not linked to the
  // thread. Key on wa_phone to match the constraint.
  const waPhone = contact.wa_phone
  if (waPhone) {
    const findAt = async (loc) => {
      const { data } = await db.from('whatsapp_conversations')
        .select('id, contact_id, whatsapp_number_id')
        .eq('location_id', loc)
        .eq('wa_phone', waPhone)
        .maybeSingle()
      return data
    }
    // The number switched on at the sending studio (WAORGNUMBER.1: the link
    // default first, else the newest switch-on, whatever its home): the stamp
    // replies resolve (R3/R4). The resolver throws on a failed read; a lost
    // stamp is logged, never thrown.
    const sendingNumberId = async () => {
      try {
        return (await getLocationWhatsAppNumberConfig(locationId))?.id || null
      } catch (e) {
        console.error('[whatsapp] getOrCreateConversation: sending number lookup failed', locationId, e?.message || String(e))
        return null
      }
    }
    const linkContact = async (row) => {
      // Backfill contact_id if the row was created for an unknown sender.
      if (!row.contact_id && contact.id) {
        const { error: linkErr } = await db.from('whatsapp_conversations').update({ contact_id: contact.id }).eq('id', row.id)
        if (linkErr) console.error('[whatsapp] getOrCreateConversation: contact_id backfill failed', row.id, linkErr.message)
      }
      return row.id
    }

    // WAORGNUMBER.5 (R3) — an existing thread at the sending studio replies from
    // its stamp, so one with no stamp, or a stamp that is no longer switched on
    // (or active) at this studio, gets the studio's number. A stamp still in use
    // here is kept (the customer wrote to it). One read for a stamped thread
    // (this runs per broadcast / drip recipient), the resolver only when the
    // stamp must change. A failed read keeps what is there, logged; a lost
    // stamp is logged, never thrown.
    const usableHere = async (numberId) => {
      const { data: links, error: linkErr } = await db.from('location_whatsapp_numbers')
        .select('whatsapp_number_id, whatsapp_numbers!inner(id)')
        .eq('location_id', locationId)
        .eq('whatsapp_number_id', numberId)
        .eq('whatsapp_numbers.is_active', true)
        .limit(1)
      if (linkErr) throw linkErr
      return Boolean(links?.length)
    }
    const restamp = async (row) => {
      if (row.whatsapp_number_id) {
        let usable
        try {
          usable = await usableHere(row.whatsapp_number_id)
        } catch (e) {
          console.error('[whatsapp] getOrCreateConversation: stamp check failed; keeping the stamp', row.id, e?.message || String(e))
          return
        }
        if (usable) return
      }
      const numberId = await sendingNumberId()
      if (!numberId || row.whatsapp_number_id === numberId) return
      let q = db.from('whatsapp_conversations').update({ whatsapp_number_id: numberId }).eq('id', row.id)
      q = row.whatsapp_number_id ? q.eq('whatsapp_number_id', row.whatsapp_number_id) : q.is('whatsapp_number_id', null)
      const { error: stampErr } = await q
      if (stampErr) console.error('[whatsapp] getOrCreateConversation: number stamp on the thread failed', row.id, stampErr.message)
    }

    const existing = await findAt(locationId)
    if (existing) {
      await restamp(existing)
      return linkContact(existing)
    }

    // A new thread files at the sending studio (R3) and is stamped with the
    // number it sends from, so replies resolve it (R4).
    const stamp = await sendingNumberId()

    const { data: created, error } = await db.from('whatsapp_conversations').insert({
      location_id: locationId,
      contact_id: contact.id,
      wa_phone: waPhone,
      status: 'active',
      ...(stamp ? { whatsapp_number_id: stamp } : {}),
    }).select('id').single()
    if (!error && created) return created.id

    // Lost a race with the inbound webhook (or another send) on the same
    // wa_phone — the unique constraint rejected us; re-read the winner.
    const raced = await findAt(locationId)
    // WAORGNUMBER.4 — say why when there is no thread at all (the staff routes
    // answer a bare "Could not open a conversation").
    if (!raced) console.error('[whatsapp] getOrCreateConversation: insert failed and no thread to adopt', locationId, error?.message || 'no row')
    return raced?.id
  }

  // No wa_phone (shouldn't happen for a WA send, but be safe) — fall back to
  // a contact_id lookup so we don't insert a duplicate NULL-wa_phone row.
  const { data: existing } = await db.from('whatsapp_conversations')
    .select('id')
    .eq('location_id', locationId)
    .eq('contact_id', contact.id)
    .maybeSingle()
  if (existing) return existing.id
  // SINGLEERR.1 — the wa_phone branch above already reads `error`; this
  // fallback discarded it, so a rejected insert returned undefined and the
  // caller reported "no conversation" with no reason.
  const { data: created, error: createErr } = await db.from('whatsapp_conversations').insert({
    location_id: locationId,
    contact_id: contact.id,
    wa_phone: null,
    status: 'active',
  }).select('id').single()
  if (createErr) {
    console.error('[whatsapp] conversation insert (no wa_phone) failed:', createErr.message)
  }
  return created?.id
}

/**
 * Check if a conversation is within the 24h window
 */
export function isWindowOpen(conversation) {
  if (!conversation?.window_expires_at) return false
  return new Date(conversation.window_expires_at) > new Date()
}

/**
 * Open/refresh the 24h window (called when we receive an inbound message)
 */
export async function refreshWindow(db, conversationId) {
  const now = new Date()
  const expires = new Date(now.getTime() + 24 * 60 * 60 * 1000)

  await db.from('whatsapp_conversations').update({
    window_open_at: now.toISOString(),
    window_expires_at: expires.toISOString(),
  }).eq('id', conversationId)
}
