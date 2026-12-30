// GET / PUT /api/churn-radar/digest-settings
//
// RADAR-DIGEST.1 — read + edit the email recipients for the weekly
// churn-radar digest. Recipients live in locations.churn_digest_
// recipients (text[]); an empty list means the digest is off.
//
// Access: churn_radar permission (owner + manager + head_coach by default).

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { hasPermission } from '@/lib/permissions'
import { withAuth } from '@/lib/with-auth'
import { logError } from '@/lib/log'
import { validateBody } from '@/lib/validate'

// recipients is optional — an empty array is valid (disables the digest)
const DigestSettingsSchema = z.object({
  recipients: z.array(z.string()).optional(),
})

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const MAX_RECIPIENTS = 20

// withAuth signs the caller in; this keeps churn_radar at the active studio
// (403 'Forbidden') and the active studio (400) in their old words.
// Returns { locationId } or { error: NextResponse }.
function guard(user) {
  if (!hasPermission(user, 'churn_radar')) {
    return { error: NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 }) }
  }
  const locationId = user.activeLocation?.id
  if (!locationId) {
    return { error: NextResponse.json({ success: false, error: 'No active location' }, { status: 400 }) }
  }
  return { locationId }
}

export const GET = withAuth({ permission: null, location: false }, async ({ user, db }) => {
  const g = guard(user)
  if (g.error) return g.error
  const { data, error } = await db
    .from('locations')
    .select('churn_digest_recipients')
    .eq('id', g.locationId)
    .single()
  if (error) {
    logError('churn-digest-settings', 'recipients read failed', { locationId: g.locationId, err: error })
    return NextResponse.json({ success: false, error: 'Could not load the digest settings.' }, { status: 500 })
  }
  return NextResponse.json({
    success: true,
    data: { recipients: data?.churn_digest_recipients || [] },
  })
})

export const PUT = withAuth({ permission: null, location: false }, async ({ user, db, request }) => {
  const g = guard(user)
  if (g.error) return g.error

  const v = await validateBody(request, DigestSettingsSchema, { allowEmpty: true })
  if (!v.ok) return v.response
  const body = v.data
  const raw = Array.isArray(body?.recipients) ? body.recipients : []

  // Sanitise: trim, lowercase, validate shape, dedupe.
  const seen = new Set()
  const recipients = []
  for (const r of raw) {
    if (typeof r !== 'string') continue
    const email = r.trim().toLowerCase()
    if (!email) continue
    if (!EMAIL_RE.test(email)) {
      return NextResponse.json(
        { success: false, error: `Not a valid email address: ${r}` },
        { status: 400 },
      )
    }
    if (seen.has(email)) continue
    seen.add(email)
    recipients.push(email)
  }
  if (recipients.length > MAX_RECIPIENTS) {
    return NextResponse.json(
      { success: false, error: `Too many recipients (max ${MAX_RECIPIENTS})` },
      { status: 400 },
    )
  }

  const { error } = await db
    .from('locations')
    .update({ churn_digest_recipients: recipients })
    .eq('id', g.locationId)
  if (error) {
    logError('churn-digest-settings', 'recipients update failed', { locationId: g.locationId, err: error })
    return NextResponse.json({ success: false, error: 'Could not save the digest settings.' }, { status: 500 })
  }
  return NextResponse.json({ success: true, data: { recipients } })
})
