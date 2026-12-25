'use client'

// WebhookDeadLetterTable — interactive client half of /admin/webhook-dead-letter
// (DEADLETTER-UI.1). Lists captured events that 200'd their provider but were
// never processed: unroutable/unparseable inbound email, exhausted
// postmark_webhook_queue rows (bounces, spam complaints, RFC-8058 one-click
// unsubscribes), sent-but-unfiled ticket mail, and the older glofox/inbody
// captures.
//
// SURFACING ONLY — no auto-processing lives here. Two actions, both explicit:
//   • Replay: shown ONLY when the API says a replay path exists for the row's
//     provider (`replayable`): the registry's automatic re-drivers, or — since
//     MAIL-DEADLETTER.1 — the operator-only inbound-email replay, which
//     re-runs the inbound pipeline on the stored payload. Fix the cause
//     first (add the missing mailbox); a replay that files nothing leaves
//     the row open and says why, inline and on the row. The other
//     email-family sources stay unreplayable — re-queueing an exhausted row
//     resets the retry budget that just ran out, and replaying a
//     sent-but-unfiled email IS the double-send — so those rows only ever
//     offer the human acknowledge path.
//   • Resolve / Discard: records that a human dealt with (or dismissed) the
//     event, which is what removes it from the integration-health count.
//
// The payload summary is TEXT ONLY, via summarizeDeadLetter — these payloads
// carry full message bodies, and html_body is never rendered outside the
// sanctioned sanitiser path. This table shows envelopes, never bodies.

import { useCallback, useEffect, useMemo, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { Button, Loading, Tag } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import { INPUT, chipClasses } from '@/components/field-classes'
import { Done, ROWS, SMALL } from '@/components/admin/parts'
import LoadProblem from '@/components/maintenance/LoadProblem'
import { changeProblem, readProblem } from '@/components/money/answers'
import { useAsk } from '@/components/use-ask'
import { providerLabel, summarizeDeadLetter, discardConfirmText } from '@/lib/dead-letter-summary'

const STATUS = {
  pending: { label: 'Waiting', tone: 'apricot' },
  failed: { label: 'Failed', tone: 'rose' },
  resolved: { label: 'Resolved', tone: 'mint' },
  discarded: { label: 'Discarded', tone: 'neutral' },
}

const TABS = [
  { key: 'open', label: 'Needs attention' },       // pending + failed
  { key: 'resolved', label: 'Resolved' },
  { key: 'discarded', label: 'Discarded' },
  { key: 'all', label: 'All' },
]

function matchesTab(row, tab) {
  if (tab === 'open') return row.status === 'pending' || row.status === 'failed'
  if (tab === 'all') return true
  return row.status === tab
}

/**
 * MAIL-DEADLETTER.1 — one line per replay answer. `recorded:false` is a clean
 * run that filed nothing: the row stays open on purpose, and the reason is
 * the thing to act on. Keys are the inbound pipeline's own dead-letter codes.
 */
const REPLAY_REASON_HINTS = {
  no_matching_mailbox: 'no active mailbox matches the recipient — add the mailbox under Settings → Email, then replay again',
  no_sender: 'the payload carries no parseable From address; it cannot be filed — discard it',
  claim_in_flight: 'another attempt on this message is still running — try again in a minute',
  missing_message_id: 'the stored payload has no MessageID; it cannot be replayed',
}

export function replayOutcome(row, json) {
  const id = row?.id
  if (json?.success && json?.recorded) {
    if (json.result?.already_filed) {
      return { tone: 'ok', text: `Row ${id}: this message was already filed — nothing to replay, row resolved.` }
    }
    const t = json.result?.ticket_id
    return { tone: 'ok', text: `Row ${id}: replayed and filed${t ? ` on ticket ${t}` : ''} — row resolved.` }
  }
  // `error` is judged BEFORE `recorded:false`: the route stamps recorded:false
  // on every non-resolved answer, including a thrown re-driver, and only the
  // error field tells a failure from a clean run that filed nothing.
  if (json?.recorded === false && !json?.error) {
    const reason = json.reason || 'no_op'
    const hint = REPLAY_REASON_HINTS[reason]
    return { tone: 'warn', text: `Row ${id}: replay ran but filed nothing (${reason})${hint ? ` — ${hint}` : ''}. The row stays open.` }
  }
  return { tone: 'error', text: `Row ${id}: replay failed${json?.error ? ` — ${json.error}` : ''}. Attempt recorded; the row stays open.` }
}

function ago(iso) {
  if (!iso) return '—'
  const secs = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000))
  if (secs < 90) return 'just now'
  if (secs < 3600) return `${Math.round(secs / 60)}m ago`
  if (secs < 86400) return `${Math.round(secs / 3600)}h ago`
  return `${Math.round(secs / 86400)}d ago`
}

export default function WebhookDeadLetterTable() {
  // null until a read worked: a list that did not load is never "all clear".
  const [list, setList] = useState(null)
  const rows = useMemo(() => list || [], [list])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null)
  const [tab, setTab] = useState('open')
  const [provider, setProvider] = useState('')
  const [busyId, setBusyId] = useState(null)
  const [actionError, setActionError] = useState(null)
  // MAIL-DEADLETTER.1 — the last replay's outcome, surfaced inline. A replay
  // is the one action with three answers (filed / nothing to file / failed),
  // and "nothing to file" is a 200 that must not read as success.
  const [replayNotice, setReplayNotice] = useState(null)
  const [ask, askDialog] = useAsk()

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const res = await fetch('/api/admin/webhook-dead-letter')
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.error || `HTTP ${res.status}`)
      setList(json.data || [])
    } catch (e) {
      setLoadError(readProblem(e, 'the list'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const providers = useMemo(
    () => [...new Set(rows.map((r) => r.provider))].sort(),
    [rows]
  )
  const visible = useMemo(
    () => rows.filter((r) => matchesTab(r, tab) && (!provider || r.provider === provider)),
    [rows, tab, provider]
  )
  const openCount = useMemo(() => rows.filter((r) => matchesTab(r, 'open')).length, [rows])

  async function act(row, path, body) {
    setBusyId(row.id)
    setActionError(null)
    setReplayNotice(null)
    try {
      const res = await fetch(`/api/admin/webhook-dead-letter/${row.id}/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body || {}),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`)
      if (path === 'replay') {
        setReplayNotice(replayOutcome(row, json))
      } else if (json.success === false) {
        throw new Error(json.error || `HTTP ${res.status}`)
      }
      await load()
    } catch (e) {
      setActionError(`Row ${row.id}: ${changeProblem(e)}`)
    } finally {
      setBusyId(null)
    }
  }

  const actionable = (row) => row.status === 'pending' || row.status === 'failed'

  // Open rows of the CURRENTLY SELECTED provider — the bulk action's exact
  // scope. It is offered only with a provider chosen, never across sources:
  // clearing a Zoom backlog must not quietly acknowledge an unread inbound
  // email too. Recovery path for the mass-park case — a provider that parks
  // per phone number can leave dozens of rows behind one credential fault, and
  // a per-row-only un-park would mean dozens of clicks right after the
  // operator fixed the single cause.
  const bulkOpenCount = useMemo(
    () => (provider ? rows.filter((r) => r.provider === provider && matchesTab(r, 'open')).length : 0),
    [rows, provider]
  )

  async function bulkResolve() {
    setBusyId('bulk')
    setActionError(null)
    try {
      const res = await fetch('/api/admin/webhook-dead-letter/bulk-resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, status: 'resolved' }),
      })
      const json = await res.json()
      if (!res.ok || json.success === false) throw new Error(json.error || `HTTP ${res.status}`)
      await load()
    } catch (e) {
      setActionError(`Resolve all: ${changeProblem(e)}`)
    } finally {
      setBusyId(null)
    }
  }

  async function askBulk() {
    if (await ask({
      title: `Mark all ${bulkOpenCount} from ${providerLabel(provider)} as resolved?`,
      body: 'Do this once the one cause behind them is fixed. Anything still broken will come back.',
      confirmLabel: 'Mark all resolved',
    })) bulkResolve()
  }

  async function askDiscard(row) {
    if (await ask({ title: 'Discard this?', body: discardConfirmText(row.provider), confirmLabel: 'Discard it', danger: true })) {
      act(row, 'resolve', { status: 'discarded' })
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {TABS.map((t) => (
          <button key={t.key} type="button" aria-pressed={tab === t.key} onClick={() => setTab(t.key)} className={chipClasses(tab === t.key)}>
            {t.label}{t.key === 'open' && openCount > 0 ? ` (${openCount})` : ''}
          </button>
        ))}
        <select aria-label="Source" value={provider} onChange={(e) => setProvider(e.target.value)} className={`${INPUT} max-md:w-full`}>
          <option value="">All sources</option>
          {providers.map((p) => (
            <option key={p} value={p}>{providerLabel(p)}</option>
          ))}
        </select>
        {bulkOpenCount > 0 && (
          <Button type="button" variant="secondary" size="sm" className={SMALL} loading={busyId === 'bulk'} onClick={askBulk}>Resolve all {bulkOpenCount}</Button>
        )}
        <Button type="button" variant="ghost" size="sm" icon={RefreshCw} loading={loading && list !== null} onClick={load} className={`ml-auto ${SMALL}`}>Refresh</Button>
      </div>

      {actionError && <NoteStrip>{actionError}</NoteStrip>}
      {replayNotice && (replayNotice.tone === 'ok'
        ? <Done>{replayNotice.text}</Done>
        : <NoteStrip tone={replayNotice.tone === 'warn' ? 'apricot' : 'rose'}>{replayNotice.text}</NoteStrip>)}
      {loadError && <LoadProblem what={list ? 'The list could not be refreshed, so it may be out of date.' : 'The list could not be loaded.'} detail={loadError} onRetry={load} />}

      {list === null ? (loading && <Loading inline size="sm" label="Loading…" className="text-un1t-subtle" />) : visible.length === 0 ? (
        <p className="border-y border-un1t-border py-4 text-sm text-un1t-subtle">{tab === 'open' ? 'Nothing needs attention.' : 'Nothing here.'}</p>
      ) : (
        <ul className={ROWS}>
          {visible.map((row) => {
            const summary = summarizeDeadLetter(row)
            const busy = busyId === row.id
            const status = STATUS[row.status] || { label: row.status, tone: 'neutral' }
            return (
              <li key={row.id} className="flex flex-wrap items-start gap-x-8 gap-y-3 py-4">
                <div className="min-w-0 flex-[1_1_320px] space-y-1 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-un1t-text">{providerLabel(row.provider)}</span>
                    <Tag tone={status.tone}>{status.label}</Tag>
                  </div>
                  {summary ? <p className="break-words text-un1t-text">{summary}</p> : null}
                  {row.error ? <p className="break-words text-un1t-subtle">{String(row.error).slice(0, 300)}</p> : null}
                  <p className="text-un1t-subtle">Row {row.id}, {ago(row.received_at)}, {row.attempts} attempt{row.attempts === 1 ? '' : 's'}</p>
                  {actionable(row) && !row.replayable && <p className="text-un1t-subtle">This one cannot be replayed. Sort it out by hand, then mark it resolved.</p>}
                </div>
                {actionable(row) && (
                  <div className="flex flex-wrap gap-2">
                    {row.replayable && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        className={SMALL}
                        disabled={busy}
                        onClick={() => act(row, 'replay')}
                        title={row.provider === 'postmark_inbound'
                          ? 'Runs the stored email again. Fix the cause first, such as a missing mailbox. It is filed as if it had just arrived, so staff get the new mail alert even for old mail.'
                          : 'Runs the stored event again.'}
                      >
                        Replay
                      </Button>
                    )}
                    <Button type="button" variant="secondary" size="sm" className={SMALL} disabled={busy} onClick={() => act(row, 'resolve', { status: 'resolved' })}>Mark resolved</Button>
                    <Button type="button" variant="ghost" size="sm" className={SMALL} disabled={busy} onClick={() => askDiscard(row)}>Discard</Button>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}

      <p className="text-sm text-un1t-subtle">The newest 200. Only addresses, subjects and event names are shown, never the message itself.</p>
      {askDialog}
    </div>
  )
}
