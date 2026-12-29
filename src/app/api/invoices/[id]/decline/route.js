// POST /api/invoices/[id]/decline
//
// Owner/master only, contractor's location only. Body: { reason }.
// Reason is required — the whole point is "tell the contractor what
// to fix". Caps at 1000 chars to keep the email body sane.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { withAuth } from '@/lib/with-auth'
import { hasPermissionForLocation } from '@/lib/permissions'
import { APPROVAL_CATEGORY_PERMISSION } from '@shared/permissions'
import { validateBody } from '@/lib/validate'
import { tellContractor } from '@/lib/contractor-invoice-outcome'
import { logError } from '@/lib/log'

export const runtime = 'nodejs'

const DeclineSchema = z.object({
  reason: z.string().trim().min(1, 'Reason is required').max(1000),
})

// withAuth only signs the caller in (the same 401); the body, the invoice, the
// permission at its studio (404) and the status 409 stay by hand, in order.
export const POST = withAuth({ permission: null, location: false }, async ({ user, db, request, params }) => {

  const validation = await validateBody(request, DeclineSchema)
  if (!validation.ok) return validation.response
  const { reason } = validation.data

  const { data: inv, error: loadErr } = await db
    .from('contractor_invoices')
    .select('id, contractor_id, location_id, status')
    .eq('id', params?.id)
    .single()
  if (loadErr || !inv) {
    return NextResponse.json({ success: false, error: 'Invoice not found' }, { status: 404 })
  }

  // Auth FIRST — before the status check — so a non-owner can't probe an
  // invoice's existence or state. 404 (not 403) to avoid the existence leak.
  // APPROVALS-PERCAT.1 — permission is the only gate. 404 (not 403)
  // preserves the IDOR posture: a caller without rights can't tell the
  // invoice exists.
  if (!hasPermissionForLocation(user, inv.location_id, APPROVAL_CATEGORY_PERMISSION.contractor_invoices)) {
    return NextResponse.json({ success: false, error: 'Invoice not found' }, { status: 404 })
  }

  if (inv.status !== 'submitted') {
    return NextResponse.json(
      { success: false, error: `Cannot decline an invoice in '${inv.status}' state.` },
      { status: 409 }
    )
  }

  const now = new Date().toISOString()
  const { data: declined, error: updErr } = await db
    .from('contractor_invoices')
    .update({
      status: 'declined',
      reviewed_by: user.id,
      reviewed_at: now,
      decline_reason: reason,
    })
    .eq('id', params.id)
    .eq('status', 'submitted')
    .select()
    .single()
  if (updErr) {
    logError('invoice-decline', 'decline update failed', { invoiceId: inv.id, code: updErr.code || null, err: updErr.message })
    return NextResponse.json({ success: false, error: 'Could not decline the invoice. Try again.' }, { status: 400 })
  }
  if (!declined) {
    return NextResponse.json(
      { success: false, error: 'Invoice was already actioned by someone else.' },
      { status: 409 }
    )
  }

  const warnings = []
  const { emailed } = await tellContractor(db, declined, 'declined')
  if (!emailed) warnings.push('The email could not be sent. The contractor sees the reason when they open Invoices.')

  return NextResponse.json({
    success: true,
    data: declined,
    ...(warnings.length > 0 ? { warnings } : {}),
  })
})
