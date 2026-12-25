// Failed-sends summary — name · number · reason. Fed by a dedicated failed-only
// query in the page (the recipients embed is capped at 1000 rows for big drips).
export default function FailedSends({ failedRecipients = [], failedCount = 0 }) {
  if (!failedCount) return null
  return (
    <section>
      <h2 className="text-lg font-bold text-un1t-text">Failed sends ({failedCount.toLocaleString()})</h2>
      <ul className="mt-3 divide-y divide-un1t-border border-y border-un1t-border text-sm green:text-[15px]">
        {failedRecipients.map(r => (
          <li key={r.id} className="grid gap-x-4 gap-y-0.5 py-3 md:grid-cols-[minmax(0,1fr)_12rem_minmax(0,1.4fr)]">
            <span className="min-w-0 break-words font-semibold text-un1t-text">{r.contacts?.name || 'Unknown'}</span>
            <span className="tabular-nums text-un1t-subtle">{r.contacts?.wa_phone || r.contacts?.phone || '—'}</span>
            <span className="min-w-0 break-words text-un1t-danger">{r.error_message || 'Delivery failed'}</span>
          </li>
        ))}
      </ul>
      {failedCount > failedRecipients.length && (
        <p className="mt-2 text-sm text-un1t-subtle">
          Showing the {failedRecipients.length.toLocaleString()} most recent of {failedCount.toLocaleString()} failures.
        </p>
      )}
    </section>
  )
}
