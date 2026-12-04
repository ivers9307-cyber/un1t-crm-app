// STUDIO-PIN.2 — POST/DELETE /api/auth/set-pin
//
// Staff manage their own PIN here. Set / change / clear — all
// require an active web session (i.e. the staffer is logged in via
// email + password). The route uses the service-role client only
// for the write (RLS would block any anon-client update of pin_hash
// anyway); identity comes from the authenticated session.
//
// PIN uniqueness is enforced by the UNIQUE index on profiles.pin_hash
// (because hashes are different even for the same PIN — sigh — we
// also do an in-app check against the cleartext PIN by looking for
// another profile whose pin_hash verifies under this PIN). Without
// the in-app check we'd let two staffers pick the same PIN, since
// their hashes wouldn't collide.
//
// PINSCOPE.1 — that check is per ORGANISATION now: it compares against the
// PIN holders who can work anywhere in the orgs the caller reaches (a PIN
// may repeat between tenants, never inside one; the master's pool is the
// whole estate). A refusal says a PIN is taken, which is an oracle, so POST
// is rate-limited per user: an estate-wide 409 used to let any signed-in
// staffer walk all 10,000 PINs and learn which existed. The limit is the
// control here, so it refuses when it cannot be read; the refusal is one
// generic line; and each refusal is written to the audit log, never with
// the PIN.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createServerClient } from '@/lib/supabase'
import { getCurrentUser } from '@/lib/auth'
import { validateBody } from '@/lib/validate'
import { hashPin, isValidPinFormat, verifyPin, pinHoldersInOrgs } from '@/lib/studio-pin'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { logAuditEvent } from '@/lib/audit'

// Five tries per quarter hour and ten per day: enough to pick a PIN after
// a few clashes, far too few to enumerate the 10,000. Each bucket has its
// own key, and both refuse when the limiter cannot be read.
const SET_PIN_LIMITS = [
  { key: 'set-pin', max: 5, windowMs: 15 * 60_000 },
  { key: 'set-pin-day', max: 10, windowMs: 24 * 60 * 60_000 },
]

// One line for every PIN that is refused, whatever the reason.
const PIN_REFUSED = 'That PIN cannot be used. Please pick another.'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const Body = z.object({
  pin: z.string().refine(isValidPinFormat, 'PIN must be exactly 4 digits'),
})

// STUDIO-PIN.3 — separate body schema for the home_screen_path PATCH.
// Same /account form, different intent; keep them on dedicated HTTP
// verbs so the validation surface stays narrow.
const PathBody = z.object({
  home_screen_path: z.string()
    .min(1)
    .max(120)
    .regex(/^\/[A-Za-z0-9/_\-]*$/, 'Must be a relative path starting with /'),
})

/**
 * Check whether the PIN is already taken by some OTHER profile in the
 * caller's uniqueness pool: the PIN holders who can work anywhere in the
 * organisations the caller reaches (PINSCOPE.1). A master reaches every
 * active organisation, so a master's PIN stays unique estate-wide.
 */
async function pinTakenByOther(db, { pin, user }) {
  const orgIds = [
    ...(user.locations || []).map((l) => l?.organization_id),
    ...(user.orgAdminOrgIds || []),
  ].filter(Boolean)
  const holders = await pinHoldersInOrgs({ db, orgIds })
  for (const p of holders) {
    if (p.id === user.id) continue
    if (await verifyPin(pin, p.pin_hash)) return true
  }
  return false
}

export async function POST(request) {
  const user = await getCurrentUser()
  if (!user) {
    return NextResponse.json({ success: false, error: 'Unauthorised' }, { status: 401 })
  }

  const validation = await validateBody(request, Body)
  if (!validation.ok) return validation.response
  const { pin } = validation.data

  const db = createServerClient()

  for (const { key, max, windowMs } of SET_PIN_LIMITS) {
    const limit = await checkRateLimit(db, `${key}:${user.id}`, { max, windowMs, failClosed: true })
    if (!limit.allowed) {
      return rateLimitResponse(limit, 'Too many PIN changes. Please try again later.')
    }
  }

  // In-app uniqueness check — see file-level comment.
  try {
    if (await pinTakenByOther(db, { pin, user })) {
      await logAuditEvent({
        category: 'auth',
        action: 'auth.pin_set_refused',
        actor: { id: user.id },
        target: { id: user.id, resource: `profiles/${user.id}` },
        request,
      })
      return NextResponse.json({ success: false, error: PIN_REFUSED }, { status: 400 })
    }
  } catch (e) {
    return NextResponse.json({ success: false, error: e.message }, { status: 500 })
  }

  // Hash + persist. UNIQUE constraint on pin_hash is hash-level
  // uniqueness only (different salts → different hashes for the same
  // PIN) and won't help here; pinTakenByOther is the actual gate.
  const hash = await hashPin(pin)
  const { error: updErr } = await db
    .from('profiles')
    .update({ pin_hash: hash, pin_set_at: new Date().toISOString() })
    .eq('id', user.id)
  if (updErr) {
    return NextResponse.json({ success: false, error: updErr.message }, { status: 500 })
  }

  return NextResponse.json({ success: true })
}

export async function DELETE() {
  const user = await getCurrentUser()
  if (!user) {
    return NextResponse.json({ success: false, error: 'Unauthorised' }, { status: 401 })
  }

  const db = createServerClient()
  const { error } = await db
    .from('profiles')
    .update({ pin_hash: null, pin_set_at: null, pin_failed_count: 0, pin_locked_until: null })
    .eq('id', user.id)
  if (error) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 })
  }
  return NextResponse.json({ success: true })
}

// STUDIO-PIN.3 — PATCH /api/auth/set-pin
//
// Set the staffer's home_screen_path — the URL the Mac shell / iPad
// loads after PIN unlock. Lives on the same route because it's
// adjacent in /account UX (both manage what happens at studio
// login). Separate verb keeps the validation surface narrow.
export async function PATCH(request) {
  const user = await getCurrentUser()
  if (!user) {
    return NextResponse.json({ success: false, error: 'Unauthorised' }, { status: 401 })
  }

  const validation = await validateBody(request, PathBody)
  if (!validation.ok) return validation.response

  const db = createServerClient()
  const { error } = await db
    .from('profiles')
    .update({ home_screen_path: validation.data.home_screen_path })
    .eq('id', user.id)
  if (error) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 })
  }
  return NextResponse.json({ success: true })
}
