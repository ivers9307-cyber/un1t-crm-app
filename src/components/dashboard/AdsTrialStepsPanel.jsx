'use client'
// TRIALPANEL.1 — the €39 trial page's steps on /dashboard/ads: for the studio
// the Ads page is on, how many visits to /trial saw the card, got past the
// class choice, reached payment, and how many bought, over a chosen period,
// with a split by ad. Counts only: nothing here says who a visitor is.
//
// The server page hands over the default period (`initial`, the same "Last 30
// days" the rest of the page is on), so the first paint needs no fetch and a
// page refresh brings new numbers. Any other period, and a retry, is fetched
// from /api/dashboard/ads/trial-steps, which checks the studio and the
// permission again. A period that could not be read shows no number.
//
// How the numbers are counted lives in the database function
// (trial_page_step_counts, mig 928) and src/lib/ads/trial-steps.js.

import { useEffect, useState } from 'react'
import { Card, Table, Button, Loading } from '@/components/ui'
import { formatRecordDay, formatRecordTime } from '@/lib/record-time'
import { useViewerZone } from '@/lib/use-viewer-zone'
import { TRIAL_STEP_RANGES, DEFAULT_TRIAL_STEP_RANGE } from '@/lib/ads/trial-step-ranges'

const SELECT = 'rounded-md border border-un1t-border bg-un1t-surface px-2 py-1.5 text-sm text-un1t-text'
const COUNTED_FROM = { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }

const num = (v) => Number(v || 0).toLocaleString('en-IE')
const visits = (v) => `${num(v)} ${Number(v) === 1 ? 'visit' : 'visits'}`

async function getJson(url) {
  const res = await fetch(url, { credentials: 'same-origin' })
  const body = await res.json().catch(() => null)
  if (!res.ok || !body?.success) throw new Error(body?.error || `HTTP ${res.status}`)
  return body.data
}

// The ad tag is whatever the link carried (a public page saved it, cut to 200
// characters), so it is only ever written as text. On a wide screen a long one
// is cut to one line with its full text on hover; on a phone, where nothing
// hovers, it wraps in a narrow column so the numbers stay beside it.
const AD_COLUMNS = [
  {
    key: 'tag',
    header: 'Ad',
    render: (row) => (row.tag == null
      ? <span className="text-un1t-subtle">No ad tag</span>
      : <span className="block w-max max-w-[11rem] break-words sm:w-auto sm:max-w-[28rem] sm:truncate" title={row.tag}>{row.tag}</span>),
  },
  { key: 'view', header: 'Saw the card', align: 'right', className: 'tabular-nums', render: (row) => num(row.view) },
  { key: 'classStep', header: 'Class step', align: 'right', className: 'tabular-nums', render: (row) => num(row.classStep) },
  { key: 'checkout', header: 'Reached payment', align: 'right', className: 'tabular-nums', render: (row) => num(row.checkout) },
  { key: 'sales', header: 'Bought', align: 'right', className: 'tabular-nums font-semibold', render: (row) => num(row.sales) },
]

function periodDays(win) {
  if (!win?.since || !win?.until) return null
  const from = formatRecordDay(win.since, win.zone)
  const to = formatRecordDay(win.until, win.zone)
  if (!from || !to) return null
  return win.since === win.until ? from : `${from} to ${to}`
}

function Stages({ stages }) {
  const top = stages[0]?.visits || 0
  let worstIdx = -1
  let worstDrop = 0
  stages.forEach((s, i) => {
    if (i > 0 && s.dropFromPrev > worstDrop) { worstDrop = s.dropFromPrev; worstIdx = i }
  })
  return (
    <ol className="space-y-2.5">
      {stages.map((s, i) => (
        <li key={s.key}>
          <div className="flex items-center justify-between text-sm mb-1">
            <span className="text-un1t-text">{s.label}</span>
            <span className="tabular-nums text-un1t-subtle">{top > 0 ? `${num(s.visits)} · ${s.pctOfTop}%` : num(s.visits)}</span>
          </div>
          <div className="h-2.5 rounded-full bg-black/5 overflow-hidden">
            <div
              className={`h-full rounded-full ${i === worstIdx ? 'bg-amber-500' : 'bg-blue-500'}`}
              style={{ width: `${s.visits > 0 ? Math.max(s.pctOfTop, 1) : 0}%` }}
            />
          </div>
          {i > 0 && s.dropFromPrev > 0 && (
            <div className={`text-xs mt-0.5 ${i === worstIdx ? 'text-amber-700 font-medium' : 'text-un1t-subtle'}`}>
              −{s.dropFromPrev}% from previous{i === worstIdx ? ' — biggest drop' : ''}
            </div>
          )}
          {s.key === 'class' && (s.chose > 0 || s.skipped > 0) && (
            <div className="text-xs mt-0.5 text-un1t-subtle">{num(s.chose)} chose a class · {num(s.skipped)} skipped</div>
          )}
        </li>
      ))}
    </ol>
  )
}

/**
 * @param {object} props
 * @param {string} props.locationId the studio the Ads page is on (the page gives this panel a `key` of it)
 * @param {object} props.initial loadTrialSteps()'s answer for the default period, from the server
 */
export default function AdsTrialStepsPanel({ locationId, initial }) {
  const viewerZone = useViewerZone()
  const serverRange = initial?.range || DEFAULT_TRIAL_STEP_RANGE
  const [range, setRange] = useState(serverRange)
  const [attempt, setAttempt] = useState(0)
  const [fetched, setFetched] = useState(null)

  // The server's own read covers its period until someone asks to try again.
  const fromServer = range === serverRange && attempt === 0
  const want = `${range}:${attempt}`
  useEffect(() => {
    if (fromServer) return undefined
    let live = true
    getJson(`/api/dashboard/ads/trial-steps?location_id=${encodeURIComponent(locationId)}&range=${encodeURIComponent(range)}`)
      .then((data) => { if (live) setFetched({ want, data }) })
      .catch(() => { if (live) setFetched({ want, data: null }) })
    return () => { live = false }
    // `initial` is here so a page refresh reads a fetched period again too.
  }, [locationId, range, want, fromServer, initial])

  // undefined: still loading. null: it could not be read.
  const shown = fromServer ? (initial || null) : (fetched?.want === want ? fetched.data : undefined)
  const loading = shown === undefined
  const unreadable = !loading && (!shown || shown.failed || !shown.available)
  const data = loading || unreadable ? null : shown

  const pagePath = initial?.pagePath || ''
  const days = periodDays(shown?.window)
  const stages = data?.stages || []
  const ads = data?.ads || []
  const quiet = !!data && stages.every((s) => !s.visits) && !data.pickerVisits && ads.length === 0

  return (
    <Card padding="md">
      <div className="flex items-start justify-between gap-3 mb-4">
        <div>
          <div className="text-sm font-bold text-un1t-text">Trial page steps</div>
          <div className="text-xs text-un1t-subtle">Visits to {pagePath} at this studio{days ? ` · ${days}` : ''}</div>
        </div>
        <select aria-label="Date range" className={SELECT} value={range} onChange={(e) => setRange(e.target.value)}>
          {TRIAL_STEP_RANGES.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
        </select>
      </div>

      {loading && <Loading inline />}

      {unreadable && (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-un1t-subtle">The trial page steps could not be read.</p>
          <Button variant="secondary" size="sm" onClick={() => setAttempt((a) => a + 1)}>Try again</Button>
        </div>
      )}

      {data && !data.recorded && (
        <p className="text-sm text-un1t-subtle">Nothing recorded yet. This fills in as people open {pagePath} for this studio.</p>
      )}

      {data?.recorded && data.countedFrom && (
        <p className="rounded-lg bg-amber-500/10 text-amber-700 text-xs px-3 py-2 mb-4">
          Counted from {formatRecordTime(data.countedFrom, shown.window?.zone, COUNTED_FROM, 'en-IE', viewerZone)}, when this studio&apos;s first step was recorded. Nothing before that is counted, sales included.
        </p>
      )}

      {data?.recorded && quiet && <p className="text-sm text-un1t-subtle">No visits or sales in this period.</p>}

      {data?.recorded && !quiet && (
        <>
          <Stages stages={stages} />

          {data.pickerVisits > 0 && (
            <div className="mt-4 rounded-lg bg-un1t-surface border border-un1t-border px-3 py-2">
              <div className="text-sm text-un1t-text">{visits(data.pickerVisits)} opened {pagePath} with no studio picked · {num(data.choseStudio)} chose this studio</div>
              <div className="text-xs text-un1t-subtle">The same visits are filed under every studio the page offers: read this number once, never add it across studios.</div>
            </div>
          )}

          {ads.length > 0 && (
            <div className="mt-5">
              <div className="text-sm font-bold text-un1t-text">By ad</div>
              <div className="text-xs text-un1t-subtle mb-1">The ad name the link carried (utm_content). A visit that arrived with none has no ad tag.</div>
              <Table
                className="overflow-x-auto"
                columns={AD_COLUMNS}
                rows={ads}
                rowKey={(row) => (row.tag == null ? 'untagged' : `tag:${row.tag}`)}
              />
              {data.moreAds > 0 && (
                <p className="text-xs text-un1t-subtle mt-2">{num(data.moreAds)} more ad {data.moreAds === 1 ? 'tag' : 'tags'} not shown.</p>
              )}
            </div>
          )}

          <p className="text-xs text-un1t-subtle mt-4">
            A visit is one browser tab, staff visits included. Bought is paid trials from this page&apos;s purchase records, not a step the browser reported, so it can be higher than the step before it.
          </p>
        </>
      )}
    </Card>
  )
}
