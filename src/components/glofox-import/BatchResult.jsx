// The last page of members the sync read: what it did, or in a preview what it
// would do, with each one.
import RecordTable from '@/components/requests/RecordTable'
import { ActionTag, HEADING } from './parts'

const COLUMNS = [
  { key: 'name', header: 'Name', lead: true, render: (p) => p.name || '—' },
  { key: 'id', header: 'Glofox id', render: (p) => (p.glofox_member_id ? `${p.glofox_member_id.slice(0, 12)}…` : '—') },
  { key: 'action', header: 'Action', render: (p) => <ActionTag action={p.action} /> },
  {
    key: 'deal',
    header: 'Deal action',
    render: (p) => (p.deal?.action ? (
      <span>
        {p.deal.action}
        {p.deal.stage_slug && <span className="text-un1t-subtle"> → {p.deal.stage_slug}</span>}
        {p.deal.to_slug && <span className="text-un1t-subtle"> → {p.deal.to_slug}</span>}
      </span>
    ) : '—'),
  },
  {
    key: 'interactions',
    header: 'Interactions',
    render: (p) => (p.interactions
      ? `${p.interactions.synced ?? 0} synced${p.interactions.errors ? ` · ${p.interactions.errors} err` : ''}`
      : '—'),
  },
  { key: 'notes', header: 'Notes', render: (p) => (p.error ? <span className="break-words text-un1t-danger">{p.error}</span> : null) },
]

export default function BatchResult({ result, preview }) {
  const rows = result.processed || []
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className={HEADING}>{preview ? 'Preview (no DB writes)' : 'Last batch result'}</h2>
          <p className="text-sm text-un1t-subtle">
            Fetched {result.fetched} member{result.fetched === 1 ? '' : 's'}
            {result.total_available != null && <> · {result.total_available.toLocaleString()} total at the location</>}
            {result.has_more === true && <> · more pages available</>}
            {result.has_more === false && <> · last page</>}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {Object.entries(result.summary || {}).map(([k, v]) => v > 0 && <ActionTag key={k} action={k} count={v} />)}
        </div>
      </div>
      {rows.length === 0
        ? <p className="border-y border-un1t-border py-4 text-sm text-un1t-subtle">No members in this batch.</p>
        : <RecordTable columns={COLUMNS} rows={rows} rowKey={(p) => p.glofox_member_id || rows.indexOf(p)} />}
    </section>
  )
}
