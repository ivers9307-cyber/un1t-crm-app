'use client'
// INCPLAN.3 — the lock panel on /settings/incentive-plans (organisation admins only; the page sends
// anyone else away and the route answers them 404). Each month and quarter of the plan year that has
// ended (loadLockPanel), with its state in words and an icon: Locked, Ready to lock, Needs figures, or
// waiting for an earlier period. "Lock {period}" asks to confirm before it posts; "Reopen" asks why.
// The route is the judge: its refusals are shown in its own words, and a 422's missing list is drawn
// in plain words with a link to each figure's form on the plan page. Each period sits under the
// anchor "Needs you" links to (#lock-{period}).
import { useId, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Lock, LockOpen, CheckCircle2, AlertTriangle, Hourglass, HelpCircle } from 'lucide-react'
import { Button, Modal, Tag } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import { INPUT } from '@/components/field-classes'
import { kpiLabel, monthLabel, quarterLabel, quarterMonths, MEASURE_WORDS } from './format'
import { entryHref } from './NeedsYou'
import { FIELD_LABEL, PlanSection } from './parts'

const isQuarter = (period) => /^\d{4}-Q[1-4]$/.test(period)
const periodWords = (period) => (isQuarter(period) ? quarterLabel(period) : monthLabel(period))

// A month-end count a month_figure stands in for, in words: one wording, shared with Needs you.
export { MEASURE_WORDS }
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1)

/** One missing figure (the lock route's `missing`, or a "Needs you" item) in plain words; never a raw key. */
export function missingWords(m) {
  switch (m.kind) {
    case 'month_figure': return capital(MEASURE_WORDS[m.measure] || 'a member count')
    case 'tier': return 'The tier reached (a member count is not known)'
    case 'pay': return 'Pay for the month (a figure it needs is not known)'
    case 'total': return 'The quarter\'s total (a figure it needs is not known)'
    case 'profit_gate': return 'Profit check'
    case 'event_cost':
    case 'events': return 'Event costs'
    case 'cost_control': return 'Cost control'
    default: {
      const label = kpiLabel(m.kind)
      return label === m.kind ? 'A figure' : label
    }
  }
}

/** Where a missing figure is entered: its form on the plan page when it has one, else the plan page. */
export function missingHref(m, period) {
  const plan = `/dashboard/plan/${m.plan_id}`
  if (m.kind === 'month_figure') return entryHref({ ...m, period })
  const monthly = ['communication', 'cleanliness']
  const quarterly = ['coaching', 'cost_control', 'profit_gate']
  if (isQuarter(period)) {
    if (quarterly.includes(m.kind)) return `${plan}#enter-${m.kind}-${period}`
    return `${plan}#enter-${period}`
  }
  if (monthly.includes(m.kind)) return `${plan}#enter-${m.kind}-${period}`
  return plan
}

/** The "Needs you" items that hold a period's lock back: its own figures (and, for a quarter, its months' and events'). */
function itemsFor(needs, period) {
  if (!Array.isArray(needs)) return []
  const months = isQuarter(period) ? quarterMonths(period) : [period]
  const dayBefore = (day) => new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 7)
  return needs.filter((i) => {
    if (i.kind === 'lock_month' || i.kind === 'lock_quarter') return false
    if (i.period === period || months.includes(i.period)) return !(isQuarter(period) && i.kind === 'month_figure')
    return isQuarter(period) && i.kind === 'event_cost' && months.includes(dayBefore(i.due_since))
  })
}

function stateChip(p, { ready, needsFailed }) {
  if (p.state === 'locked') return <Tag icon={Lock} tone="mint">Locked</Tag>
  if (p.state === 'next') {
    if (needsFailed) return <Tag icon={HelpCircle} tone="neutral">Not checked</Tag>
    return ready
      ? <Tag icon={CheckCircle2} tone="plum">Ready to lock</Tag>
      : <Tag icon={AlertTriangle} tone="apricot">Needs figures</Tag>
  }
  const after = p.waits_for === 'months' ? 'its months' : p.waits_for ? periodWords(p.waits_for) : 'the period before'
  return <Tag icon={Hourglass} tone="neutral">Locks after {after}</Tag>
}

async function post(body) {
  let res
  try {
    res = await fetch('/api/incentive-plans/locks', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
  } catch {
    return { ok: false, error: 'Could not reach the server. Check your connection and try again.' }
  }
  let json = null
  try { json = await res.json() } catch { /* not JSON */ }
  if (res.ok && json?.success) return { ok: true, count: json.data?.count ?? null }
  return { ok: false, error: json?.error || 'Something went wrong. Try again.', missing: Array.isArray(json?.missing) ? json.missing : null }
}

function MissingList({ items, period, personOf, studioOf }) {
  return (
    <ul className="text-sm md:mt-1 md:space-y-1">
      {items.map((m, i) => {
        // A quarter's list holds its months' figures too: each says which month it is for.
        const month = /^\d{4}-\d{2}$/.test(m.period ?? '') && m.period !== period ? monthLabel(m.period) : null
        const where = [m.location_id ? studioOf(m.location_id) : null, month, personOf(m.plan_id)].filter(Boolean).join(', ')
        return (
          <li key={`${m.plan_id}|${m.kind}|${m.location_id ?? ''}|${m.measure ?? ''}|${m.period ?? ''}|${i}`}>
            <Link href={missingHref(m, month ? m.period : period)} className="inline-flex items-center underline underline-offset-2 max-md:min-h-[44px]">
              {missingWords(m)}{where ? `, ${where}` : ''}
            </Link>
          </li>
        )
      })}
    </ul>
  )
}

function PeriodRow({ p, organizationId, needs, needsFailed, personOf, studioOf, onAsk }) {
  const kind = isQuarter(p.period) ? 'quarter' : 'month'
  const words = periodWords(p.period)
  const ready = Array.isArray(needs) && needs.some((i) => i.kind === `lock_${kind}` && i.period === p.period && (!i.organization_id || i.organization_id === organizationId))
  const due = p.state === 'next' && !ready ? itemsFor(needs, p.period) : []
  return (
    <li id={`lock-${p.period}`} className="scroll-mt-24 rounded-lg py-3 target:ring-2 target:ring-un1t-accent target:ring-offset-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[15px] font-semibold text-un1t-text">{words}</span>
          {stateChip(p, { ready, needsFailed })}
        </div>
        <div className="flex gap-2">
          {p.state === 'next' && (
            <Button size="sm" className="max-md:min-h-[44px]" icon={Lock} onClick={() => onAsk({ action: 'lock', kind, period: p.period, needsFigures: !needsFailed && !ready })}>Lock {words}</Button>
          )}
          {p.reopenable && (
            <Button size="sm" className="max-md:min-h-[44px]" variant="secondary" icon={LockOpen} onClick={() => onAsk({ action: 'reopen', kind, period: p.period })}>Reopen {words}</Button>
          )}
        </div>
      </div>
      {due.length > 0 && !p.result?.missing?.length && (
        <div className="mt-2 text-un1t-text">
          <p className="text-sm text-un1t-subtle">Still to enter:</p>
          <MissingList items={due} period={p.period} personOf={personOf} studioOf={studioOf} />
        </div>
      )}
      {p.result && (
        p.result.ok
          ? <p role="status" className="mt-2 text-sm font-semibold text-tone-mint-ink">✓ {p.result.message}</p>
          : (
            <NoteStrip className="mt-2">
              <p>{p.result.error}</p>
              {p.result.missing?.length > 0 && <MissingList items={p.result.missing} period={p.period} personOf={personOf} studioOf={studioOf} />}
            </NoteStrip>
          )
      )}
    </li>
  )
}

/**
 * @param {object} props
 * @param {string} props.organizationId
 * @param {{ year: number|null, months: object[], quarters: object[] }|null} props.periods  loadLockPanel()'s answer
 * @param {boolean} [props.error]  the locks could not be read
 * @param {object[]|null} [props.needs]  "Needs you" items (null: could not be checked)
 * @param {Array<{ id: string, person_name: string|null }>} [props.plans]  for whose plan a figure is
 * @param {Array<{ id: string, name: string }>} [props.studios]
 */
export default function LockPanel({ organizationId, periods, error = false, needs = [], plans = [], studios = [] }) {
  const router = useRouter()
  const uid = useId()
  const reasonId = `${uid}-reason`
  const reasonErrorId = `${uid}-reason-error`
  const formId = `${uid}-reopen`
  const reasonRef = useRef(null)
  const cancelRef = useRef(null)
  const [asking, setAsking] = useState(null)
  const [busy, setBusy] = useState(false)
  const [reasonError, setReasonError] = useState(null)
  const [results, setResults] = useState({})

  const personOf = (planId) => {
    const name = plans.find((p) => p.id === planId)?.person_name
    return name ? `${name}’s plan` : null
  }
  const studioOf = (id) => studios.find((s) => s.id === id)?.name || 'a studio'
  const close = () => { if (!busy) { setAsking(null); setReasonError(null) } }

  async function go(reason) {
    const { action, kind, period } = asking
    setBusy(true)
    const res = await post({ organization_id: organizationId, kind, period, action, ...(action === 'reopen' ? { reason } : {}) })
    setBusy(false)
    setAsking(null)
    setReasonError(null)
    const words = periodWords(period)
    const forPlans = typeof res.count === 'number' ? ` for ${res.count === 1 ? '1 plan' : `${res.count} plans`}` : ''
    setResults((r) => ({
      ...r,
      [period]: res.ok
        ? { ok: true, message: `${words} is ${action === 'lock' ? 'locked' : 'reopened'}${forPlans}.` }
        : res,
    }))
    if (res.ok) router.refresh()
  }

  function onReopen(e) {
    e.preventDefault()
    const reason = String(new FormData(e.currentTarget).get('reason') ?? '').trim()
    if (!reason) {
      setReasonError('Say why it is reopened.')
      reasonRef.current?.focus()
      return
    }
    go(reason)
  }

  const section = { as: 'h2', id: 'lock-panel-heading', title: 'Lock months and quarters' }
  if (error || !periods) {
    return (
      <PlanSection {...section}>
        <NoteStrip>We could not read which months are locked just now. Reload to try again.</NoteStrip>
      </PlanSection>
    )
  }

  const rows = [...periods.months, ...periods.quarters]
  const words = asking ? periodWords(asking.period) : ''
  return (
    <PlanSection {...section}>
      <p className="-mt-2 text-sm text-un1t-subtle">
        Locking a month fixes its figures and pay for every plan of the organisation. Months lock in order, and a quarter locks after its three months.
      </p>
      {rows.length === 0 ? (
        <p className="mt-2 text-sm text-un1t-subtle">No month of {periods.year ?? 'this year'} has ended yet.</p>
      ) : (
        <ul className="mt-3 divide-y divide-un1t-border border-y border-un1t-border">
          {rows.map((p) => (
            <PeriodRow
              key={p.period}
              p={{ ...p, result: results[p.period] ?? null }}
              organizationId={organizationId}
              needs={needs}
              needsFailed={needs === null}
              personOf={personOf}
              studioOf={studioOf}
              onAsk={(a) => { setAsking(a); setReasonError(null) }}
            />
          ))}
        </ul>
      )}

      <Modal
        open={!!asking && asking.action === 'lock'}
        onClose={close}
        title={`Lock ${words}?`}
        size="sm"
        showClose={false}
        className="green:max-w-[420px]"
        initialFocusRef={cancelRef}
        footer={(
          <>
            <Button ref={cancelRef} variant="secondary" onClick={close} disabled={busy}>Cancel</Button>
            <Button icon={Lock} loading={busy} onClick={() => go()}>Lock {words}</Button>
          </>
        )}
      >
        <p className="text-sm text-un1t-text">
          {asking?.kind === 'quarter'
            ? `This fixes ${words}’s KPI scores for every plan of the organisation that covers it.`
            : `This fixes ${words}’s figures and pay for every plan of the organisation that covers it.`}
        </p>
        <p className="mt-2 text-sm text-un1t-subtle">After this, a change needs it reopened, with a reason.</p>
        {asking?.needsFigures && (
          <NoteStrip tone="apricot" className="mt-3">Figures are still missing; the lock will list them.</NoteStrip>
        )}
      </Modal>

      <Modal
        open={!!asking && asking.action === 'reopen'}
        onClose={close}
        title={`Reopen ${words}?`}
        size="sm"
        showClose={false}
        className="green:max-w-[420px]"
        dismissOnBackdrop={false}
        footer={(
          <>
            <Button variant="secondary" onClick={close} disabled={busy}>Cancel</Button>
            <Button type="submit" form={formId} variant="danger" icon={LockOpen} loading={busy}>Reopen {words}</Button>
          </>
        )}
      >
        <form id={formId} noValidate onSubmit={onReopen} className="space-y-2">
          <p className="text-sm text-un1t-text">Its figures can then be changed. Lock it again once they are right.</p>
          <label htmlFor={reasonId} className={FIELD_LABEL}>
            Why is it reopened? <span className="font-normal text-un1t-subtle">(required)</span>
          </label>
          <textarea
            ref={reasonRef}
            id={reasonId}
            name="reason"
            required
            maxLength={500}
            rows={3}
            aria-invalid={reasonError ? true : undefined}
            aria-describedby={reasonError ? reasonErrorId : undefined}
            className={`${INPUT} w-full`}
          />
          {reasonError && (
            <div id={reasonErrorId}><NoteStrip>{reasonError}</NoteStrip></div>
          )}
        </form>
      </Modal>
    </PlanSection>
  )
}
