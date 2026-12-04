// POST /api/staff/[id]/send-password-reset
//
// Master/admin-only: send a password reset email to the named staff
// member. Wraps Supabase's `auth.admin.generateLink({ type: 'recovery' })`
// — same primitive the login page's "Forgot password?" link uses, just
// initiated by an admin against another user.
//
// Use cases:
//   - User missed the original invite email → admin re-sends to give
//     them a fresh link to set their initial password
//   - User forgot their password and wants admin help (or can't access
//     the login flow themselves)
//   - Suspected credential compromise — admin nukes the password and
//     forces a fresh one
//
// The email itself comes from Supabase's built-in template (Auth →
// Email Templates → Reset Password in the Supabase dashboard). To
// brand it via Postmark instead, swap to `auth.admin.generateLink`
// + a Postmark transactional send. Out of scope for v1.

import { NextResponse } from 'next/server'
import { hasRoleAtLocation, hasRoleAtAnyLocation } from '@/lib/auth'
import { withAuth } from '@/lib/with-auth'
import { logError } from '@/lib/log'
import { getAppUrl } from '@/lib/app-url'
import { ADMIN_ROLES } from '@/lib/schemas'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// withAuth only signs the caller in (its 401 'Unauthorized'; was 'Unauthorised').
// The coarse admin check (403), the target (404), the shared-studio overlap
// (404), the email (400) and active (409) keep their order; the one reset
// email is sent exactly as before.
export const POST = withAuth({ permission: null, location: false }, async ({ user, db, params }) => {
  // Master, or ADMIN_ROLES at a location the target staffer works at, can
  // trigger a reset. ROLESWEEP.1c — this is only the coarse pre-check (admin
  // somewhere); the real decision is the overlap below, which counts only the
  // locations where the caller holds ADMIN_ROLES.
  if (!user.isMaster && !hasRoleAtAnyLocation(user, ADMIN_ROLES)) {
    return NextResponse.json({ success: false, error: 'Admin only' }, { status: 403 })
  }

  const { data: target, error: lookupErr } = await db
    .from('profiles')
    .select('id, email, full_name, active, is_service_account, profile_locations(location_id)')
    .eq('id', params.id)
    .single()
  // MCPAGENT.1 — a studio agent's identity row has no login to reset.
  if (lookupErr || !target || target.is_service_account === true) {
    return NextResponse.json({ success: false, error: 'Staff member not found' }, { status: 404 })
  }
  // Service-role read bypasses RLS — an admin must only be able to reset
  // a staffer who shares one of their locations, else a manager could
  // reset ANY user's password estate-wide. 404 (not 403) so the caller
  // can't enumerate which profile ids exist at other locations. Masters
  // bypass (platform-wide).
  if (!user.isMaster) {
    // ROLESWEEP.1c — only locations where the caller is an ADMIN count: a
    // manager at A who is staff at B must not reset a B-only staffer.
    const callerLocations = new Set((user.locations || []).map(l => l.id)
      .filter(id => hasRoleAtLocation(user, id, ADMIN_ROLES)))
    const targetLocations = (target.profile_locations || []).map(l => l.location_id)
    const overlap = targetLocations.some(l => callerLocations.has(l))
    if (!overlap) {
      return NextResponse.json({ success: false, error: 'Staff member not found' }, { status: 404 })
    }
  }
  if (!target.email) {
    return NextResponse.json({
      success: false,
      error: 'No email on file for this staff member.',
    }, { status: 400 })
  }
  if (!target.active) {
    return NextResponse.json({
      success: false,
      error: 'Staff member is deactivated. Reactivate before sending a password reset.',
    }, { status: 409 })
  }

  // Build the redirect URL. Falls back to Supabase's dashboard-configured
  // Site URL if NEXT_PUBLIC_APP_URL isn't set (won't happen in prod but
  // defensive).
  let redirectTo
  try {
    redirectTo = `${getAppUrl()}/reset-password`
  } catch {
    redirectTo = undefined
  }

  // resetPasswordForEmail dispatches the standard Supabase recovery
  // email. The user clicks the link, lands on /reset-password with a
  // recovery token, and sets their new password.
  const { error: sendErr } = await db.auth.resetPasswordForEmail(
    target.email,
    redirectTo ? { redirectTo } : undefined,
  )
  if (sendErr) {
    logError('staff-password-reset', 'reset email failed', { targetId: target.id, err: sendErr })
    return NextResponse.json({
      success: false,
      error: 'Failed to send the reset email. Try again.',
    }, { status: 502 })
  }

  return NextResponse.json({
    success: true,
    sent_to: target.email,
    message: `Password reset email sent to ${target.email}.`,
  })
})
