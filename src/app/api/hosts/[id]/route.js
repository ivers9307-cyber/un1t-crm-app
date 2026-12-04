// GET    /api/hosts/[id]        — one host (org-scoped; 404 if not in caller's org)
// PATCH  /api/hosts/[id] { … }  — update name / email / booking fee / venue hire fee
// DELETE /api/hosts/[id]        — remove the host (assigned events revert to
//                                 internal/Revolut via ON DELETE SET NULL)
//
// Auth: Manager+. Detail routes 404 (not 403) on a cross-org id — no IDOR
// enumeration. (EVENTS-HOST.2)

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createServerClient } from '@/lib/supabase'
import { getCurrentUser } from '@/lib/auth'
import { validateBody } from '@/lib/validate'
import { HOST_COLS, loadHostForOrg } from '@/lib/hosts'
import { PLATFORM_NAME } from '@/lib/brand-name'
import { readFeeDeleteBlock, removeUnrecordedFees, isFeeDeleteRefusal, HOST_FEE_ON_RECORD_MESSAGE } from '@/lib/host-hire-fee-lock'
import { hireFeeCentsSchema } from '@/lib/host-hire-fee-amount'
import { logError } from '@/lib/log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// HOST-CONSENT.1 — Postmark's own reserved/default stream ids. All three
// match the stream-id shape regex below, so without this an operator typing
// "broadcast" would silently put the host back on UN1T's shared marketing
// stream — the exact coupling mig 588 removes.
const RESERVED_POSTMARK_STREAMS = new Set(['broadcast', 'outbound', 'inbound'])

async function gate() {
  const user = await getCurrentUser()
  if (!user) return { error: NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 }) }
  if (!['master', 'owner', 'manager'].includes(user.role)) {
    return { error: NextResponse.json({ success: false, error: 'Manager+ required' }, { status: 403 }) }
  }
  const orgId = user.activeOrganization?.id || user.activeLocation?.organization_id || null
  if (!orgId) return { error: NextResponse.json({ success: false, error: 'no_active_organization' }, { status: 400 }) }
  return { user, orgId }
}

const PatchSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  email: z.string().trim().email().max(200).nullable().optional().or(z.literal('')),
  platform_fee_cents: z.number().int().min(0).max(100000).optional(),
  // HIREFEE.1 — the host's venue hire fee per event, whole cents (0 = none).
  // A change re-prices only fees still pending; a fee being charged or
  // already charged keeps the amount frozen on its row. 1 to 49 cents is
  // refused (below Stripe's smallest charge).
  venue_hire_fee_cents: hireFeeCentsSchema.optional(),
  // HOST-EMAIL.5 — sender defaults, editable directly (the email-domain flow
  // also writes sender_email/sender_name when provisioning; direct edits let
  // an operator set an interim from-address on an already-verified domain,
  // e.g. host@un1tdublin.com, and an explicit Reply-To).
  sender_email: z.string().trim().email().max(200).nullable().optional().or(z.literal('')),
  sender_name: z.string().trim().max(200).nullable().optional().or(z.literal('')),
  reply_to_email: z.string().trim().email().max(200).nullable().optional().or(z.literal('')),
  // HOST-CONSENT.1 — Postmark Broadcasts stream id, created by hand in Postmark
  // (Message Streams → Create → Broadcasts, unsubscribe handling Custom, then a
  // webhook on that stream to /api/webhooks/postmark with all six events and
  // the x-webhook-token header). Empty string clears it → sends fail closed.
  postmark_stream_id: z.string().trim().regex(/^[a-z0-9][a-z0-9-]{0,63}$/)
    // W1.S1c: the shared streams are the platform's (one Postmark server).
    .refine((s) => !RESERVED_POSTMARK_STREAMS.has(s), { message: `That is ${PLATFORM_NAME}'s shared Postmark stream. Enter the host's own stream id.` })
    .nullable().optional().or(z.literal('')),
}).refine((o) => Object.keys(o).length > 0, { message: 'No fields to update' })

export async function GET(_request, props) {
  const params = await props.params
  const g = await gate()
  if (g.error) return g.error
  const db = createServerClient()
  const host = await loadHostForOrg(db, params.id, g.orgId)
  if (!host) return NextResponse.json({ success: false, error: 'Host not found' }, { status: 404 })
  return NextResponse.json({ success: true, data: host })
}

export async function PATCH(request, props) {
  const params = await props.params
  const g = await gate()
  if (g.error) return g.error
  const v = await validateBody(request, PatchSchema)
  if (!v.ok) return v.response
  const db = createServerClient()
  const host = await loadHostForOrg(db, params.id, g.orgId)
  if (!host) return NextResponse.json({ success: false, error: 'Host not found' }, { status: 404 })

  const updates = {}
  if (v.data.name !== undefined) updates.name = v.data.name
  if (v.data.email !== undefined) updates.email = v.data.email || null
  if (v.data.platform_fee_cents !== undefined) updates.platform_fee_cents = v.data.platform_fee_cents
  if (v.data.venue_hire_fee_cents !== undefined) updates.venue_hire_fee_cents = v.data.venue_hire_fee_cents
  if (v.data.sender_email !== undefined) updates.sender_email = v.data.sender_email || null
  if (v.data.sender_name !== undefined) updates.sender_name = v.data.sender_name || null
  if (v.data.reply_to_email !== undefined) updates.reply_to_email = v.data.reply_to_email || null
  if (v.data.postmark_stream_id !== undefined) updates.postmark_stream_id = v.data.postmark_stream_id || null

  const { data, error } = await db
    .from('event_hosts')
    .update(updates)
    .eq('id', host.id)
    .select(HOST_COLS)
    .single()
  if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 })
  return NextResponse.json({ success: true, data })
}

const HOST_HAS_SENT_EMAIL =
  "This host has sent emails, which are kept as the record of what went out, so the host can't be deleted."

export async function DELETE(_request, props) {
  const params = await props.params
  const g = await gate()
  if (g.error) return g.error
  const db = createServerClient()
  const host = await loadHostForOrg(db, params.id, g.orgId)
  if (!host) return NextResponse.json({ success: false, error: 'Host not found' }, { status: 404 })
  // race_events.host_id is ON DELETE SET NULL (mig 381), so any events assigned
  // to this host revert to internal/UN1T (Revolut) automatically — no orphaned
  // FK, no broken checkout. The host's own Stripe connected account is NOT
  // touched: it lives on Stripe and belongs to them, not us. We only drop our
  // row (the payee record + fee config).
  //
  // HOST-EMAILS.2 — host_campaigns.host_id cascades, and mig 593b's
  // host_campaigns_block_sent_delete trigger refuses to delete any campaign
  // that is not a draft or scheduled (its send rows and clicks are the record
  // of what went out). So a host that has ever sent email cannot be deleted,
  // by design: say so up front rather than let the cascade answer with the
  // trigger's raw 500. The 23514 mapping covers a campaign that starts sending
  // between this read and the delete.
  const { count: sentCampaigns, error: sentErr } = await db
    .from('host_campaigns')
    .select('id', { count: 'exact', head: true })
    .eq('host_id', host.id)
    .not('status', 'in', '(draft,scheduled)')
  if (sentErr) return NextResponse.json({ success: false, error: sentErr.message }, { status: 500 })
  if (sentCampaigns > 0) return NextResponse.json({ success: false, error: HOST_HAS_SENT_EMAIL }, { status: 409 })
  // HIREFEE.1/.2 — a host with a fee row that records anything (money
  // charged, owed or in flight, or an attempt's history) is kept. A failed
  // read refuses.
  const feeBlock = await readFeeDeleteBlock(db, { hostId: host.id })
  if (!feeBlock.ok) {
    logError('host-delete', 'hire fee read failed', { hostId: host.id })
    return NextResponse.json({ success: false, error: 'Could not check this host. Please try again.' }, { status: 500 })
  }
  if (feeBlock.blocked) return NextResponse.json({ success: false, error: HOST_FEE_ON_RECORD_MESSAGE }, { status: 409 })
  // HIREFEE.2 — mig 900: the fee key is RESTRICT, so the host's rows that
  // record nothing (pending or skipped, never attempted, no payment) are
  // removed here first; any other row makes the delete below a 409.
  const removed = await removeUnrecordedFees(db, { hostId: host.id })
  if (!removed.ok) {
    logError('host-delete', 'removing the host\'s unrecorded hire fee rows failed', { hostId: host.id, code: removed.error?.code ?? null })
    return NextResponse.json({ success: false, error: 'Could not delete this host. Please try again.' }, { status: 500 })
  }
  const { error } = await db.from('event_hosts').delete().eq('id', host.id)
  // HIREFEE.1/.2 — a fee charged after the check (mig 896, HF001) or a fee
  // row made after the removal (mig 900, 23503) makes the database refuse the
  // delete; same answer as the check.
  if (isFeeDeleteRefusal(error)) return NextResponse.json({ success: false, error: HOST_FEE_ON_RECORD_MESSAGE }, { status: 409 })
  if (error?.code === '23514') return NextResponse.json({ success: false, error: HOST_HAS_SENT_EMAIL }, { status: 409 })
  if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 })
  return NextResponse.json({ success: true })
}
