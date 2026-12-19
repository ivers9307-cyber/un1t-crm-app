// GET /api/mobile/notifications?before=<iso>&limit=<n>
//
// PUSH-HISTORY.1 — the pushes the signed-in person was sent in the last 30
// days, newest first, for the phone's Notifications screen. A push that was
// missed used to be gone; sendPush now keeps one row per person per push
// (public.push_notification_log, mig 915) and this is the only door to them.
//
// WHOSE ROWS: the signed-in person's own, and nobody else's. `profile_id` is
// the session's user id; the request names no person and no studio, so there
// is nothing to pass that could widen it. A row holds what the phone showed,
// which can be a customer's name or the start of a message, and the people
// who saw it are the people it was sent to. Under "View as user" the session
// IS the person being viewed (getCurrentUser), so the list is theirs, as on
// every other /api/mobile route.
//
// No permission key and no studio: every signed-in staff member has a history
// (it is their own), and it spans every studio they were told about.
//
// PAGING: `limit` rows (default DEFAULT_LIMIT, never more than MAX_LIMIT),
// and `next_before` when there are more: the created_at of the last row
// given, to send back as `before`. `before` goes to the query exactly as it
// was received, so the database's own microseconds decide the page boundary.
//
// RETENTION: nothing older than PUSH_HISTORY_DAYS is asked for, so a purge
// that runs late shows nobody an older push.
//
// Answers { success, data: { notifications, next_before } }. A failed read is
// a 500 with a fixed message; the cause goes to the log.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { withAuth } from '@/lib/with-auth'
import { validate } from '@/lib/validate'
import { logError } from '@/lib/log'
import { pushHistoryCutoff } from '@/lib/push-history'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const DEFAULT_LIMIT = 50
export const MAX_LIMIT = 100

// The shape Postgres and JavaScript both write an instant in: a date, a time
// (any number of fractional digits) and a zone. Checked for shape and for
// being a real instant; it is then passed through untouched.
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/

const QuerySchema = z.object({
  before: z.string()
    .refine((v) => ISO_INSTANT.test(v) && !Number.isNaN(Date.parse(v)), 'Must be an ISO 8601 timestamp')
    .optional(),
  limit: z.string()
    .regex(/^\d{1,4}$/, 'Must be a whole number')
    .transform(Number)
    .refine((n) => n >= 1, 'Must be at least 1')
    .optional(),
})

export const GET = withAuth({ permission: null, location: false }, async ({ user, db, request }) => {
  const { searchParams } = new URL(request.url)
  const query = validate({
    before: searchParams.get('before') ?? undefined,
    limit: searchParams.get('limit') ?? undefined,
  }, QuerySchema)
  if (!query.ok) return query.response

  const limit = Math.min(query.data.limit ?? DEFAULT_LIMIT, MAX_LIMIT)
  const before = query.data.before ?? null

  // The table and the columns are written out here, not imported, so
  // check:select-columns reads them against the migrations. Named columns:
  // profile_id and location_id stay on the server.
  let read = db.from('push_notification_log')
    .select('id, category, title, body, data, created_at')
    .eq('profile_id', user.id)
    .gte('created_at', pushHistoryCutoff())
  if (before) read = read.lt('created_at', before)
  // One row more than the page, to know whether there is another page.
  const { data: rows, error } = await read
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit + 1)

  if (error) {
    logError('mobile-notifications', 'push history read failed', { userId: user.id, err: error })
    return NextResponse.json({ success: false, error: 'Could not load notifications' }, { status: 500 })
  }

  const all = rows || []
  const notifications = all.slice(0, limit)
  const next_before = all.length > limit ? notifications[notifications.length - 1].created_at : null

  return NextResponse.json({ success: true, data: { notifications, next_before } })
})
