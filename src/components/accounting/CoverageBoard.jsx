// RCOV.P0/P2 — CoverageBoard: the /accounting Coverage tab. Client
// component so it can poll the coverage endpoint on filter change and
// drive the manual "Refresh from Xero" pull. P2 added the per-row
// operator actions (ignore / un-ignore / re-hunt / upload / copy a
// supplier-request message) — ignore and upload clear the line's hunt
// flags server-side so a queued line can never wedge the weekly
// finalizer. The force flag stays API-only (documented escape hatch,
// not a UI control).
'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, EmptyState, Field, Loading, Modal, Stat, Tag } from '@/components/ui'
import FormSection from '@/components/FormSection'
import { INPUT, chipClasses } from '@/components/field-classes'
import { Notice, TOUCH } from '@/components/contact/profile-ui'
import RecordTable from '@/components/requests/RecordTable'
import ReadProblem from '@/components/money/ReadProblem'
import { NOT_KNOWN, changeProblem, readProblem } from '@/components/money/answers'
import { useAsk } from '@/components/use-ask'

const STATUS = {
  uncovered:       { label: 'Needs receipt',   tone: 'apricot' },
  submitted:       { label: 'In review',       tone: 'plum' },
  not_found:       { label: 'Not found',       tone: 'rose' },
  needs_attention: { label: 'Needs attention', tone: 'rose' },
  covered:         { label: 'Covered',         tone: 'mint' },
  ignored:         { label: 'Ignored',         tone: 'neutral' },
}

const TRIGGER = { cron: 'Friday pull', manual: 'Manual pull', report: 'Weekly report' }

const FILTERS = [
  { value: '',                label: 'Open items' },
  { value: 'uncovered',       label: 'Needs receipt' },
  { value: 'submitted',       label: 'In review' },
  { value: 'needs_attention', label: 'Needs attention' },
  { value: 'covered',         label: 'Covered' },
  { value: 'ignored',         label: 'Ignored' },
  { value: 'all',             label: 'All' },
]

// RCOV.P2 — statuses that accept the operator actions.
const ACTIONABLE = new Set(['uncovered', 'not_found', 'needs_attention'])

const eur = (n) =>
  new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' }).format(Number(n) || 0)

function requestTemplate(line) {
  return (
    `Hi — could you send me the invoice/receipt for the payment of ` +
    `${eur(Math.abs(Number(line.amount)))} on ${line.line_date}` +
    `${line.description ? ` (bank reference: ${line.description})` : ''}? ` +
    `It's needed for our VAT records. Thanks!`
  )
}

function RowActions({ line, onError, onDone }) {
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [ignoring, setIgnoring] = useState(false)
  const [reason, setReason] = useState('')
  const [ignoreError, setIgnoreError] = useState(null)
  const fileRef = useRef(null)

  const post = async (path, opts = {}, { fail = onError, ok } = {}) => {
    setBusy(true)
    onError(null)
    try {
      const res = await fetch(`/api/accounting/coverage/${line.id}/${path}`, { method: 'POST', ...opts })
      const json = await res.json().catch(() => ({}))
      if (!json.success) fail(json.error || NOT_KNOWN)
      else { ok?.(); await onDone() }
    } catch (e) {
      fail(changeProblem(e))
    } finally {
      setBusy(false)
    }
  }

  const words = reason.trim()
  const ignore = (e) => {
    e.preventDefault()
    if (words.length < 2 || busy) return
    setIgnoreError(null)
    post('ignore', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: words.slice(0, 200) }),
    }, { fail: setIgnoreError, ok: () => setIgnoring(false) })
  }
  const stopIgnoring = () => { setIgnoring(false); setReason(''); setIgnoreError(null) }

  const uploadPicked = (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const form = new FormData()
    form.append('file', file)
    post('upload', { body: form })
  }

  const copyRequest = async () => {
    try {
      await navigator.clipboard.writeText(requestTemplate(line))
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      onError('The request could not be copied: the browser did not allow it.')
    }
  }

  if (line.status === 'ignored') {
    return <Button variant="ghost" size="sm" className={TOUCH} disabled={busy} onClick={() => post('unignore')}>Stop ignoring</Button>
  }
  if (!ACTIONABLE.has(line.status)) return null

  return (
    <div className="flex flex-wrap gap-1 md:justify-end xl:flex-nowrap">
      <Button variant="secondary" size="sm" className={TOUCH} disabled={busy} onClick={() => fileRef.current?.click()}>Upload</Button>
      <input ref={fileRef} type="file" accept=".pdf,image/*" className="hidden" onChange={uploadPicked} />
      <Button
        variant="ghost"
        size="sm"
        className={TOUCH}
        disabled={busy || !!line.hunt_queued_at}
        title="Searches your connected inboxes for a matching receipt. Runs in the background, usually within 5 minutes."
        onClick={() => post('rehunt')}
      >
        {line.hunt_queued_at ? 'Searching…' : 'Search inbox'}
      </Button>
      <Button variant="ghost" size="sm" className={TOUCH} disabled={busy} onClick={copyRequest}>{copied ? 'Copied' : 'Copy request'}</Button>
      <Button variant="ghost" size="sm" className={TOUCH} disabled={busy} onClick={() => setIgnoring(true)}>Ignore</Button>
      <Modal open={ignoring} onClose={() => { if (!busy) stopIgnoring() }} title="Ignore this line" size="sm">
        <form onSubmit={ignore} className="space-y-4 text-left">
          <p className="text-sm text-un1t-subtle">{line.description || '(no description)'}, {eur(line.amount)}, {line.line_date}</p>
          <Field id={`ignore-${line.id}`} label="Why should this line be ignored?" hint="Such as a bank fee or an internal transfer.">
            {(p) => <input {...p} type="text" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} className={`w-full ${INPUT}`} />}
          </Field>
          {ignoreError && <Notice role="alert">{ignoreError}</Notice>}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" disabled={busy} onClick={stopIgnoring}>Cancel</Button>
            <Button type="submit" loading={busy} disabled={words.length < 2}>Ignore line</Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}

// RCOV CSV bridge — Xero's API can't serve unactioned imported
// statement lines to this app (retired report scope + gated Finance
// API), so the operator exports them from Xero's UI and uploads here.
function ImportStatementPanel({ onDone, onClose }) {
  const [accounts, setAccounts] = useState(null)
  const [accountsFailed, setAccountsFailed] = useState(false)
  const [accountId, setAccountId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [result, setResult] = useState(null)
  const fileRef = useRef(null)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      let json = {}
      try {
        const res = await fetch('/api/accounting/coverage/accounts')
        json = await res.json()
      } catch { /* said below: the accounts are not known */ }
      if (cancelled) return
      if (!json.success) { setAccountsFailed(true); setError(json.error || 'Could not load the bank accounts. Close this and open it again.') }
      else setAccounts(json.data.accounts)
    })()
    return () => { cancelled = true }
  }, [])

  const filePicked = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const account = (accounts || []).find((a) => a.id === accountId)
    if (!account) { setError('Pick the bank account this export belongs to first.'); return }
    setBusy(true)
    setError(null)
    setResult(null)
    try {
      const csvText = await file.text()
      const res = await fetch('/api/accounting/coverage/import-statement', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bankAccountId: account.id, bankAccountName: account.name, csvText }),
      })
      const json = await res.json().catch(() => ({}))
      if (!json.success) setError(json.error || NOT_KNOWN)
      else {
        setResult(json.data)
        await onDone()
      }
    } catch (e) {
      setError(changeProblem(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <FormSection
      title="Import statement CSV"
      action={<Button variant="ghost" size="sm" className={TOUCH} onClick={onClose}>Close</Button>}
    >
      <p className="max-w-prose text-sm text-un1t-subtle">
        For bank lines Xero has not reconciled yet, which the refresh cannot see. In Xero: Accounting → Reports →
        Bank Reconciliation → pick this account → Export → CSV, then upload it here. (A plain Bank Statement CSV
        export works too.) Only money-out lines are tracked; income and transfers are ignored.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Bank account" value={accountId} onChange={(e) => setAccountId(e.target.value)} className={`max-md:w-full ${INPUT}`}>
          <option value="">{accounts ? 'Select bank account…' : accountsFailed ? 'Accounts not loaded' : 'Loading accounts…'}</option>
          {(accounts || []).map((a) => (
            <option key={a.id} value={a.id}>{a.name}</option>
          ))}
        </select>
        <Button variant="secondary" className={TOUCH} onClick={() => fileRef.current?.click()} loading={busy} disabled={!accountId || busy}>
          {busy ? 'Importing…' : 'Choose CSV file'}
        </Button>
        <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={filePicked} />
      </div>
      {error ? <Notice role="alert">{error}</Notice> : null}
      {result ? (
        <Notice role="status" tone="mint">
          {result.tracked} new line{result.tracked === 1 ? '' : 's'} tracked
          {result.covered > 0 ? `, ${result.covered} covered (now reconciled)` : ''}
          {result.alreadyTracked > 0 ? `, ${result.alreadyTracked} already tracked` : ''}
          {result.duplicates > 0 ? `, ${result.duplicates} skipped (already tracked from the Xero pull)` : ''}
          {`. ${result.parsedRows} rows read.`}
          {(result.warnings || []).length > 0 ? ` ${result.warnings.length} row(s) skipped with warnings.` : ''}
        </Notice>
      ) : null}
    </FormSection>
  )
}

export default function CoverageBoard({ locationName }) {
  const [data, setData] = useState(null)
  const [statusFilter, setStatusFilter] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [showImport, setShowImport] = useState(false)

  // Kept apart from `error` (what a button press came back with), so reading the
  // board again after a refusal does not wipe the reason.
  const [loadError, setLoadError] = useState(null)
  const [ask, askDialog] = useAsk()

  const load = useCallback(async (filter) => {
    const qs = filter ? `?status=${filter}` : ''
    try {
      const res = await fetch(`/api/accounting/coverage${qs}`)
      const json = await res.json()
      if (!json.success) { setLoadError(json.error || 'The board could not be read. Try again.'); return }
      setLoadError(null)
      setData({ ...json.data, filter })
    } catch (e) {
      setLoadError(readProblem(e, 'the board'))
    }
  }, [])

  useEffect(() => { setError(null); load(statusFilter) }, [load, statusFilter])

  const reload = useCallback(() => load(statusFilter), [load, statusFilter])

  // The inbox hunt runs on a background cron (every ~5 min), so a
  // re-hunt doesn't resolve in the request. While any line is queued
  // for a hunt, poll the board so the outcome (In review / Not found)
  // appears on its own — the "nothing's happening" fix.
  const searchingCount = (data?.lines || []).filter((l) => l.hunt_queued_at).length
  useEffect(() => {
    if (searchingCount === 0) return undefined
    const t = setInterval(() => load(statusFilter), 60_000)
    return () => clearInterval(t)
  }, [searchingCount, load, statusFilter])

  const refresh = async () => {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/accounting/coverage/refresh', { method: 'POST' })
      const json = await res.json()
      if (!json.success) setError(json.error || NOT_KNOWN)
      await load(statusFilter)
    } catch (e) {
      setError(changeProblem(e))
    } finally {
      setBusy(false)
    }
  }

  const clearBoard = async (openCount) => {
    const ok = await ask({
      title: `Remove all ${openCount} open line${openCount === 1 ? '' : 's'} from the board?`,
      body: 'Use this to undo a mistaken import. Covered and ignored history is kept, and any receipts already sent to Xero are untouched. You can rebuild the board any time with "Refresh from Xero" and by uploading a statement CSV again.',
      confirmLabel: `Remove ${openCount} line${openCount === 1 ? '' : 's'}`,
      danger: true,
    })
    if (!ok) return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/accounting/coverage/clear', { method: 'POST' })
      const json = await res.json()
      if (!json.success) setError(json.error || NOT_KNOWN)
      await load(statusFilter)
    } catch (e) {
      setError(changeProblem(e))
    } finally {
      setBusy(false)
    }
  }

  if (!data && !loadError) return <Loading />

  const counts = data?.counts
  const openCount = (counts?.uncovered || 0) + (counts?.submitted || 0) + (counts?.not_found || 0) + (counts?.needs_attention || 0)
  const total = openCount + (counts?.covered || 0) + (counts?.ignored || 0)
  const coveragePct = total > 0 ? Math.round(((counts.covered || 0) + (counts.ignored || 0)) / total * 100) : 100
  // Rows read for another filter are not this filter's answer.
  const wrongRows = loadError && data?.filter !== statusFilter
  const lines = wrongRows ? [] : data?.lines || []

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Need a receipt" value={counts ? counts.uncovered || 0 : null} />
        <Stat label="In review" value={counts ? counts.submitted || 0 : null} />
        <Stat label="Matched" value={counts ? `${coveragePct}%` : null} hint={locationName} />
        <Stat
          label="Last pull from Xero"
          value={data ? (data.lastRun ? new Date(data.lastRun.started_at).toLocaleDateString('en-IE') : 'Never') : null}
          hint={data?.lastRun ? TRIGGER[data.lastRun.trigger] || data.lastRun.trigger : undefined}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Which bank lines to show" className="flex flex-wrap gap-2">
          {FILTERS.map((f) => (
            <button key={f.value} type="button" aria-pressed={statusFilter === f.value} onClick={() => setStatusFilter(f.value)} className={chipClasses(statusFilter === f.value)}>
              {f.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2 max-md:[&>button]:min-h-[44px]">
          <Button variant="ghost" onClick={() => clearBoard(openCount)} disabled={busy || openCount === 0}>Clear board</Button>
          <Button variant="secondary" aria-expanded={showImport} onClick={() => setShowImport((v) => !v)}>Import statement CSV</Button>
          <Button onClick={refresh} loading={busy}>{busy ? 'Pulling from Xero…' : 'Refresh from Xero'}</Button>
        </div>
      </div>

      {showImport ? <ImportStatementPanel onDone={reload} onClose={() => setShowImport(false)} /> : null}

      {searchingCount > 0 ? (
        <Notice role="status" tone="neutral">
          Searching your connected inbox{searchingCount === 1 ? '' : 'es'} for {searchingCount} receipt{searchingCount === 1 ? '' : 's'}. This runs in the
          background, usually within 5 minutes. Lines change to In review or Not found by themselves.
        </Notice>
      ) : null}

      {error ? <Notice role="alert">{error}</Notice> : null}
      {loadError && !wrongRows ? <Notice role="alert">This list may be out of date. {loadError}</Notice> : null}

      {wrongRows ? (
        <ReadProblem title="The bank lines could not be loaded" onRetry={reload}>{loadError}</ReadProblem>
      ) : lines.length === 0 ? (
        <EmptyState title="Nothing here" description="No bank lines match this filter. Run a refresh to pull the latest from Xero." />
      ) : (
        <RecordTable
          rows={lines}
          rowKey={(r) => r.id}
          columns={[
            {
              key: 'description', header: 'Description', lead: true,
              render: (r) => (
                <>
                  <span className="font-semibold">{r.description || '(no description)'}</span>
                  {r.reference && <div className="text-sm font-normal text-un1t-subtle">{r.reference}</div>}
                </>
              ),
            },
            { key: 'date', header: 'Date', render: (r) => <span className="whitespace-nowrap">{r.line_date}</span> },
            { key: 'amount', header: 'Amount', align: 'right', render: (r) => <span className={`whitespace-nowrap font-semibold ${Number(r.amount) < 0 ? '' : 'text-tone-mint-ink'}`}>{eur(r.amount)}</span> },
            { key: 'account', header: 'Account', render: (r) => r.bank_account_name || null },
            {
              key: 'status', header: 'Status',
              render: (r) => {
                // A queued line is mid-hunt (the cron hasn't resolved it
                // yet): show that instead of the stale base status.
                if (r.hunt_queued_at) return <Tag tone="neutral">Searching inbox…</Tag>
                const st = STATUS[r.status] || STATUS.uncovered
                return (
                  <>
                    <Tag tone={st.tone}>{st.label}</Tag>
                    {r.status === 'not_found' && r.hunt_attempts > 0 ? (
                      <div className="mt-1 text-un1t-subtle">Searched {r.hunt_attempts === 1 ? 'once' : `${r.hunt_attempts} times`}, no receipt found</div>
                    ) : null}
                  </>
                )
              },
            },
            { key: 'actions', header: <span className="sr-only">Actions</span>, bare: true, render: (r) => <RowActions line={r} onError={setError} onDone={reload} /> },
          ]}
        />
      )}
      {askDialog}
    </div>
  )
}
