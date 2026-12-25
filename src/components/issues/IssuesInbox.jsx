// REPORT-ISSUE.2 — interactive inbox UI for owner / master.
//
// Tabs across the four statuses (open + in_progress collapsed into
// "Open" since they share the same handler queue), list of issues,
// drill-in drawer with the photo carousel + Claim / Resolve / Close
// actions. All mutation goes through /api/issues/[id]/{claim,
// resolve, close}; the list re-fetches after each one.

'use client'

import { useEffect, useState, useCallback } from 'react'
import { Loader2, ImageOff, Image as ImageIcon, CheckCircle2 } from 'lucide-react'
import { Button, EmptyState, Field, Loading, Modal, Tag } from '@/components/ui'
import { INPUT, chipClasses } from '@/components/field-classes'
import NoteStrip from '@/components/NoteStrip'
import { formatRecordDay } from '@/lib/record-time'

const TABS = [
  { key: 'open',     label: 'Open',         statuses: ['open', 'in_progress'] },
  { key: 'resolved', label: 'Resolved',     statuses: ['resolved'] },
  { key: 'closed',   label: 'Closed',       statuses: ['closed'] },
]

const STATUS = {
  open:        { tone: 'apricot', label: 'Open' },
  in_progress: { tone: 'plum',    label: 'In progress' },
  resolved:    { tone: 'mint',    label: 'Resolved' },
  closed:      { tone: 'neutral', label: 'Closed' },
}

// The Open tab, split so what nobody has picked up comes first. The order
// inside each group is the one the API sends (newest first).
const OPEN_GROUPS = [
  { title: 'Not claimed yet', has: (r) => r.status !== 'in_progress' },
  { title: 'In progress', has: (r) => r.status === 'in_progress' },
]

function timeAgo(iso, zone) {
  if (!iso) return ''
  const ms = Date.now() - new Date(iso).getTime()
  if (ms < 60_000) return 'just now'
  const min = Math.floor(ms / 60_000)
  if (min < 60) return `${min} min ago`
  const h = Math.floor(min / 60)
  if (h < 24) return `${h}h ago`
  const d = Math.floor(h / 24)
  if (d < 7) return `${d}d ago`
  return formatRecordDay(iso, zone)
}

export default function IssuesInbox({ timeZone }) {
  const [tab, setTab] = useState('open')
  const [rows, setRows] = useState(null)
  const [error, setError] = useState(null)
  const [selectedId, setSelectedId] = useState(null)

  const load = useCallback(async () => {
    setError(null)
    const statuses = TABS.find((t) => t.key === tab).statuses.join(',')
    try {
      const r = await fetch(`/api/issues/inbox?status=${statuses}`, { cache: 'no-store' })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setError(j.error || `Failed (${r.status})`)
        setRows([])
        return
      }
      setRows(j.data || [])
    } catch (e) {
      setError(e.message || 'Network error')
      setRows([])
    }
  }, [tab])

  useEffect(() => { setRows(null); load() }, [load])

  const groups = tab === 'open'
    ? OPEN_GROUPS.map((g) => ({ ...g, rows: (rows || []).filter(g.has) })).filter((g) => g.rows.length > 0)
    : [{ rows: rows || [] }]

  return (
    <>
      <div role="group" aria-label="Issue status" className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 py-1 md:mx-0 md:flex-wrap md:px-0">
        {TABS.map((t) => (
          <button key={t.key} type="button" onClick={() => setTab(t.key)} aria-pressed={tab === t.key} className={chipClasses(tab === t.key)}>
            {t.label}
          </button>
        ))}
      </div>

      {error ? (
        <NoteStrip>
          <p>We couldn&rsquo;t load the issues. {error}</p>
          <Button variant="secondary" size="sm" className="mt-2 max-md:h-11" onClick={load}>Try again</Button>
        </NoteStrip>
      ) : rows === null ? (
        <Loading label="Loading issues" />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<CheckCircle2 className="h-6 w-6" />}
          title="All clear"
          description={tab === 'open' ? 'No open issues at this studio.' : `No ${tab} issues to show.`}
        />
      ) : (
        <div className="space-y-8">
          {groups.map((g) => (
            <section key={g.title || tab}>
              {g.title && <h2 className="mb-2 text-base font-semibold text-un1t-text green:text-lg green:font-bold">{g.title}</h2>}
              <ul className="divide-y divide-un1t-border border-y border-un1t-border">
                {g.rows.map((r) => <li key={r.id}><IssueRow issue={r} timeZone={timeZone} onOpen={() => setSelectedId(r.id)} /></li>)}
              </ul>
            </section>
          ))}
        </div>
      )}

      {selectedId && (
        <IssueDrawer
          id={selectedId}
          timeZone={timeZone}
          onClose={() => setSelectedId(null)}
          onChanged={() => { load() }}
        />
      )}
    </>
  )
}

function StatusTag({ status }) {
  const { tone, label } = STATUS[status] || STATUS.open
  return <Tag tone={tone}>{label}</Tag>
}

function IssueRow({ issue: r, timeZone, onOpen }) {
  const photos = Array.isArray(r.issue_attachments) ? r.issue_attachments.length : 0
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full flex-wrap items-start gap-x-6 gap-y-1.5 py-3.5 text-left hover:bg-un1t-control focus-visible:outline focus-visible:outline-2 focus-visible:outline-un1t-accent"
    >
      <span className="min-w-0 flex-[1_1_260px]">
        <span className="line-clamp-2 break-words text-sm font-semibold text-un1t-text green:text-[15px]">{r.description}</span>
        <span className="mt-0.5 block text-sm text-un1t-subtle">
          {r.submitter?.full_name || 'Staff'}{r.claimant?.full_name ? ` · claimed by ${r.claimant.full_name}` : ''}
        </span>
      </span>
      <span className="flex items-center gap-3 text-sm text-un1t-subtle">
        {photos > 0 && (
          <span className="inline-flex items-center gap-1">
            <ImageIcon className="h-4 w-4" aria-hidden="true" /> {photos}<span className="sr-only"> {photos === 1 ? 'photo' : 'photos'}</span>
          </span>
        )}
        <span>{timeAgo(r.created_at, timeZone)}</span>
        <StatusTag status={r.status} />
      </span>
    </button>
  )
}

// ───────────────────────────────────────────────────────────────
// Drawer — single-issue drill-in with handler actions
// ───────────────────────────────────────────────────────────────

function IssueDrawer({ id, timeZone, onClose, onChanged }) {
  const [issue, setIssue] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(null)   // 'claim' | 'resolve' | 'close'
  const [resolving, setResolving] = useState(false)
  const [notes, setNotes] = useState('')

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/issues/${id}/inbox`, { cache: 'no-store' })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setError(j.error || `Failed (${r.status})`)
        return
      }
      setError(null)
      setIssue(j.data)
    } catch (e) {
      setError(e.message || 'Network error')
    }
  }, [id])

  useEffect(() => { load() }, [load])

  async function act(path, kind) {
    setBusy(kind); setError(null)
    try {
      const opts = { method: 'POST' }
      if (kind === 'resolve') {
        opts.headers = { 'Content-Type': 'application/json' }
        opts.body = JSON.stringify({ notes: notes.trim() })
      }
      const r = await fetch(`/api/issues/${id}/${path}`, opts)
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setError(j.error || `${kind} failed (${r.status})`)
        return
      }
      setIssue(j.data)
      onChanged?.()
      if (kind === 'resolve') {
        setResolving(false)
        setNotes('')
      }
    } catch (e) {
      setError(e.message || 'Network error')
    } finally {
      setBusy(null)
    }
  }

  const canClaim   = issue?.status === 'open'
  const canResolve = issue?.status === 'open' || issue?.status === 'in_progress'
  const canClose   = issue?.status === 'resolved'

  const footer = !issue ? undefined : resolving ? (
    <>
      <Button variant="secondary" className="max-md:h-11" onClick={() => { setResolving(false); setNotes('') }}>Cancel</Button>
      <Button className="max-md:h-11" onClick={() => act('resolve', 'resolve')} loading={busy === 'resolve'} disabled={notes.trim().length === 0}>
        Mark resolved
      </Button>
    </>
  ) : canClaim || canResolve || canClose ? (
    <>
      {canClaim && <Button variant="secondary" className="max-md:h-11" onClick={() => act('claim', 'claim')} loading={busy === 'claim'}>Claim</Button>}
      {canResolve && <Button className="max-md:h-11" onClick={() => setResolving(true)}>Mark resolved</Button>}
      {canClose && <Button variant="secondary" className="max-md:h-11" onClick={() => act('close', 'close')} loading={busy === 'close'}>Close issue</Button>}
    </>
  ) : undefined

  return (
    <Modal open onClose={onClose} title="Reported issue" size="lg" footer={footer}>
      <div className="space-y-5">
        {!issue ? (
          error ? (
            <NoteStrip>
              <p>We couldn&rsquo;t load this issue. {error}</p>
              <Button variant="secondary" size="sm" className="mt-2 max-md:h-11" onClick={load}>Try again</Button>
            </NoteStrip>
          ) : <Loading label="Loading the issue" />
        ) : (
          <>
            <div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-un1t-subtle">
                <StatusTag status={issue.status} />
                <span>
                  {issue.submitter?.full_name || 'Staff'}
                  {issue.locations?.name ? ` · ${issue.locations.name}` : ''} · {timeAgo(issue.created_at, timeZone)}
                </span>
              </div>
              <p className="mt-3 whitespace-pre-wrap break-words text-base text-un1t-text">{issue.description}</p>
              {issue.status === 'in_progress' && issue.claimant?.full_name && (
                <p className="mt-2 text-sm text-un1t-subtle">Claimed by {issue.claimant.full_name}</p>
              )}
            </div>

            {Array.isArray(issue.issue_attachments) && issue.issue_attachments.length > 0 && (
              <PhotoStrip issueId={issue.id} attachments={issue.issue_attachments} />
            )}

            {(issue.status === 'resolved' || issue.status === 'closed') && (
              <div className="rounded-lg bg-tone-mint p-3 text-sm text-tone-mint-ink">
                <p className="font-semibold">Resolved{issue.resolver?.full_name ? ` by ${issue.resolver.full_name}` : ''}</p>
                <p className="mt-1 whitespace-pre-wrap break-words">{issue.resolution_notes || 'No notes were left.'}</p>
              </div>
            )}

            {resolving && (
              <Field id="issue-resolution" label="Resolution notes" hint="Sent to the person who reported it.">
                {(props) => (
                  <textarea
                    {...props}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="What was fixed / replaced / cleaned?"
                    maxLength={2000}
                    rows={4}
                    className={`${INPUT} w-full`}
                  />
                )}
              </Field>
            )}

            {error && <NoteStrip>{error}</NoteStrip>}
          </>
        )}
      </div>
    </Modal>
  )
}

// ───────────────────────────────────────────────────────────────
// Photo strip — signed-URL render of each attachment
// ───────────────────────────────────────────────────────────────

function PhotoStrip({ issueId, attachments }) {
  return (
    <div>
      <h3 className="mb-2 text-sm font-medium text-un1t-text">Photos</h3>
      <div className="grid grid-cols-3 gap-2">
        {attachments
          .slice()
          .sort((a, b) => (a.position || 0) - (b.position || 0))
          .map((a) => (
            <Photo key={a.id} issueId={issueId} attachment={a} />
          ))}
      </div>
    </div>
  )
}

function Photo({ issueId, attachment }) {
  // Reuses the submitter-side signed-URL endpoint (which has owner
  // semantics for `submitter_id` check). Since handlers may NOT be
  // the submitter, this would 404. So we hit the inbox-specific
  // signed-URL endpoint instead.
  const [url, setUrl] = useState(null)
  const [err, setErr] = useState(false)

  useEffect(() => {
    let alive = true
    fetch(`/api/issues/${issueId}/inbox/attachments/${attachment.id}`)
      .then((r) => r.json())
      .then((j) => {
        if (!alive) return
        if (j.success === false || !j.data?.url) { setErr(true); return }
        setUrl(j.data.url)
      })
      .catch(() => alive && setErr(true))
    return () => { alive = false }
  }, [issueId, attachment.id])

  if (err || !url) {
    return (
      <div className="flex aspect-square flex-col items-center justify-center gap-1 rounded-lg border border-un1t-border bg-un1t-control p-2 text-center text-xs text-un1t-subtle">
        {err ? <><ImageOff className="h-5 w-5" aria-hidden="true" /> This photo didn&rsquo;t load</>
          : <Loader2 className="h-5 w-5 animate-spin" aria-label="Loading the photo" />}
      </div>
    )
  }
  return (
    <a href={url} target="_blank" rel="noreferrer">
      <img src={url} alt="Reported issue, opens full size" className="aspect-square w-full rounded-lg border border-un1t-border object-cover" />
    </a>
  )
}
