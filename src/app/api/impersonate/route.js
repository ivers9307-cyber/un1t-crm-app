// POST /api/impersonate { target_user_id, reason? }
// POST /api/impersonate/stop  (separate route)
//
// Master-only. Starts an impersonation session — sets the
// un1t_impersonate cookie and writes an open row to
// impersonation_log. Subsequent requests through getCurrentUser()
// will return the target's profile/locations/permissions while the
// underlying auth session remains the master's.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { headers } from 'next/headers'
import { startImpersonation } from '@/lib/impersonation'
import { withAuth } from '@/lib/with-auth'
import { logAuditEvent } from '@/lib/audit'
import { validateBody } from '@/lib/validate'
import { logError } from '@/lib/log'

export const runtime = 'nodejs'

// The fixed refusals startImpersonation throws; anything else it throws is
// database text, logged and answered with the generic line.
const START_REFUSALS = new Set([
  'Only master accounts can start an impersonation session.',
  'Cannot impersonate yourself.',
  'Target user not found.',
])

const Body = z.object({
  target_user_id: z.string().uuid(),
  reason: z.string().max(500).nullable().optional(),
})

// withAuth only signs the caller in. The real-master check (including the
// already-impersonating case), the body, the self check and the target read
// all run by hand below, in the order they always have.
export const POST = withAuth({ permission: null, location: false }, async ({ user, db, request }) => {

  // The REAL underlying session must be a master. When already
  // impersonating, the visible `user` is the target — but we know
  // the master's id via impersonatingFrom and trust that as the
  // signal. This lets a master cycle through users without first
  // hitting Stop (startImpersonation closes the prior log row
  // implicitly).
  const realMasterId = user.impersonatingFrom?.masterId || (user.role === 'master' ? user.id : null)
  if (!realMasterId) {
    return NextResponse.json({ success: false, error: 'Master only' }, { status: 403 })
  }

  const validation = await validateBody(request, Body)
  if (!validation.ok) return validation.response
  const parsed = { data: validation.data }

  if (parsed.data.target_user_id === realMasterId) {
    return NextResponse.json({ success: false, error: 'Cannot impersonate yourself.' }, { status: 400 })
  }

  // Sanity-check target exists + is active. RLS on profiles allows
  // master to read everyone via private.auth_is_master().
  const { data: target, error: tErr } = await db
    .from('profiles')
    .select('id, full_name, role, active, is_service_account')
    .eq('id', parsed.data.target_user_id)
    .single()
  // MCPAGENT.1 — a studio agent's identity row is nobody to view as.
  if (tErr || !target || target.is_service_account === true) {
    return NextResponse.json({ success: false, error: 'Target user not found.' }, { status: 404 })
  }

  const h = await headers()
  const ip = h.get('x-forwarded-for')?.split(',')[0]?.trim() || null
  const userAgent = h.get('user-agent') || null

  try {
    const result = await startImpersonation({
      masterProfile: { id: realMasterId, role: 'master' },
      targetUserId: parsed.data.target_user_id,
      reason: parsed.data.reason || null,
      ip, userAgent,
    })

    // AUDIT-EXPAND.1 — impersonation start. Actor is the REAL
    // master (not the visible user, which is the target). The
    // reason is captured in details since it's typed at start
    // time but not surfaced anywhere else.
    await logAuditEvent({
      category: 'auth',
      action: 'auth.impersonate_start',
      actor: { id: realMasterId },
      target: {
        id: target.id,
        label: target.full_name,
        resource: `profiles/${target.id}`,
      },
      details: {
        reason: parsed.data.reason || null,
        target_role: target.role,
      },
      request,
    })

    return NextResponse.json({ success: true, ...result })
  } catch (e) {
    const known = START_REFUSALS.has(e?.message)
    if (!known) logError('impersonate', 'start failed', { masterId: realMasterId, err: e?.message || String(e) })
    return NextResponse.json({ success: false, error: known ? e.message : 'Impersonation failed' }, { status: 500 })
  }
})
