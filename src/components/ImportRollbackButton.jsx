'use client'

// Rollback button for /contacts/imports/[id]. Master-only (the page
// hides this for non-master). Two-step confirm — type ROLLBACK to
// proceed.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { RotateCcw } from 'lucide-react'
import { Button, Modal } from '@/components/ui'
import { INPUT } from './field-classes'

export default function ImportRollbackButton({ importId }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [result, setResult] = useState(null)

  async function fire() {
    setBusy(true)
    setError(null)
    try {
      const r = await fetch(`/api/contacts/imports/${importId}/rollback`, { method: 'POST' })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setError(j.error || `Rollback failed (${r.status})`)
        return
      }
      setResult(j.data)
    } catch (e) {
      setError(e.message || 'Network error')
    } finally {
      setBusy(false)
    }
  }

  function close() {
    setOpen(false)
    if (result) router.refresh()
  }

  return (
    <>
      <Button variant="secondary" icon={RotateCcw} onClick={() => setOpen(true)}>Rollback</Button>

      <Modal
        open={open}
        onClose={() => !busy && close()}
        title={!result ? 'Roll back this import?' : result.partial ? 'Rollback not finished' : 'Rollback complete'}
        footer={result ? <Button onClick={close}>Done</Button> : (
          <Button variant="danger" icon={RotateCcw} onClick={fire} loading={busy} disabled={confirm.trim().toUpperCase() !== 'ROLLBACK'}>
            {busy ? 'Rolling back…' : 'Roll back this import'}
          </Button>
        )}
      >
        {!result && (
          <div className="space-y-4 text-sm">
            <p className="text-un1t-text">
              Created contacts will be hard-deleted (with WhatsApp PII redacted). Updated contacts will be restored to their pre-import values where possible.
            </p>
            <div>
              <label htmlFor="rollback-confirm" className="mb-1.5 block text-un1t-text">
                Type <strong>ROLLBACK</strong> to confirm:
              </label>
              <input
                id="rollback-confirm"
                type="text"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                disabled={busy}
                className={`${INPUT} w-full`}
              />
            </div>
          </div>
        )}
        {error && <p role="alert" className="mt-3 text-sm font-medium text-un1t-danger">{error}</p>}

        {result && (
          <div className="space-y-3">
            <ul className="text-sm text-un1t-subtle space-y-1">
              <li><strong className="text-un1t-text">{result.deleted}</strong> created contact{result.deleted === 1 ? '' : 's'} deleted</li>
              <li><strong className="text-un1t-text">{result.restored}</strong> updated contact{result.restored === 1 ? '' : 's'} restored to pre-import values</li>
              {result.failed > 0 && (
                <li className="text-tone-apricot-ink">{result.failed} row{result.failed === 1 ? '' : 's'} could not be reversed (see server logs)</li>
              )}
              {result.unrestorable > 0 && (
                <li className="text-tone-apricot-ink">{result.unrestorable} updated contact{result.unrestorable === 1 ? '' : 's'} had no saved pre-import values, so {result.unrestorable === 1 ? 'it was' : 'they were'} left as they are</li>
              )}
              {result.unrestorable_keys > 0 && (
                // ROLLBACK-ALLOW.1 — expected to be 0 forever. A non-zero
                // count means a snapshot carried a column rollback is not
                // allowed to write back, i.e. a writer and the allowlist
                // have drifted. Worth an operator seeing, not just a log line.
                <li className="text-tone-apricot-ink">
                  {result.unrestorable_keys} snapshot field{result.unrestorable_keys === 1 ? '' : 's'} could not be restored (outside the import field set — see server logs)
                </li>
              )}
            </ul>
            {result.partial && (
              // IMPORTROLLBACK.1 — some rows were not reversed. They keep
              // their created/updated outcome and the import is back to
              // Completed, so running the rollback again retries only them.
              <div className="rounded-lg bg-tone-apricot p-3 text-sm text-tone-apricot-ink space-y-1">
                <p className="font-medium">This import is not fully rolled back yet.</p>
                <p>The rows that could not be reversed still show as created or updated. Run the rollback again to retry just those rows; nothing already reversed is done twice.</p>
              </div>
            )}
            {result.ledger_incomplete && (
              // IMPORTLEDGER.1 — part of this import's rollback history was
              // never saved, so some updated contacts cannot be restored.
              <div className="rounded-lg bg-tone-rose p-3 text-sm text-tone-rose-ink space-y-1">
                <p className="font-medium">Some updated contacts could not be restored.</p>
                <p>Part of this import&rsquo;s rollback history was not saved when it ran, so their pre-import values are unknown. They may still carry the imported values.</p>
              </div>
            )}
            {Array.isArray(result.stamp_failed) && result.stamp_failed.includes('batch') && (
              // C9 — the reversal happened but a closing stamp did not
              // land. Without this the batch just sits at "Rolling back"
              // with nothing to retry it and nothing saying it is stuck.
              <div className="rounded-lg bg-tone-rose p-3 text-sm text-tone-rose-ink space-y-1">
                <p className="font-medium">The reversal finished, but the record of it did not save.</p>
                <p>This import will keep showing as &ldquo;Rolling back&rdquo; until it saves.</p>
                <p>Run the rollback again to finish it. Nothing is reversed twice.</p>
              </div>
            )}
          </div>
        )}
      </Modal>
    </>
  )
}
