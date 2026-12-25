'use client'

// AVAIL.1 — "My availability". A coach says when they CANNOT work: weekly
// times (a day and a window, or the whole day) and dates (a day or a range,
// all day or a window, with a note). Everything else counts as available.
// No approval; the managers at every studio the coach belongs to get one
// notification per save. The rules and the words for what is wrong are
// shared/availability.js's, the same the server applies (PUT
// /api/schedule/availability re-checks everything; this only says it sooner).
//
// A dated rule that has already started (AVAIL.1a's contract,
// carryStartedRules): only its last day and its note can change, or it can be
// removed. The row is sent back with its STORED start; the server keeps the
// days already gone as history and carries the rule on from today. The client
// judges every row with the same knownKeys the route does, so a new or moved
// rule starting before today is refused here, not only after a round trip.

import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, Plus, Trash2 } from 'lucide-react'
import { Button, EmptyState, Loading, PageHeader } from '@/components/ui'
import {
  AVAILABILITY_WEEKDAYS, AVAILABILITY_WEEKDAY_LABELS, AVAILABILITY_LIMITS, normaliseRule, ruleProblem,
  carryStartedRules,
} from '@shared/availability'
import { readJson } from './schedule/useScheduleData'
import { INPUT } from './field-classes'
import FormSection from './FormSection'
import { useAsk } from './use-ask'
import { rowToPayload, planSave, placeIssues, isDirty } from '@/lib/availability-editor-model'

// A stable React key per row: rules have no id in the own GET's shape, and
// an index key would move a half-typed note onto the wrong row on Remove.
let keySeq = 0
const nextKey = () => ++keySeq

function toRow(rule, todayIso) {
  return {
    key: nextKey(),
    kind: rule.kind,
    // The stored start of a dated rule that began before today (the row can
    // no longer move it), else null. YYYY-MM-DD strings order as dates.
    startedOn: rule.kind === 'dated' && rule.start_date && rule.start_date < todayIso ? rule.start_date : null,
    weekday: rule.weekday || 'mon',
    start_date: rule.start_date || '',
    end_date: rule.end_date || '',
    all_day: rule.all_day === true,
    start_time: rule.start_time || '',
    end_time: rule.end_time || '',
    note: rule.note || '',
  }
}
const rowsFrom = (data, todayIso) => [...(data?.weekly || []), ...(data?.dated || [])].map((r) => toRow(r, todayIso))
// The stored dated rules that started before today: carryStartedRules'
// `stored`, exactly what the route reads back before it judges a save.
const startedFrom = (data, todayIso) => (data?.dated || []).map(normaliseRule).filter((r) => r && r.start_date < todayIso)

function rowProblem(row, todayIso, stored) {
  const rule = normaliseRule({ ...rowToPayload(row), kind: row.kind })
  if (row.kind !== 'dated') return ruleProblem(rule, { todayIso })
  const carried = carryStartedRules({ weekly: [], dated: [rule] }, stored, todayIso)
  return ruleProblem(carried.input.dated[0], { todayIso, knownKeys: carried.knownKeys })
}
// '2026-09-20' → '20 Sep', from the digits (no Date, so no timezone moves a day).
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const dayMonth = (iso) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1] || ''}`.trim()

const LEAVE_QUESTION = {
  title: 'Leave without saving?',
  body: 'You have unsaved changes to your availability.',
  confirmLabel: 'Leave without saving',
  cancelLabel: 'Stay here',
}

// Leaving with unsaved changes. A reload, a closed tab or another site fires
// beforeunload; the schedule tabs and the sidebar are <Link>s, whose in-app
// navigation never does, so a click on a same-site link is asked about here,
// in the capture phase (before Link's own handler): the click is stopped, and
// made again if the answer is yes.
// Both are wrapped: a browser that refuses either must not break the page.
function useLeaveGuard(active, ask) {
  const leaving = useRef(false)
  useEffect(() => {
    if (!active) return undefined
    const onBeforeUnload = (e) => {
      if (leaving.current) return
      try {
        e.preventDefault()
        e.returnValue = ''
      } catch { /* the browser's own prompt, or none */ }
    }
    const onClick = (e) => {
      if (leaving.current) return
      try {
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
        const link = e.target instanceof Element ? e.target.closest('a[href]') : null
        if (!link || (link.target && link.target !== '_self') || link.hasAttribute('download')) return
        const to = new URL(link.href, window.location.href)
        if (to.origin !== window.location.origin) return // beforeunload asks
        if (to.pathname === window.location.pathname && to.search === window.location.search) return
        e.preventDefault()
        e.stopPropagation()
        ask(LEAVE_QUESTION).then((yes) => {
          if (!yes) return
          leaving.current = true
          // A link in a menu that has closed since cannot be pressed again.
          if (link.isConnected) link.click()
          else window.location.assign(to.href)
          leaving.current = false
        })
      } catch { /* never block navigation because the guard failed */ }
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    document.addEventListener('click', onClick, true)
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload)
      document.removeEventListener('click', onClick, true)
    }
  }, [active, ask])
}

const inputClass = `w-full ${INPUT}`
const labelClass = 'flex flex-col gap-1 text-sm font-medium text-un1t-text max-md:min-w-0 max-md:flex-[1_1_130px]'

// `name` ('weekly time 2', 'date 1') makes every input's accessible name
// unique on the page ("From, weekly time 2"), so a screen reader's form list
// says which row a field belongs to. A problem is tied to the row's inputs
// with aria-describedby and aria-invalid; so is the "already started" note.
function RuleRow({ row, name, todayIso, stored, showProblem, serverIssues, onChange, onRemove }) {
  const set = (patch) => onChange({ ...row, ...patch })
  // The client's own check first; else what the server said about this row
  // (placed by placeIssues against the order the server indexed).
  const problem = (showProblem ? rowProblem(row, todayIso, stored) : null)
    || (serverIssues?.length ? serverIssues.join('. ') : null)
  const started = Boolean(row.startedOn)
  const problemId = `availability-row-${row.key}-problem`
  const startedId = `availability-row-${row.key}-started`
  const describedBy = [started && startedId, problem && problemId].filter(Boolean).join(' ') || undefined
  const a11y = (field) => ({ 'aria-label': `${field}, ${name}`, 'aria-describedby': describedBy, 'aria-invalid': problem ? true : undefined })
  return (
    <li className="py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-end gap-3">
        {row.kind === 'weekly' ? (
          <label className={labelClass}>
            Day
            <select {...a11y('Day of the week')} className={inputClass} value={row.weekday} onChange={(e) => set({ weekday: e.target.value })}>
              {AVAILABILITY_WEEKDAYS.map((d) => <option key={d} value={d}>{AVAILABILITY_WEEKDAY_LABELS[d]}</option>)}
            </select>
          </label>
        ) : (
          <>
            <label className={labelClass}>
              First day
              <input
                {...a11y('First day')} type="date" min={todayIso} className={inputClass} value={row.start_date} disabled={started}
                // Moving the first day past the last drags the last day with
                // it, so a one-day entry stays one day.
                onChange={(e) => set({ start_date: e.target.value, end_date: row.end_date && row.end_date >= e.target.value ? row.end_date : e.target.value })}
              />
            </label>
            <label className={labelClass}>
              Last day
              <input {...a11y('Last day')} type="date" min={started ? todayIso : (row.start_date || todayIso)} className={inputClass} value={row.end_date} onChange={(e) => set({ end_date: e.target.value })} />
            </label>
          </>
        )}
        <label className="flex min-h-[44px] items-center gap-2 text-sm text-un1t-text max-md:w-full md:min-h-[38px]">
          <input {...a11y('All day')} type="checkbox" className="h-4 w-4 accent-un1t-accent" checked={row.all_day} disabled={started} onChange={(e) => set({ all_day: e.target.checked })} />
          All day
        </label>
        {!row.all_day && (
          <>
            <label className={labelClass}>
              From
              <input {...a11y('From')} type="time" className={inputClass} value={row.start_time} disabled={started} onChange={(e) => set({ start_time: e.target.value })} />
            </label>
            <label className={labelClass}>
              To
              <input {...a11y('To')} type="time" className={inputClass} value={row.end_time} disabled={started} onChange={(e) => set({ end_time: e.target.value })} />
            </label>
          </>
        )}
        <label className={`${labelClass} grow md:min-w-[10rem]`}>
          Note (optional)
          <input {...a11y('Note')} type="text" maxLength={AVAILABILITY_LIMITS.noteChars} className={inputClass} value={row.note} onChange={(e) => set({ note: e.target.value })} />
        </label>
        <Button variant="ghost" size="sm" icon={Trash2} onClick={onRemove} aria-label={`Remove ${name}`}>Remove</Button>
      </div>
      {started && (
        <p id={startedId} className="mt-2 text-sm text-un1t-subtle">
          Started {dayMonth(row.startedOn)}. The days already gone stay as they are: you can change the last day or the note, or remove it from today.
        </p>
      )}
      {problem && <p id={problemId} className="mt-2 text-sm font-medium text-un1t-danger">{problem}</p>}
    </li>
  )
}

export default function AvailabilityEditor({ todayIso }) {
  const [rows, setRows] = useState(null)
  const [stored, setStored] = useState([])
  // The last { weekly, dated } the server answered (load or save): what
  // "unsaved changes" is measured against.
  const [saved, setSaved] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const [saving, setSaving] = useState(false)
  const [showProblems, setShowProblems] = useState(false)
  const [message, setMessage] = useState(null) // { tone: 'ok' | 'error', text }
  // { [rowKey]: [message] } from the last refused save; a row's entry goes
  // when that row is edited or removed.
  const [serverIssues, setServerIssues] = useState({})

  const load = useCallback(() => {
    let live = true
    setLoadError(null)
    readJson('/api/schedule/availability')
      .then((body) => {
        if (!live) return
        setRows(rowsFrom(body.data, todayIso))
        setStored(startedFrom(body.data, todayIso))
        setSaved(body.data)
      })
      .catch((e) => { if (live) setLoadError(e?.message || 'Could not load your availability') })
    return () => { live = false }
  }, [todayIso])
  useEffect(() => load(), [load])

  const dropIssues = (key) => setServerIssues((prev) => {
    if (!(key in prev)) return prev
    const next = { ...prev }
    delete next[key]
    return next
  })
  const update = (key, next) => {
    setRows((prev) => prev.map((r) => (r.key === key ? next : r)))
    dropIssues(key)
  }
  const remove = (key) => {
    setRows((prev) => prev.filter((r) => r.key !== key))
    dropIssues(key)
  }
  const add = (kind) => setRows((prev) => [...prev, kind === 'weekly'
    ? { key: nextKey(), kind, weekday: 'mon', start_date: '', end_date: '', all_day: false, start_time: '', end_time: '', note: '' }
    : { key: nextKey(), kind, weekday: 'mon', start_date: todayIso, end_date: todayIso, all_day: true, start_time: '', end_time: '', note: '' }])

  async function save() {
    setShowProblems(true)
    if (rows.some((r) => rowProblem(r, todayIso, stored))) {
      setMessage({ tone: 'error', text: 'Fix the entries marked below, then save.' })
      return
    }
    setSaving(true)
    setMessage(null)
    setServerIssues({})
    // The server's own order, so the issue paths it answers index `sent`.
    const { body: payload, sent } = planSave(rows)
    try {
      const res = await fetch('/api/schedule/availability', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const body = await res.json().catch(() => null)
      if (!res.ok || !body?.success) {
        const placed = placeIssues(body?.issues, sent)
        setServerIssues(placed.byRow)
        const general = placed.general.length ? placed.general.join('. ') : null
        const marked = Object.keys(placed.byRow).length ? 'Fix the entries marked below, then save.' : null
        setMessage({ tone: 'error', text: general || marked || body?.error || `Could not save (${res.status}).` })
        return
      }
      setRows(rowsFrom(body.data, todayIso))
      setStored(startedFrom(body.data, todayIso))
      setSaved(body.data)
      setShowProblems(false)
      setMessage({ tone: 'ok', text: body.data?.changed ? 'Saved. Your managers will get a notification.' : 'Nothing changed.' })
    } catch {
      setMessage({ tone: 'error', text: 'Could not save. Check your connection and try again.' })
    } finally {
      setSaving(false)
    }
  }

  const dirty = isDirty(rows, saved)
  const [ask, askDialog] = useAsk()
  useLeaveGuard(dirty, ask)

  if (loadError) {
    return (
      <div role="alert">
        <EmptyState
          tone="rose"
          icon={<AlertTriangle size={24} />}
          title={loadError}
          action={<Button type="button" variant="secondary" onClick={load}>Try again</Button>}
        />
      </div>
    )
  }
  if (!rows) return <Loading label="Loading your availability…" />

  const section = (kind) => rows.filter((r) => r.kind === kind)
  const list = (kind) => (
    <ul className="divide-y divide-un1t-border">
      {section(kind).map((r, i) => (
        <RuleRow key={r.key} row={r} name={`${kind === 'weekly' ? 'weekly time' : 'date'} ${i + 1}`} todayIso={todayIso} stored={stored} showProblem={showProblems} serverIssues={serverIssues[r.key]} onChange={(next) => update(r.key, next)} onRemove={() => remove(r.key)} />
      ))}
    </ul>
  )
  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader
        title="My availability"
        context={(
          <p className="max-w-prose">
            Tell your managers when you can&apos;t work. Every other time counts as available. There is nothing to approve:
            your managers at each of your studios get a notification when you save. Your managers can see your notes.
            A time window stays within one day: it can&apos;t run past midnight.
          </p>
        )}
      />

      {/* While a save is in flight nothing here takes input: a success
          replaces every row with the server's answer, so an edit typed now
          would silently vanish. A disabled fieldset disables every control
          inside it, the Add and Remove buttons included. min-w-0 undoes a
          fieldset's min-content width, which would push a phone sideways. */}
      <fieldset disabled={saving} className="min-w-0 m-0 p-0 border-0 space-y-6">
        <FormSection title="Every week" action={<Button type="button" variant="secondary" size="sm" icon={Plus} onClick={() => add('weekly')}>Add a weekly time</Button>}>
          {section('weekly').length === 0
            ? <p className="text-sm text-un1t-subtle">No weekly times. Add one for a day you can never work, or part of one.</p>
            : list('weekly')}
        </FormSection>

        <FormSection title="Dates" action={<Button type="button" variant="secondary" size="sm" icon={Plus} onClick={() => add('dated')}>Add a date</Button>}>
          {section('dated').length === 0
            ? <p className="text-sm text-un1t-subtle">No dates. Add one for a day or a run of days you can&apos;t work.</p>
            : list('dated')}
        </FormSection>
      </fieldset>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" onClick={save} loading={saving}>Save</Button>
        {dirty && !saving && <span className="text-sm text-tone-apricot-ink">Unsaved changes</span>}
        {message && (
          <p role="status" className={`text-sm ${message.tone === 'ok' ? 'text-tone-mint-ink' : 'text-un1t-danger'}`}>{message.text}</p>
        )}
      </div>
      {askDialog}
    </div>
  )
}
