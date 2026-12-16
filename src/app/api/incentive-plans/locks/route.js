// INCPLAN.3 — lock or reopen a month or a quarter for every plan of an organisation at once.
// Organisation admins only: anyone else, an admin of another organisation included, gets 404. The
// rules are in src/lib/incentive-locks.js. Every response is { success, data?, error?, issues?, missing? }.
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { validateBody } from '@/lib/validate'
import { incentiveLockSchema } from '@/lib/schemas'
import { canManagePlans } from '@/lib/incentive-access'
import { lockMonth, lockQuarter, reopenPeriod } from '@/lib/incentive-locks'

export const POST = withAuth({ permission: null, location: false }, async ({ user, db, request }) => {
  const parsed = await validateBody(request, incentiveLockSchema)
  if (!parsed.ok) return parsed.response
  const { organization_id: orgId, kind, period, action, reason } = parsed.data
  if (!canManagePlans(user, orgId)) return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })

  let result
  if (action === 'reopen') result = await reopenPeriod(db, { user, orgId, kind, period, reason })
  else if (kind === 'month') result = await lockMonth(db, { user, orgId, month: period })
  else result = await lockQuarter(db, { user, orgId, quarter: period })

  if (!result.ok) {
    return NextResponse.json({
      success: false, error: result.error, ...(result.missing ? { missing: result.missing } : {}),
    }, { status: result.status })
  }
  return NextResponse.json({ success: true, data: { count: result.count } })
})
