// src/app/api/account/whatsapp-test-number/route.js
// MCPWABROADCAST.2 — the CALLER's own WhatsApp number for broadcast test
// messages (public.staff_whatsapp_test_numbers, mig 883).
//
//   GET    → { number }            the number as stored (E.164 digits), or null
//   PUT    { phone } → { number }  set or replace it
//   DELETE → { number: null }      remove it
//
// This route is the ONLY writer of that table, and that is the point: the
// staff MCP tool `send_whatsapp_broadcast_test` can send to this number and
// nowhere else, so the number must be one no agent can set. An OAuth token
// opens /api/mcp only (src/proxy.js, getCurrentUser), so an agent cannot call
// this route; and a master's "View as" or a support session is refused, so
// nobody sets someone else's number for them.
//
// SCOPE: service-role client, so `.eq('profile_id', user.id)` IS the gate. No
// id parameter exists: nobody can read or set another person's number.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { withAuth } from '@/lib/with-auth'
import { validateBody } from '@/lib/validate'
import { waPhoneFromPhone } from '@/lib/phone-validate'
import { logError } from '@/lib/log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'no-store' }
const Schema = z.object({ phone: z.string().trim().min(1).max(40) })

const json = (body, status = 200) => NextResponse.json(body, { status, headers: NO_STORE })
const actingAsSomeoneElse = (user) => !!(user?.impersonatingFrom || user?.supportSession)
const notYours = () => json({ success: false, error: 'Only the person themselves can change their test number.' }, 403)

export const GET = withAuth({ permission: null, location: false }, async ({ user, db }) => {
  const { data, error } = await db.from('staff_whatsapp_test_numbers')
    .select('wa_phone')
    .eq('profile_id', user.id)
    .maybeSingle()
  if (error) {
    logError('whatsapp-test-number', 'read failed', { err: error })
    return json({ success: false, error: 'Could not read your test number.' }, 500)
  }
  return json({ success: true, data: { number: data?.wa_phone ?? null } })
})

export const PUT = withAuth({ permission: null, location: false }, async ({ user, db, request }) => {
  if (actingAsSomeoneElse(user)) return notYours()
  const validation = await validateBody(request, Schema)
  if (!validation.ok) return validation.response
  const number = waPhoneFromPhone(validation.data.phone)
  if (!number) {
    return json({ success: false, error: 'Enter a mobile number, with its country code if it is not Irish or UK (for example +353 87 123 4567).' }, 400)
  }
  const { error } = await db.from('staff_whatsapp_test_numbers')
    .upsert({ profile_id: user.id, wa_phone: number, set_at: new Date().toISOString() }, { onConflict: 'profile_id' })
  if (error) {
    logError('whatsapp-test-number', 'save failed', { err: error })
    return json({ success: false, error: 'Could not save your test number.' }, 500)
  }
  return json({ success: true, data: { number } })
})

export const DELETE = withAuth({ permission: null, location: false }, async ({ user, db }) => {
  if (actingAsSomeoneElse(user)) return notYours()
  const { error } = await db.from('staff_whatsapp_test_numbers').delete().eq('profile_id', user.id)
  if (error) {
    logError('whatsapp-test-number', 'remove failed', { err: error })
    return json({ success: false, error: 'Could not remove your test number.' }, 500)
  }
  return json({ success: true, data: { number: null } })
})
