// POST /api/public/host-password-reset — HOSTSETUP.1
//
// "Forgot password?" on the host login page. Body { email }. Public: the
// person has no session, which is the point.
//
// ONE ANSWER. Once the body is a well-formed email, the answer is always
// 200 with the same sentence: an unknown address, a staff address, a removed
// host login, a spent email budget and a failed send all read exactly like a
// sent link, and the lookup and the send run AFTER the response (after()), so
// the time the answer takes says nothing either. Who actually gets a link is
// decided in src/lib/host-password-reset.js.
//
// Budgets, both failing open (a limiter that cannot be read stops nobody):
//   - per address (getClientIp), keyed on the organisation the request's
//     hostname resolves to: 5 in 15 minutes, then 429. That answer is about
//     the caller's address, not the email, so it tells nothing.
//   - per email (a fingerprint, never the address): 3 an hour, then the same
//     200 and nothing is sent.
import { NextResponse, after } from 'next/server'
import { z } from 'zod'
import { createServerClient } from '@/lib/supabase'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'
import { validateBody } from '@/lib/validate'
import { resolveTenantOrgId } from '@/lib/tenant-domains-edge'
import {
  HOST_RESET_EMAIL_LIMIT, HOST_RESET_GENERIC_MESSAGE, HOST_RESET_IP_LIMIT,
  normalizeResetEmail, resetEmailFingerprint, sendHostPasswordReset,
} from '@/lib/host-password-reset'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const BodySchema = z.object({ email: z.string().trim().email().max(320) })

const generic = () => NextResponse.json({ success: true, data: { message: HOST_RESET_GENERIC_MESSAGE } })

export async function POST(request) {
  const db = createServerClient()

  // The tenant as the route resolves it (an organisation id), never a
  // spelling the caller typed; the CRM host has none.
  let tenant = 'platform'
  try { tenant = (await resolveTenantOrgId(request.headers.get('host') || '', { db })) || 'platform' } catch { /* platform */ }
  const ipLimit = await checkRateLimit(db, `host-pw-reset:${tenant}:ip:${getClientIp(request)}`, HOST_RESET_IP_LIMIT)
  if (!ipLimit.allowed) return rateLimitResponse(ipLimit)

  const validation = await validateBody(request, BodySchema)
  if (!validation.ok) return validation.response
  const email = normalizeResetEmail(validation.data.email)

  const emailLimit = await checkRateLimit(db, `host-pw-reset:email:${resetEmailFingerprint(email)}`, HOST_RESET_EMAIL_LIMIT)
  if (emailLimit.allowed) after(() => sendHostPasswordReset(db, email))
  return generic()
}
