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
// SUPABASE_SERVICE_ROLE_KEY (loaded from .env.local by evals/setup-env.js), and prints ids
// and counts only, never a name.
//
// Do not run it with BACKFILL_APPLY=1 while the daily member-days cron is writing (04:37 UTC):
// the live days are read once at the start, so a day the cron writes during the run is not
// worked out again.
import { it } from 'vitest'
import { createServerClient } from '@/lib/supabase'
import { membershipStateForPage } from '@/lib/membership/state-for-page'
import { backfillMemberDays } from '@/lib/retention/backfill'

/** @param {string} name */
function need(name) {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is not set`)
  return value
}

it('backfills the daily member record for one studio', async () => {
  const locationId = need('BACKFILL_LOCATION')
  need('NEXT_PUBLIC_SUPABASE_URL')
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

  const lines = [`${apply ? 'APPLIED' : 'DRY RUN'} studio ${loc.id} (${st.source})`]
  for (let i = 0; i < out.byDay.length; i += 7) {
    const week = out.byDay.slice(i, i + 7)
    const rows = week.reduce((n, d) => n + d.rows, 0)
    const changes = week.reduce((n, d) => n + d.changes, 0)
    lines.push(`${week[0].day}..${week[week.length - 1].day}  days ${week.length}  rows ${rows}  changes ${changes}`)
  }
  lines.push(`total  days ${out.days}  rows ${out.rows}  changes ${out.changes} (with the live days worked out again)  skipped ${out.skipped}`)
  console.log(lines.join('\n'))
})
