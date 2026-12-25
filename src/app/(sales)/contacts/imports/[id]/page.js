// /contacts/imports/[id] — drill-in for one batch.
//
// Shows the batch envelope (totals, status, who, when, source
// filename, batch tag, mapping) + every per-row outcome. Master
// can roll back via a button at the top.

import Link from 'next/link'
import { redirect, notFound } from 'next/navigation'
import { ArrowLeft, Download } from 'lucide-react'
import { Button, PageHeader, Stat, Table, Tag } from '@/components/ui'
import { TEXT_LINK } from '@/components/field-classes'
import { createServerClient } from '@/lib/supabase'
import { getCurrentUser, assertLocationAccess, hasRoleAtAnyLocation, hasRoleAtLocation } from '@/lib/auth'
import { MANAGER_ROLES } from '@/lib/schemas'
import { selectAll } from '@/lib/select-all'
import ImportRollbackButton from '@/components/ImportRollbackButton'
import { isLedgerIncomplete } from '@/lib/contact-import-runner'

export const dynamic = 'force-dynamic'

const ACTION_TONES = { created: 'mint', updated: 'plum', skipped: 'apricot', errored: 'rose', rolled_back: 'neutral' }

const emailOf = (r) => r.raw_row?.email || r.raw_row?.Email || '—'

function actionTag(r) {
  return <Tag tone={ACTION_TONES[r.action]} className="!inline-block first-letter:uppercase">{r.action.replace('_', ' ')}</Tag>
}

function emailLink(r) {
  return r.contact_id
    ? <Link href={`/contacts/${r.contact_id}`} className="font-medium hover:underline">{emailOf(r)}</Link>
    : emailOf(r)
}

const COLUMNS = [
  { key: 'n', header: '#', accessor: 'row_number', className: 'w-12 tabular-nums !text-un1t-subtle' },
  {
    key: 'action',
    header: 'Action',
    className: 'w-28',
    render: (r) => actionTag(r),
  },
  {
    key: 'email',
    header: 'Email',
    className: 'break-all',
    render: (r) => emailLink(r),
  },
  { key: 'detail', header: 'Detail', render: (r) => r.error_message || '', className: '!text-un1t-subtle' },
]

export default async function ImportDetailPage(props) {
  const params = await props.params;
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  // PAGEGATES.1 — coarse pre-check only; the decision is MANAGER_ROLES at
  // the batch's location below, the same one GET /api/contacts/imports/[id]
  // and …/error-csv make. The page renders the batch's raw rows itself, so
  // this check is the only thing between them and the browser.
  if (!hasRoleAtAnyLocation(user, MANAGER_ROLES)) redirect('/contacts')

  const db = createServerClient()
  const { data: batch } = await db
    .from('contact_imports')
    .select('*, actor:profiles!contact_imports_actor_user_id_fkey(full_name, email)')
    .eq('id', params.id)
    .single()
  if (!batch) notFound()
  if (assertLocationAccess(user, batch.location_id)) notFound()
  if (!hasRoleAtLocation(user, batch.location_id, MANAGER_ROLES)) redirect('/contacts')

  // Paginated via selectAll — the old .limit(5000) was silently capped at
  // the 1000-row PostgREST ceiling, so a >1000-row import only rendered its
  // first 1000 rows. Ordered by row_number (the display order) with id as a
  // deterministic tiebreaker so paging never skips/double-counts. Best-effort:
  // an error here shouldn't crash the page, so fall back to [].
  let rows = []
  try {
    rows = await selectAll((from, to) => db
      .from('contact_import_rows')
      .select('id, row_number, action, contact_id, raw_row, error_message')
      .eq('import_id', params.id)
      .order('row_number', { ascending: true })
      .order('id', { ascending: true })
      .range(from, to))
  } catch {
    rows = []
  }

  // IMPORTROLLBACK.1 — 'rolling_back' too: a batch stranded there (a crash or
  // a failed closing stamp) is re-runnable by design, and this button is the
  // only way to re-run it.
  const canRollback = (user.isMaster || user.role === 'master')
    && (batch.status === 'completed' || batch.status === 'rolling_back')
  const ledgerIncomplete = isLedgerIncomplete(batch)
  // A partial rollback hands the batch back to 'completed' with its finished
  // rows already stamped rolled_back.
  const rollbackUnfinished = batch.status !== 'rolled_back' && rows.some(r => r.action === 'rolled_back')
  const hasFailedRows = (batch.errored_count + batch.skipped_count) > 0

  return (
    <div className="max-w-6xl px-4 py-5 md:px-8">
      <Link href="/contacts/imports" className={`${TEXT_LINK} mb-2 inline-flex min-h-[44px] items-center gap-1.5 text-sm md:min-h-0`}>
        <ArrowLeft size={16} aria-hidden="true" /> Import history
      </Link>

      <PageHeader
        title={<span className="break-words">{batch.source_filename || 'Untitled import'}</span>}
        context={(
          <>
            {new Date(batch.created_at).toLocaleString('en-IE')} · by {batch.actor?.full_name || batch.actor?.email || 'unknown'}
            {batch.batch_tag && (
              <> · tag <strong className="text-un1t-text">{batch.batch_tag}</strong></>
            )}
          </>
        )}
        action={(
          <div className="flex flex-wrap items-center gap-2">
            {hasFailedRows && (
              <Button as="a" variant="secondary" icon={Download} href={`/api/contacts/imports/${batch.id}/error-csv`}>Error rows</Button>
            )}
            {canRollback && <ImportRollbackButton importId={batch.id} />}
          </div>
        )}
      />

      <div className="mb-6 grid grid-cols-2 gap-4 sm:grid-cols-5">
        <Stat label="Total" value={batch.total_rows} />
        <Stat label="Created" value={batch.created_count} />
        <Stat label="Updated" value={batch.updated_count} />
        <Stat label="Skipped" value={batch.skipped_count} />
        <Stat label="Errored" value={batch.errored_count} danger={batch.errored_count > 0} />
      </div>

      {ledgerIncomplete && (
        <div className="mb-6 rounded-lg bg-tone-rose p-3 text-sm text-tone-rose-ink">
          Part of this import&rsquo;s rollback history was not saved when it ran. A rollback will delete the contacts it created,
          but cannot restore every contact it updated.
        </div>
      )}

      {rollbackUnfinished && (
        <div className="mb-6 rounded-lg bg-tone-apricot p-3 text-sm text-tone-apricot-ink">
          A rollback of this import did not finish. Rows still shown as created or updated were not reversed;
          run the rollback again to retry just those rows.
        </div>
      )}

      {batch.status === 'rolled_back' && (
        <div className="mb-6 rounded-lg bg-tone-apricot p-3 text-sm text-tone-apricot-ink">
          This batch was rolled back on {new Date(batch.rolled_back_at).toLocaleString('en-IE')}.
          Created contacts have been deleted; updated contacts have been restored to their pre-import values where possible.
        </div>
      )}

      <h2 className="mb-2 text-lg font-bold text-un1t-text">Rows</h2>
      <Table className={rows?.length ? 'max-md:hidden' : undefined} columns={COLUMNS} rows={rows || []} empty="No rows to show for this import. If you expected some, reload the page." />
      {rows?.length > 0 && (
        <ul className="divide-y divide-un1t-border border-y border-un1t-border md:hidden">
          {rows.map(r => (
            <li key={r.id} className="flex items-start gap-3 py-3 text-sm">
              <span className="w-8 shrink-0 tabular-nums text-un1t-subtle">{r.row_number}</span>
              <span className="min-w-0 flex-1">
                <span className="block break-all text-un1t-text">{emailLink(r)}</span>
                {r.error_message && <span className="block text-un1t-subtle">{r.error_message}</span>}
              </span>
              {actionTag(r)}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
