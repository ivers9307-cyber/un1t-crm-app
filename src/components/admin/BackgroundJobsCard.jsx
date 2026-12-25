'use client'

// STALEWATCH.1 — the Background jobs card on /admin/health: every global job
// heartbeat that is stale or acknowledged, with Acknowledge / Clear. The
// healthy rest are counted, not listed. Master only (the page and both routes
// gate on it).

import { useCallback, useEffect, useState } from 'react'
import { Button, Field, Loading, Modal, Tag } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import LoadProblem from '@/components/maintenance/LoadProblem'
import { NOT_KNOWN, readProblem } from '@/components/money/answers'
import { FULL, ROWS, SMALL, Section } from './parts'

function age(seconds) {
  const s = Number(seconds) || 0
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m`
  if (s < 172800) return `${Math.round(s / 3600)}h`
  return `${Math.round(s / 86400)}d`
}

export default function BackgroundJobsCard() {
  const [rows, setRows] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(null)
  const [loadError, setLoadError] = useState(null)
  // The job being acknowledged, and the note typed for it.
  const [asking, setAsking] = useState(null)
  const [note, setNote] = useState('')

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/cron-health', { cache: 'no-store' })
      const body = await res.json().catch(() => ({}))
      if (!res.ok || !body.success) throw new Error(body.error || 'Could not load the jobs.')
      setRows(body.data)
      setLoadError(null)
    } catch (e) {
      setLoadError(readProblem(e, 'the jobs'))
    }
  }, [])

  useEffect(() => { load() }, [load])

  async function send(name, options, fallback) {
    setBusy(name)
    setError(null)
    try {
      const res = await fetch(`/api/admin/cron-health/${encodeURIComponent(name)}/acknowledge`, options)
      const body = await res.json().catch(() => ({}))
      const ok = res.ok && body.success
      if (!ok) setError(body.error || fallback)
      await load()
      return ok
    } catch {
      setError(NOT_KNOWN)
      return false
    } finally {
      setBusy(null)
    }
  }

  async function acknowledge() {
    const ok = await send(asking, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hours: 168, note }),
    }, 'Could not acknowledge the job.')
    if (ok) setAsking(null)
  }

  const clear = (name) => send(name, { method: 'DELETE' }, 'Could not clear the acknowledgement.')

  const shown = (rows || []).filter((r) => r.is_stale || r.is_acknowledged)
  const healthy = (rows || []).length - shown.length

  return (
    <div data-testid="background-jobs">
      <Section
        title="Background jobs"
        hint="A job that stops working alerts the masters once, then is in a daily summary until it works again. Acknowledge a fault you know about to stop its alerts for 7 days."
      >
        {error && !asking && <NoteStrip className="mb-3">{error}</NoteStrip>}
        {loadError && <LoadProblem what={rows ? 'The jobs could not be refreshed, so this may be out of date.' : 'The jobs could not be loaded.'} detail={loadError} onRetry={load} />}
        {rows === null && !loadError && <Loading inline size="sm" label="Loading the jobs…" className="text-un1t-subtle" />}
        {rows !== null && (shown.length === 0 ? (
          <p className="border-y border-un1t-border py-4 text-sm text-un1t-text">All {healthy} jobs are running.</p>
        ) : (
          <>
            <ul className={ROWS}>
              {shown.map((r) => (
                <li key={r.name} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3 text-sm">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="break-all font-medium text-un1t-text">{r.name}</span>
                      <Tag tone={r.is_stale ? 'rose' : 'mint'}>{r.is_stale ? `Stopped for ${age(r.stale_seconds)}` : 'Running'}</Tag>
                    </div>
                    {r.is_acknowledged && (
                      <p className="mt-0.5 text-un1t-subtle">
                        Acknowledged until {String(r.acknowledged_until).slice(0, 10)}{r.acknowledged_note ? `: ${r.acknowledged_note}` : ''}
                      </p>
                    )}
                  </div>
                  {r.is_acknowledged
                    ? <Button type="button" variant="secondary" size="sm" className={SMALL} loading={busy === r.name} disabled={busy !== null} onClick={() => clear(r.name)}>Clear</Button>
                    : <Button type="button" variant="secondary" size="sm" className={SMALL} loading={busy === r.name} disabled={busy !== null} onClick={() => { setNote(''); setError(null); setAsking(r.name) }}>Acknowledge for 7 days</Button>}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-sm text-un1t-subtle">{healthy} other jobs are running.</p>
          </>
        ))}
      </Section>
      {asking && (
        <Modal
          open
          size="sm"
          title={`Acknowledge ${asking}?`}
          dismissable={busy === null}
          dismissOnBackdrop={false}
          onClose={() => setAsking(null)}
          footer={(
            <>
              <Button type="button" variant="secondary" disabled={busy !== null} onClick={() => setAsking(null)}>Cancel</Button>
              <Button type="button" loading={busy === asking} onClick={acknowledge}>Acknowledge for 7 days</Button>
            </>
          )}
        >
          {error && <NoteStrip className="mb-3">{error}</NoteStrip>}
          <Field id="ack-note" label="Note (optional)" hint="Who is on it, or why it can wait.">
            {(p) => <input {...p} type="text" className={FULL} value={note} onChange={(e) => setNote(e.target.value)} />}
          </Field>
        </Modal>
      )}
    </div>
  )
}
