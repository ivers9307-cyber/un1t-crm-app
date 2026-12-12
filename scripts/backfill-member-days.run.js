// RETAIN.4 — rebuilds one studio's daily member record before the cron began
// (backfillMemberDays, src/lib/retention/backfill.js), against the database in the
// environment. Run by hand, never by npm test or CI:
//
//   BACKFILL_LOCATION=<studio id> npm run backfill:member-days              a dry run: reads, writes nothing
//   BACKFILL_LOCATION=<studio id> BACKFILL_APPLY=1 npm run backfill:member-days   writes
//
// BACKFILL_FROM and BACKFILL_TO (YYYY-MM-DD) narrow the days; by default the rebuild runs from
// the platform's agreed start to the day before the studio's first live run. Writing to the
// live database needs the owner's say-so first. It reads NEXT_PUBLIC_SUPABASE_URL and
// SUPABASE_SERVICE_ROLE_KEY (loaded from .env.local by evals/setup-env.js). It prints the
// database host, the days used, each day's member count and the changes by kind week by week,
// then the totals, the unrecognised rows and the history checks (formatBackfillReport): ids,
// dates and counts only, never a name.
//
// Do not run it with BACKFILL_APPLY=1 while the daily member-days cron is writing (04:37 UTC):
// the live days are read once at the start, so a day the cron writes during the run is not
// worked out again.
import { it } from 'vitest'
import { createServerClient } from '@/lib/supabase'
import { membershipStateForPage } from '@/lib/membership/state-for-page'
import { backfillMemberDays } from '@/lib/retention/backfill'
import { formatBackfillReport } from './lib/backfill-member-days-report.mjs'

/** @param {string} name */
function need(name) {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is not set`)
  return value
}

it('backfills the daily member record for one studio', async () => {
  const locationId = need('BACKFILL_LOCATION')
  // The host only (never the key), so the output says which project it read.
  const host = new URL(need('NEXT_PUBLIC_SUPABASE_URL')).hostname
  need('SUPABASE_SERVICE_ROLE_KEY')
  const apply = process.env.BACKFILL_APPLY === '1'
  const db = createServerClient()

  const { data: loc, error } = await db.from('locations').select('id, timezone').eq('id', locationId).maybeSingle()
  if (error) throw new Error(`studio read failed: ${error.message}`)
  if (!loc) throw new Error(`no studio ${locationId}`)
  const st = await membershipStateForPage(db, loc.id)
  if (!st?.source) throw new Error(`membership source unreadable for ${loc.id}`)

  const out = await backfillMemberDays(db, { id: loc.id, timezone: loc.timezone, source: st.source }, {
    from: process.env.BACKFILL_FROM || undefined,
    to: process.env.BACKFILL_TO || undefined,
    apply,
  })

  console.log(formatBackfillReport(out, { host, apply, locationId: loc.id, source: st.source }))
})
