// withMemberAuth — the member app's route wrapper (MEMBER-MEMBERSHIP.1), the
// member twin of withAuth (src/lib/with-auth.js, staff sessions only) and
// withHostAuth (src/lib/with-host-auth.js, host sessions only).
//
//   export const GET = withMemberAuth(async ({ contact, db, request, params }) => { … })
//
// It resolves the member from their own Supabase access token
// (resolveCustomerContact: Bearer JWT → auth user → the contacts row whose
// user_id is that user), answers 401 without one (no token, a bad token, or a
// signed-in person with no contact row: the same answer the older /api/me/*
// routes give), resolves `params`, and catches a throwing handler with a fixed
// 500, logged, so database text never reaches the phone.
//
// `contact` is the member's OWN row ({ id, location_id, max_hr_override, dob })
// and nothing in the request chooses it: a handler reads and writes for
// `contact.id` only, and never takes a contact, a person or a studio from the
// query string or the body.
import { NextResponse } from 'next/server'
import { resolveCustomerContact } from './customer-auth'
import { createServerClient } from './supabase'
import { logError } from './log'

export function withMemberAuth(handler) {
  if (typeof handler !== 'function') throw new TypeError('withMemberAuth(handler): handler must be a function')
  return async function memberHandler(request, ctx) {
    try {
      const resolved = await resolveCustomerContact(request)
      if (resolved.error || !resolved.contact?.id) {
        return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
      }
      const params = ctx?.params ? await ctx.params : undefined
      return await handler({ contact: resolved.contact, db: createServerClient(), request, params })
    } catch (err) {
      let route = null
      try { route = new URL(request.url).pathname } catch { /* no url */ }
      logError('api', 'member route failed', { route, method: request?.method, err })
      return NextResponse.json({ success: false, error: 'Something went wrong. Try again.' }, { status: 500 })
    }
  }
}
