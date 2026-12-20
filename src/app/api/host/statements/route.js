// GET /api/host/statements — monthly statements for the logged-in host
// (HOST-PORTAL.13, HOSTEARN.1).
//
// Two modes on one route:
//   - no ?month        → JSON { months: ['2026-07', ...], zone } — the months
//                        in which the host's money moved (drives the portal's
//                        Statements list).
//   - ?month=YYYY-MM   → the statement CSV download for that month (BOM +
//                        attachment headers, mirroring attendeeCsvResponse).
//
// Tenancy: getCurrentHost() → loadHostLedger reads the host's OWN events only
// (.eq host_id) and nothing for any other event. Both modes cut the same
// ledger the Earnings page sums (host-revenue.js), so a statement's totals are
// the Earnings figures for that month. A month is a calendar month on the
// host's studio clock (loadHostToday), and a line is in the month its money
// moved: a sale when the payment completed, a refund when it was refunded.

import { NextResponse } from 'next/server'
import { getCurrentHost } from '@/lib/host-auth'
import { createServerClient } from '@/lib/supabase'
import { loadHostLedger, summarizeHostLedger } from '@/lib/host-revenue'
import { statementMonths, monthWindow, buildStatementCsv } from '@/lib/host-statements'
import { loadHostToday } from '@/lib/host-portal'
import { logError } from '@/lib/log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// UTF-8 BOM so Excel renders accented names correctly (same as attendee-export).
const BOM = '\uFEFF'
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/

export async function GET(request) {
  const session = await getCurrentHost()
  if (!session) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })

  const month = new URL(request.url).searchParams.get('month')
  if (month && !MONTH_RE.test(month)) {
    return NextResponse.json(
      { success: false, error: 'Invalid month — expected YYYY-MM' },
      { status: 400 },
    )
  }

  const db = createServerClient()
  let ledger
  try {
    ledger = await loadHostLedger(db, session.host.id)
  } catch (e) {
    logError('host-statements', 'ledger read failed', { err: e, host_id: session.host.id })
    return NextResponse.json({ success: false, error: 'Statements are unavailable right now' }, { status: 500 })
  }
  const { zone } = await loadHostToday(db, session.host)

  if (!month) {
    return NextResponse.json({ success: true, data: { months: statementMonths(ledger.lines, zone), zone } })
  }

  // A month with no activity (or a host with no events) still downloads a
  // valid zero-totals statement.
  const window = monthWindow(month, zone)
  if (!window) {
    return NextResponse.json({ success: false, error: 'Invalid month — expected YYYY-MM' }, { status: 400 })
  }
  const summary = summarizeHostLedger(ledger, ledger.events, window)
  const csv = buildStatementCsv({
    hostName: session.host.name,
    month,
    zone,
    summary,
    eventNameById: Object.fromEntries(ledger.events.map((e) => [e.id, e.name])),
    stripe: session.host.payment_provider === 'stripe_connect',
  })

  return new Response(BOM + csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="statement-${month}.csv"`,
      'Cache-Control': 'no-store',
    },
  })
}
