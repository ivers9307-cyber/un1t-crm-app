// /sequences — the email and WhatsApp flows a studio builds from steps.
// OPSAUTO.1 split it from /automations, which now holds only the studio's own
// automations and sits in the Operations hub. Gate: `email` OR `whatsapp`, the
// builder's own rule (src/lib/sequence-access.js).
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { createServerClient } from '@/lib/supabase'
import { loadRunsNeedingAttention, STOPPED_DAYS } from '@/lib/sequences/runs-needing-attention'
import { logError } from '@/lib/log'
import { canCloneSequenceAt } from '@/lib/sequence-access'
import { followupOwnedSequenceIds } from '@/lib/followup-owned-sequences'
import { PageHeader } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import AutomationsFlowList from '@/components/automations/AutomationsFlowList'

export const dynamic = 'force-dynamic'

const NO_LOCATION = '00000000-0000-0000-0000-000000000000'

// SEQCOUNTERS.1 — what AutomationsFlowList reads, plus (first read only) the
// enrolment count embedded from sequence_enrollments. Module consts so
// check:select-columns resolves both.
const FLOW_COLUMNS = 'id, name, status, trigger_type, created_at, sequence_steps(id)'
const FLOW_COLUMNS_COUNTED = `${FLOW_COLUMNS}, sequence_enrollments(count)`

export default async function SequencesPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  if (!hasPermission(user, 'email') && !hasPermission(user, 'whatsapp')) redirect('/dashboard')

  const location = user.activeLocation
  const db = createServerClient()

  // SEQCOUNTERS.1 — named columns (AutomationsFlowList reads id, name,
  // status, trigger_type, sequence_steps, enrolled_count), and the enrolled
  // number is COUNTED from sequence_enrollments in the same read: the
  // email_sequences.total_* counters were never maintained (mig 663).
  // The count must not cost the list: if the read with the embed fails, the
  // list is read again without it and renders with no chips. Only if that
  // fails too is it a notice, never "No sequences yet".
  let sequences = []
  let flowsLoadFailed = false
  const flowsLocationId = location?.id || NO_LOCATION
  const scoped = (query) => query
    .eq('location_id', flowsLocationId)
    .order('created_at', { ascending: false })
  // PIPEBUILD.5g — sequences a pipeline board's follow-up owns are managed in
  // Settings → Pipelines, so they are not listed here. A failed ownership read
  // must not blank the page: show the list unfiltered (the routes are the lock
  // and fail closed).
  const owned = await followupOwnedSequenceIds(db, flowsLocationId)
  if (!owned.ok) {
    logError('sequences', 'follow-up ownership read failed; the flow list is not filtered', { err: owned.error, locationId: flowsLocationId })
  }
  const hideOwned = (rows) => (owned.ok ? rows.filter((r) => !owned.ids.has(r.id)) : rows)
  const counted = await scoped(db.from('email_sequences').select(FLOW_COLUMNS_COUNTED))
  if (!counted.error) {
    sequences = hideOwned(counted.data || []).map(({ sequence_enrollments: enrolments, ...row }) => ({
      ...row,
      enrolled_count: Number(enrolments?.[0]?.count ?? 0),
    }))
  } else {
    logError('sequences', 'enrolment count read failed; the flow list renders without counts', { code: counted.error.code || null, locationId: flowsLocationId })
    const plain = await scoped(db.from('email_sequences').select(FLOW_COLUMNS))
    if (!plain.error) {
      sequences = hideOwned(plain.data || []).map((row) => ({ ...row, enrolled_count: null }))
    } else {
      logError('sequences', 'sequences read failed; the flow list shows a notice', { code: plain.error.code || null, locationId: flowsLocationId })
      flowsLoadFailed = true
    }
  }

  // STUCKRUNS.1 — runs that need a person to look; read only.
  // A failure here must never blank the page: no card, and the list renders.
  const attention = !flowsLoadFailed
    ? await loadRunsNeedingAttention(db, sequences).catch(() => ({ ok: false, rows: [] }))
    : { ok: true, rows: [] }

  // C123 GATES-4 (b) — the list is the ACTIVE studio's sequences, so the
  // clone route's rule is asked there.
  const canClone = canCloneSequenceAt(user, location?.id || null)

  return (
    <div className="max-w-7xl space-y-10 px-4 pb-8 md:px-8">
      <PageHeader title="Sequences" context={`Email and WhatsApp messages that send themselves for ${location?.name || 'your studio'}`} />
      {attention.ok === false && (
        <NoteStrip tone="apricot">Couldn&apos;t check for runs that are overdue or stopped. Reload to try again.</NoteStrip>
      )}
      {attention.rows.length > 0 && (
        <section aria-labelledby="runs-to-look-at" className="rounded-xl bg-tone-apricot p-4 text-tone-apricot-ink green:rounded-[16px] sm:p-5">
          <h2 id="runs-to-look-at" className="text-base font-semibold">Runs that need a look</h2>
          <p className="mt-1 max-w-prose text-sm">
            People whose next step is overdue by more than two hours, or whose run stopped on an error in the
            last {STOPPED_DAYS} days. Open a sequence and look under Performance to see who.
          </p>
          <ul className="mt-2 divide-y divide-tone-apricot-ink/20">
            {attention.rows.map((r) => (
              <li key={r.sequence_id} className="flex flex-wrap items-center gap-x-4 gap-y-0.5 py-1.5 text-sm">
                <Link href={`/sequences/${r.sequence_id}`} className="inline-flex min-h-[44px] min-w-0 items-center break-words font-semibold underline underline-offset-4 md:min-h-[28px]">{r.name}</Link>
                {r.overdue > 0 && <span>{r.overdue} overdue</span>}
                {r.stopped > 0 && <span className="font-semibold text-tone-rose-ink">{r.stopped} stopped on an error</span>}
                {r.sample_error && <span className="min-w-0 break-words">Latest: {r.sample_error}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
      <AutomationsFlowList sequences={sequences} loadFailed={flowsLoadFailed} canClone={canClone} />
    </div>
  )
}
