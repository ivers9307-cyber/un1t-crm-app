'use client'
// Several contracts at once: one line per person as each request comes back,
// and a retry for the ones that failed.
import Link from 'next/link'
import { Button } from '@/components/ui'
import { LIST } from '../../requests/row-styles'
import { TEXT_LINK } from '../../field-classes'
import { FORM_ACTIONS } from '../look'

export default function BulkResults({ wizard: { results, busy, bulkAsDraft, processedCount, bulkTotal, retryFailed } }) {
  const failed = results.filter((r) => r.status === 'error').length
  const done = results.filter((r) => r.status === 'success').length
  return (
    <div className="space-y-3">
      <p role="status" className="text-sm font-medium text-un1t-text">
        {busy
          ? `${bulkAsDraft ? 'Saving' : 'Issuing'} ${Math.min(processedCount + 1, bulkTotal)} of ${bulkTotal}…`
          : `${done} of ${bulkTotal} ${bulkAsDraft ? 'saved as drafts' : 'issued'}${failed ? `, ${failed} failed` : ''}.`}
      </p>
      <ul className={LIST}>
        {results.map((r) => (
          <li key={r.profileId} className="flex min-h-[44px] flex-wrap items-center justify-between gap-x-4 py-1 text-sm text-un1t-text">
            <span>{r.name}</span>
            {r.status === 'pending' && <span className="text-un1t-subtle">Waiting…</span>}
            {r.status === 'success' && (
              <Link href={`/contracts/${r.contractId}`} className={`inline-flex min-h-[44px] items-center ${TEXT_LINK}`}>
                Open<span className="sr-only"> the contract for {r.name}</span>
              </Link>
            )}
            {r.status === 'error' && <span className="text-un1t-danger">{r.error}</span>}
          </li>
        ))}
      </ul>
      {!busy && failed > 0 && (
        <div className={`justify-end ${FORM_ACTIONS}`}>
          <Button variant="secondary" onClick={retryFailed}>Retry failed</Button>
        </div>
      )}
    </div>
  )
}
