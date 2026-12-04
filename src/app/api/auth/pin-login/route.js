// STUDIO-PIN.2 — POST /api/auth/pin-login
//
// The PIN entry point for studio devices (Mac shell, paired iPads).
// Validates every layer of the studio-device gate, in order:
//
//   1. Body shape — Zod
//   2. Device token — paired and not revoked
//   3. Trusted IP   — source IP is in the location's CIDR list
//   4. Device lock  — 5-strikes-in-15-min cooldown not active
//   5. PIN match    — finds the staffer by PIN-hash comparison, among
//                     the people who can work at the device's studio
//
// Every attempt — success or failure — writes one row to
// pin_login_attempts. That table drives both the per-device lockout
// counter (read on the next attempt) and the admin "recent activity"
// view at /admin/studio-devices (built in PR 0.2 alongside this route).
//
// An attempt that reaches the PIN match is on the record BEFORE the
// match runs: it is written as wrong_pin and changed to success only
// when the PIN matches. The match is slow, so attempts can overlap;
// each one counts against the others from the moment it is written,
// and the five-wrong-PINs limit holds however they are timed.
//
// Session issuance (issuing a Supabase session cookie or a custom JWT
// the client can use) is deferred to PR 0.3 — that PR also builds the
// idle-timer + PIN-overlay component and decides whether we go custom
// JWT or use Supabase's session-minting primitive. This route's job
// for PR 0.2 is to gate-keep correctly and produce the audit row;
// downstream PRs will wire up the actual session.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createServerClient } from '@/lib/supabase'
import { validateBody } from '@/lib/validate'
import { findProfileByPin, isValidPinFormat, PinAmbiguousError } from '@/lib/studio-pin'
import {
  findDeviceByToken,
  getDeviceLockoutState,
} from '@/lib/studio-devices'
import {
  extractClientIp,
  isTrustedIpForLocation,
} from '@/lib/trusted-ips'
import {
  mintStudioSession,
  cookieAttributes,
  COOKIE_NAME as STUDIO_COOKIE_NAME,
} from '@/lib/studio-session'
import { logWarn } from '@/lib/log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// PIN body validation is on top of isValidPinFormat. Keep the 4-digit
// rule in one place — Zod's refine() lets us reuse the predicate so
// "what counts as a valid PIN" lives in studio-pin.js.
const Body = z.object({
  device_token: z.string().min(16).max(256),
  pin: z.string().refine(isValidPinFormat, 'PIN must be exactly 4 digits'),
  // STUDIO-NATIVE-PIN — native callers set this to also receive a real
  // Supabase session (access+refresh) in the response body. Web omits it.
  mint_session: z.boolean().optional(),
})

async function logAttempt(db, {
  deviceId, sourceIp, outcome, matchedProfile, userAgent,
}) {
  try {
    await db.from('pin_login_attempts').insert({
      device_id: deviceId,
      source_ip: sourceIp,
      outcome,
      matched_profile: matchedProfile,
      user_agent: userAgent,
    })
  } catch (err) {
    // Audit failures must NOT block the actual response. Log + carry on.
    logWarn('pin-login', 'attempt log failed', { err })
  }
}

// Put an attempt on the record ahead of its PIN match. Unlike the audit
// rows above this one must not fail quietly: the lockout counts it.
async function reserveAttempt(db, { deviceId, sourceIp, userAgent }) {
  const { data, error } = await db
    .from('pin_login_attempts')
    .insert({
      device_id: deviceId,
      source_ip: sourceIp,
      outcome: 'wrong_pin',
      matched_profile: null,
      user_agent: userAgent,
    })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  return data.id
}

// Give a reserved attempt its real outcome. A row that cannot be changed
// stays wrong_pin, which only ever counts against the device.
async function settleAttempt(db, attemptId, patch) {
  try {
    const { error } = await db.from('pin_login_attempts').update(patch).eq('id', attemptId)
    if (error) throw new Error(error.message)
  } catch (err) {
    logWarn('pin-login', 'attempt update failed', { err })
  }
}

// Take back a reserved attempt whose PIN was never judged (a server
// error before the match answered), so an outage does not lock a device.
async function releaseAttempt(db, attemptId) {
  try {
    const { error } = await db.from('pin_login_attempts').delete().eq('id', attemptId)
    if (error) throw new Error(error.message)
  } catch (err) {
    logWarn('pin-login', 'attempt release failed', { err })
  }
}

export async function POST(request) {
  // -- 0. Source IP must be discoverable. No IP, no PIN flow.
  const sourceIp = extractClientIp(request)
  if (!sourceIp) {
    return NextResponse.json(
      { success: false, error: 'Could not determine source IP' },
      { status: 400 },
    )
  }
  const userAgent = request.headers.get('user-agent')?.slice(0, 500) || null
  const db = createServerClient()

  // -- 1. Body shape.
  const validation = await validateBody(request, Body)
  if (!validation.ok) return validation.response
  const { device_token, pin, mint_session } = validation.data

  // -- 2. Device token must resolve to a paired, non-revoked device.
  let device
  try {
    device = await findDeviceByToken({ db, token: device_token })
  } catch (err) {
    logWarn('pin-login', 'device lookup failed', { err })
    return NextResponse.json(
      { success: false, error: 'Server error' },
      { status: 500 },
    )
  }
  if (!device) {
    await logAttempt(db, {
      deviceId: null, sourceIp, outcome: 'unknown_device',
      matchedProfile: null, userAgent,
    })
    // Don't reveal which gate failed — same message as wrong PIN /
    // wrong IP / locked device. An attacker should learn nothing
    // from the response shape.
    return NextResponse.json(
      { success: false, error: 'Not allowed' },
      { status: 403 },
    )
  }

  // -- 3. Trusted-IP check, scoped to the device's location.
  let ipOk
  try {
    ipOk = await isTrustedIpForLocation({
      db, locationId: device.location_id, sourceIp,
    })
  } catch (err) {
    logWarn('pin-login', 'trusted-ip check failed', { err })
    return NextResponse.json(
      { success: false, error: 'Server error' },
      { status: 500 },
    )
  }
  if (!ipOk) {
    await logAttempt(db, {
      deviceId: device.id, sourceIp, outcome: 'untrusted_ip',
      matchedProfile: null, userAgent,
    })
    return NextResponse.json(
      { success: false, error: 'Not allowed' },
      { status: 403 },
    )
  }

  // -- 4. Per-device lockout. Check BEFORE the PIN match so a locked
  //       device can't keep adding wrong_pin rows to the window.
  let lockState
  try {
    lockState = await getDeviceLockoutState({ db, deviceId: device.id })
  } catch (err) {
    logWarn('pin-login', 'lockout check failed', { err })
    return NextResponse.json(
      { success: false, error: 'Server error' },
      { status: 500 },
    )
  }
  if (lockState.locked) {
    await logAttempt(db, {
      deviceId: device.id, sourceIp, outcome: 'device_locked',
      matchedProfile: null, userAgent,
    })
    return NextResponse.json(
      { success: false, error: 'Device temporarily locked. Try again in a few minutes.', retry_after: lockState.retryAfter },
      { status: 429 },
    )
  }

  // -- 4b. Put this attempt on the record, then read the lockout again
  //        with it in place. Attempts that arrive together passed the
  //        check above together; here each sees the others, so no more
  //        than the limit are ever matched. One that finds the limit
  //        reached stops unmatched and is recorded as a locked try.
  let attemptId = null
  try {
    attemptId = await reserveAttempt(db, { deviceId: device.id, sourceIp, userAgent })
    lockState = await getDeviceLockoutState({
      db, deviceId: device.id, excludeAttemptId: attemptId,
    })
  } catch (err) {
    logWarn('pin-login', 'attempt reservation failed', { err })
    if (attemptId !== null) await releaseAttempt(db, attemptId)
    return NextResponse.json(
      { success: false, error: 'Server error' },
      { status: 500 },
    )
  }
  if (lockState.locked) {
    await settleAttempt(db, attemptId, { outcome: 'device_locked' })
    return NextResponse.json(
      { success: false, error: 'Device temporarily locked. Try again in a few minutes.', retry_after: lockState.retryAfter },
      { status: 429 },
    )
  }

  // -- 5. PIN match among the people who can work at the device's
  //       studio (PINSCOPE.1: a member there, an org admin of its
  //       organisation, or the master), never the whole estate. A PIN
  //       two candidates share is refused like a wrong PIN, not settled
  //       by row order. findProfileByPin throws if more than safetyCap
  //       candidates hold live PINs.
  let matched
  try {
    matched = await findProfileByPin({ db, pin, locationId: device.location_id })
  } catch (err) {
    if (err instanceof PinAmbiguousError) {
      // The reserved row already says wrong_pin.
      logWarn('pin-login', 'pin held by more than one candidate', { deviceId: device.id })
      return NextResponse.json(
        { success: false, error: 'Not allowed' },
        { status: 403 },
      )
    }
    logWarn('pin-login', 'pin match failed', { err })
    await releaseAttempt(db, attemptId)
    return NextResponse.json(
      { success: false, error: 'Server error' },
      { status: 500 },
    )
  }
  if (!matched) {
    // Wrong PIN: the reserved row already says so.
    return NextResponse.json(
      { success: false, error: 'Not allowed' },
      { status: 403 },
    )
  }

  // -- Success. Stamp last_seen_at on the device + write the audit row.
  // Both are fire-and-forget — failures don't block the response.
  try {
    await db.from('studio_devices')
      .update({ last_seen_at: new Date().toISOString() })
      .eq('id', device.id)
  } catch (err) {
    logWarn('pin-login', 'last_seen_at update failed', { err })
  }

  // Pull the staffer's home_screen_path so the client knows where to
  // navigate after PIN unlock. Single read; minor extra latency vs
  // baking it into findProfileByPin, traded for keeping that helper
  // focused on the match.
  const { data: profile } = await db
    .from('profiles')
    .select('home_screen_path')
    .eq('id', matched.id)
    .single()

  await settleAttempt(db, attemptId, { outcome: 'success', matched_profile: matched.id })

  // STUDIO-PIN.3 — mint the studio_session cookie. Carries the
  // profile id + device id + location id, signed with
  // STUDIO_SESSION_SECRET (or the service-role key as fallback). The
  // cookie is HttpOnly so the client can't read it; it's sent back to
  // the server on every subsequent request and validated by
  // auth.js's getCurrentUser pipeline.
  const cookie = mintStudioSession({
    profileId: matched.id,
    deviceId: device.id,
    locationId: device.location_id,
  })

  const payload = {
    success: true,
    profile: {
      id: matched.id,
      full_name: matched.full_name,
      home_screen_path: profile?.home_screen_path || '/dashboard',
    },
    device: {
      id: device.id,
      kind: device.device_kind,
      label: device.label,
      location_id: device.location_id,
    },
  }

  // STUDIO-NATIVE-PIN — native (iPad) callers can't use the studio_session
  // cookie (no cookie jar; they read Supabase directly), so when
  // mint_session is set we ALSO mint a real Supabase session and return
  // the tokens in the body. The web kiosk omits the flag and the response
  // is byte-identical to before (cookie only).
  if (mint_session) {
    try {
      const { mintSupabaseSession } = await import('@/lib/studio-session-mint')
      const tokens = await mintSupabaseSession({ admin: db, profileId: matched.id })
      payload.access_token = tokens.access_token
      payload.refresh_token = tokens.refresh_token
    } catch (err) {
      logWarn('pin-login', 'session mint failed', { err })
      return NextResponse.json(
        { success: false, error: 'Could not start session. Try again.' },
        { status: 500 },
      )
    }
  }

  const response = NextResponse.json(payload)
  response.headers.append(
    'Set-Cookie',
    `${STUDIO_COOKIE_NAME}=${cookie}; ${cookieAttributes()}`,
  )
  return response
}
