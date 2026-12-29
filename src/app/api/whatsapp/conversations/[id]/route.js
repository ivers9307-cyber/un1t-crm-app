import { createServerClient } from '@/lib/supabase'
import { logError, logWarn } from '@/lib/log'
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { z } from 'zod'
import { assertLocationAccessOr404, requireWhatsAppInboxAnywhere, requireWhatsAppInboxAt, requireWebWhatsAppInboxAt } from '@/lib/auth'
import { resolveRearmPatch } from '@/lib/agent/core'
import { completePatch } from '@/lib/inbox-state'
import { validateBody } from '@/lib/validate'
import { readHandledByName } from '@/lib/handled-by-name'
import { withSenderNames } from '@/lib/message-senders'

const ConversationPatchSchema = z.object({
  resolved: z.boolean(),
})

// GET /api/whatsapp/conversations/[id] — get conversation with messages
export const GET = withAuth({ permission: null, location: false }, async ({ user, request, params }) => {
  // INBOXLOC.1 — coarse pre-check (WhatsApp at any studio); the decision is
  // requireWhatsAppInboxAt at the conversation's studio, once the row is read.
  const perm = requireWhatsAppInboxAnywhere(user)
  if (perm) return perm

  const db = createServerClient()
  const { searchParams } = new URL(request.url)
  const limit = parseInt(searchParams.get('limit') || '50')

  const { data: conversation, error } = await db.from('whatsapp_conversations')
    // WAORGNUMBER.4 — the thread's stamped number, for the block confirm
    // (display_phone only: whatsapp_numbers holds the access token).
    .select('*, contacts!contact_id(id, name, first_name, email, phone, wa_phone, pipeline_stage_slug, wa_status), whatsapp_numbers:whatsapp_number_id(display_phone)')
    .eq('id', params.id)
    .single()

  // A missing row and a failed read both answer 404, as before; the database
  // text is logged, never answered.
  if (error) {
    if (error.code !== 'PGRST116') logWarn('whatsapp.conversation', 'conversation read failed', { conversationId: params.id, error: error.message })
    return NextResponse.json({ success: false, error: 'Conversation not found' }, { status: 404 })
  }

  // Caller must belong to the conversation's location (mirrors the
  // /send and /add-contact siblings — this GET previously had no
  // guard, exposing thread bodies + contact PII to any principal).
  const guard = assertLocationAccessOr404(user, conversation.location_id)
  if (guard) return guard
  // INBOXLOC.1 — WhatsApp (web or mobile) judged at THIS studio, not the active one.
  const permHere = requireWhatsAppInboxAt(user, conversation.location_id)
  if (permHere) return permHere

  // WAORGNUMBER.4 (R8) — the block confirm names the number a block acts on.
  // The block goes through the thread's stamp when it is switched on here;
  // otherwise through the studio's own default (or, with nothing switched on,
  // it is refused), so the stamp is not named (WAORGNUMBER.6). Display only:
  // an unreadable link read just drops the name ("this number").
  if (conversation.whatsapp_number_id) {
    const { data: links, error: linkErr } = await db.from('location_whatsapp_numbers')
      .select('whatsapp_number_id')
      .eq('location_id', conversation.location_id)
    const ids = (links || []).map((l) => l.whatsapp_number_id)
    if (linkErr || !ids.includes(conversation.whatsapp_number_id)) conversation.whatsapp_numbers = null
  }

  // Get messages
  // Newest rows first then reversed for display — ascending+limit returns
  // the OLDEST rows, which froze the thread pane once a conversation
  // outgrew the cap (2026-06-12: a 55-message thread showed only its
  // first 50; new messages and the operator's own sends never appeared).
  const { data: messagesDesc } = await db.from('whatsapp_messages')
    .select('*')
    .eq('conversation_id', params.id)
    .order('created_at', { ascending: false })
    .limit(limit)
  const messages = await withSenderNames(db, (messagesDesc || []).slice().reverse(), user.id)

  // Mark as read (reset unread count). WAINBOXLOOP.1: only when there is
  // something to reset. The open thread polls this route every 10 s, and an
  // unconditional write emitted a whatsapp_conversations change each time,
  // which every open inbox answers by reloading its whole list (audit
  // 2026-11-15, item 7). Best effort: a failed reset is logged, never fatal.
  const { error: readResetErr } = await db.from('whatsapp_conversations')
    .update({ unread_count: 0 })
    .eq('id', params.id)
    .gt('unread_count', 0)
  if (readResetErr) logWarn('whatsapp.conversation', 'unread reset failed', { conversationId: params.id, error: readResetErr.message })

  // FLOW-SEND — whether this location has the booking Flow configured, so
  // the composer can offer "Send booking Flow" (single PK lookup).
  const { data: loc } = await db.from('locations').select('settings').eq('id', conversation.location_id).single()
  const flowAvailable = Boolean(loc?.settings?.whatsapp_flow?.flow_id)

  // C126 INBOXCONTROLS.1 — this GET takes web OR mobile `whatsapp` here, but
  // Handled-by (/agent) and add-contact (/add-contact) are web-only routes
  // (INBOXWEBONLY3.1: the WEB key at this studio). Tell the web inbox whether
  // they would act, so it hides them instead of offering a control that fails.
  const canUseWebControls = requireWebWhatsAppInboxAt(user, conversation.location_id) === null

  // INBOXFOLLOW.2 — the first name of whoever has the thread, for "Handled by".
  // Read only when a person has it; a failed read gives null, never a failed load.
  conversation.handled_by_name = await readHandledByName(db, 'wa', conversation)

  return NextResponse.json({
    success: true,
    conversation,
    messages: messages || [],
    flow_available: flowAvailable,
    canUseWebControls,
  })
})


// PATCH /api/whatsapp/conversations/[id] — operator workflow state.
// Body: { resolved: boolean } -> stamps/clears resolved_at (UIX-P1,
// mig 255). Resolve drops the thread out of the unified inbox's
// "Needs reply" queue; a new inbound message auto-clears it in the
// webhook so replied-to threads come back.
export const PATCH = withAuth({ permission: null, location: false }, async ({ user, request, params }) => {
  // INBOXLOC.1 — coarse pre-check (WhatsApp at any studio); the decision is
  // requireWhatsAppInboxAt at the conversation's studio, once the row is read.
  const perm = requireWhatsAppInboxAnywhere(user)
  if (perm) return perm

  const validation = await validateBody(request, ConversationPatchSchema)
  if (!validation.ok) return validation.response
  const body = validation.data

  const db = createServerClient()
  const { data: conversation, error } = await db.from('whatsapp_conversations')
    .select('id, location_id, agent_handed_off_at')
    .eq('id', params.id)
    .single()
  if (error || !conversation) {
    return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })
  }
  const guard = assertLocationAccessOr404(user, conversation.location_id)
  if (guard) return guard
  // INBOXLOC.1 — WhatsApp (web or mobile) judged at THIS studio, not the active one.
  const permHere = requireWhatsAppInboxAt(user, conversation.location_id)
  if (permHere) return permHere

  // AGENT-REARM.1 — resolving a handed-off thread hands it straight back
  // to the agent: the human engagement is closed, the agent is on duty
  // again for the next inbound. resolveRearmPatch is a no-op otherwise.
  const { error: upErr } = await db.from('whatsapp_conversations')
    .update({
      resolved_at: body.resolved ? new Date().toISOString() : null,
      ...resolveRearmPatch({ resolved: body.resolved, agent_handed_off_at: conversation.agent_handed_off_at }),
      // INBOXFOLLOW.1 — completing a thread closes every follow-up state; reopening changes none.
      ...(body.resolved ? completePatch() : {}),
    })
    .eq('id', params.id)
  if (upErr) {
    logError('whatsapp.conversation', 'resolve update failed', { conversationId: params.id, err: upErr.message })
    return NextResponse.json({ success: false, error: 'Could not update the conversation.' }, { status: 500 })
  }

  return NextResponse.json({ success: true, resolved: body.resolved })
})
