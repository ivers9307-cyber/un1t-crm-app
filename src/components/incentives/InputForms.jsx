'use client'
// INCPLAN.2 — one small form per kind of figure typed in for a plan. Each posts one figure to
// POST /api/incentive-plans/[id]/inputs; the route's rules are the judge and its refusals are shown
// as given. A figure already entered asks for a reason before it is sent (the route would refuse it
// without one); a figure another plan already holds is asked for a reason by the route itself (422,
// REASON_NEEDED), and the form then asks for one and lets the person send again: not a failure.
//
// Forms validate in script (noValidate) so the message is ours and in words: the first field in
// error gets focus and aria-invalid, the message is an alert, and a save is announced in a status.
import { useEffect, useId, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Lock } from 'lucide-react'
import { Button } from '@/components/ui'
import { REASON_NEEDED, SHARED_KINDS, MONTH_FIGURE_REASON_NEEDED, WITHDRAW_REASON_NEEDED, isWithdrawn } from '@/lib/incentive-input-keys'
import { euro, dayLabel, NOT_TRACKED } from './format'

export { REASON_NEEDED }

const control = 'w-full max-w-xs rounded-lg border border-un1t-subtle bg-white px-3 py-2 text-base text-un1t-text sm:text-sm'
const fieldLabel = 'mb-1 block text-sm font-medium text-un1t-text'

async function send(planId, body) {
  let res
  try {
    res = await fetch(`/api/incentive-plans/${planId}/inputs`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
  } catch {
    return { ok: false, status: 0, error: 'Could not reach the server. Check your connection and try again.' }
  }
  let json = null
  try { json = await res.json() } catch { /* not JSON */ }
  if (res.ok && json?.success) return { ok: true, status: res.status }
  const issues = Array.isArray(json?.issues) ? json.issues.map((i) => i.message).filter(Boolean) : []
  return { ok: false, status: res.status, error: [json?.error || 'Something went wrong. Try again.', ...issues].join(' ') }
}

const yesNo = (b) => (b ? 'yes' : 'no')

/** The largest profit figure either way (incentiveInputSchema's profit_gate result). */
const PROFIT_LIMIT = 1000000000

/** The words when the route asks for a reason (REASON_NEEDED), by whether the figure is shared. */
export function reasonWords(kind) {
  return SHARED_KINDS.includes(kind)
    ? 'Another plan already holds this figure. Say why it changed, then save again.'
    : 'This figure is already entered. Say why it changed, then save again.'
}

/** A stored figure in words, for the "now" line. */
export function describeValue(kind, value) {
  const v = value || {}
  switch (kind) {
    case 'coaching':
    case 'communication':
      return typeof v.passed === 'boolean' ? (v.passed ? 'Met' : 'Not met') : null
    case 'cleanliness':
      return typeof v.score === 'number' ? `${v.score}%` : null
    case 'cost_control':
      return typeof v.on_time_pct === 'number'
        ? `${v.on_time_pct}% of bills settled on time; late bills flagged: ${yesNo(v.late_flagged)}; staff costs within plan: ${yesNo(v.staff_costs_within_plan)}`
        : null
    case 'event_cost':
      return euro(v.cost)
    case 'profit_gate':
      if (typeof v.minimum === 'number' && typeof v.result === 'number') return `Minimum ${euro(v.minimum)}, result ${euro(v.result)}`
      return typeof v.passed === 'boolean' ? (v.passed ? 'Passed' : 'Missed') : null
    case 'debt_opening':
    case 'debt_balance':
      return euro(v.amount)
    case 'month_figure':
      return typeof v.value === 'number' ? String(v.value) : null
    case 'debt_milestone':
      return v.withdrawn === true ? 'Withdrawn' : 'Confirmed'
    case 'base_rise':
      if (v.withdrawn === true) return 'Withdrawn'
      return typeof v.delivered_on === 'string' ? `Delivered ${dayLabel(v.delivered_on)}` : null
    default:
      return null
  }
}

function enteredOn(iso, zone) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return new Intl.DateTimeFormat('en-IE', { day: 'numeric', month: 'short', year: 'numeric', ...(zone ? { timeZone: zone } : {}) }).format(d)
}

/** A number typed in, or an error naming the field. Empty is an error, never 0. */
function readNumber(fd, name, words, { min = 0, max = Infinity } = {}) {
  const raw = String(fd.get(name) ?? '').trim().replace(/[€,\s]/g, '')
  const n = raw === '' ? NaN : Number(raw)
  if (!Number.isFinite(n)) return { error: `Enter ${words}.`, field: name }
  if (n < min || n > max) return { error: `${words[0].toUpperCase()}${words.slice(1)} must be between ${min} and ${max}.`, field: name }
  return { n }
}

/** The figure held now: what it is, who entered it, when, and why. */
function HeldLine({ kind, current, names, zone }) {
  if (!current) return null
  const held = describeValue(kind, current.value)
  const by = names[current.entered_by] || (current.entered_by ? 'an admin' : null)
  const when = current.entered_at ? enteredOn(current.entered_at, zone) : null
  return (
    <p className="text-xs text-un1t-subtle">
      Now: <span className="font-medium text-un1t-text">{held ?? 'entered'}</span>
      {by && ` · entered by ${by}`}{when && ` on ${when}`}
      {current.reason && <> · reason: {current.reason}</>}
    </p>
  )
}

/**
 * A figure of a locked month or quarter, read-only: what is held, "Locked", and the way to the lock
 * panel, where the period is reopened (with a reason) before anything in it changes.
 * @param {{ lockedHref: string }} props  the lock panel's anchor for the period
 */
function LockedEntry({ kind, current, names, zone, title, lockedHref }) {
  return (
    <div className="space-y-2 rounded-lg border border-un1t-border bg-un1t-surface p-3">
      <h5 className="text-sm font-semibold text-un1t-text">{title}</h5>
      {current ? <HeldLine kind={kind} current={current} names={names} zone={zone} /> : <p className="text-xs text-un1t-subtle">Nothing entered.</p>}
      <p className="flex flex-wrap items-center gap-2 text-sm">
        <span className="inline-flex items-center gap-1 rounded-full bg-green-500/10 px-2 py-0.5 text-xs font-medium text-green-700">
          <Lock className="h-3.5 w-3.5" aria-hidden="true" />
          Locked
        </span>
        <Link href={lockedHref} className="text-un1t-text underline underline-offset-2">Reopen it on the lock panel to change it</Link>
      </p>
    </div>
  )
}

/**
 * The shell every figure's form shares: its heading, the figure held now (who entered it, when, and
 * why), the reason field when one is needed, the save button and the messages.
 * `build(formData)` returns { value, period? } or { error, field }.
 * `lockedHref`: the period is locked, so the figure is shown read-only with a link to the lock panel.
 * `alwaysReason`: a reason is asked for every entry (a month-end count entered by hand), with `reasonLabel`.
 */
export function EntryForm({
  planId, kind, period, locationId = null, current = null, names = {}, zone, title, note, build, children,
  lockedHref = null, alwaysReason = false, reasonLabel = 'Why did it change?', after = null,
}) {
  if (lockedHref) return <LockedEntry kind={kind} current={current} names={names} zone={zone} title={title} lockedHref={lockedHref} />
  return (
    <OpenEntryForm
      {...{ planId, kind, period, locationId, current, names, zone, title, note, build, alwaysReason, reasonLabel, after }}
    >
      {children}
    </OpenEntryForm>
  )
}

function OpenEntryForm({ planId, kind, period, locationId, current, names, zone, title, note, build, children, alwaysReason, reasonLabel, after }) {
  const router = useRouter()
  const uid = useId()
  const headingId = `${uid}-heading`
  const errorId = `${uid}-error`
  const reasonId = `${uid}-reason`
  const formRef = useRef(null)
  const headingRef = useRef(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [invalid, setInvalid] = useState(null)
  const [askedForReason, setAskedForReason] = useState(false)
  const [saved, setSaved] = useState(false)
  const [focusTick, setFocusTick] = useState(0)
  const needsReason = !!current || askedForReason || alwaysReason

  useEffect(() => {
    if (!focusTick || !invalid) return
    const el = formRef.current?.elements?.namedItem(invalid)
    const target = el && typeof el.focus !== 'function' && el.length ? el[0] : el
    target?.focus?.()
  }, [focusTick, invalid])

  const fail = (message, field = null) => {
    setError(message)
    setInvalid(field)
    setFocusTick((n) => n + 1)
  }

  async function onSubmit(e) {
    e.preventDefault()
    if (saving) return
    setSaved(false)
    const fd = new FormData(e.currentTarget)
    const built = build(fd)
    if (built.error) return fail(built.error, built.field)
    const reason = String(fd.get('reason') ?? '').trim()
    if (needsReason && !reason) {
      return fail(alwaysReason && !current
        ? `${MONTH_FIGURE_REASON_NEEDED}.`
        : current
          ? 'This figure is already entered. Say why it changed, then save again.'
          : reasonWords(kind), 'reason')
    }
    setError(null)
    setInvalid(null)
    setSaving(true)
    const res = await send(planId, {
      kind, period: built.period ?? period, location_id: locationId, value: built.value, ...(reason ? { reason } : {}),
    })
    setSaving(false)
    if (res.ok) {
      setSaved(true)
      setAskedForReason(false)
      // The refresh brings the new row and remounts the form (fresh defaults), taking the Save button
      // with it: keep focus on the heading, which (like the status) lives outside the form.
      headingRef.current?.focus()
      router.refresh()
      return
    }
    if (res.status === 422 && res.error === REASON_NEEDED) {
      // A shared figure (cleanliness, an event cost, the profit check) another plan may already hold;
      // any other figure only this plan holds, entered since the page was drawn.
      setAskedForReason(true)
      return fail(reasonWords(kind), 'reason')
    }
    fail(res.error)
  }

  const fieldProps = (name) => ({
    'aria-invalid': invalid === name || undefined,
    'aria-describedby': invalid === name ? errorId : undefined,
  })

  return (
    <div className="space-y-3 rounded-lg border border-un1t-border bg-un1t-surface p-3">
      <h5 id={headingId} ref={headingRef} tabIndex={-1} className="text-sm font-semibold text-un1t-text focus:outline-none focus-visible:ring-2 focus-visible:ring-un1t-accent">{title}</h5>
      <form
        ref={formRef}
        // A new row (after the refresh) gives fresh defaults. The heading and the status stay outside
        // the keyed form, so focus and the "Saved" announcement survive the remount.
        key={current?.entered_at ?? 'new'}
        aria-labelledby={headingId}
        method="post"
        noValidate
        onSubmit={onSubmit}
        className="space-y-3"
      >
        <HeldLine kind={kind} current={current} names={names} zone={zone} />
        {note && <p className="text-xs text-un1t-subtle">{note}</p>}
        {children(fieldProps)}
        {needsReason && (
          <div>
            <label htmlFor={reasonId} className={fieldLabel}>{current ? 'Why did it change?' : reasonLabel} <span className="font-normal text-un1t-subtle">(required)</span></label>
            <textarea
              id={reasonId}
              name="reason"
              required
              maxLength={500}
              rows={2}
              className={`${control} max-w-md`}
              {...fieldProps('reason')}
            />
          </div>
        )}
        {error && (
          <p id={errorId} role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-700">
            <span aria-hidden="true">⚠ </span>{error}
          </p>
        )}
        <Button type="submit" size="sm" loading={saving}>{current ? 'Save correction' : 'Save'}</Button>
      </form>
      <p role="status" className="text-sm text-green-700">{saved ? '✓ Saved' : ''}</p>
      {after}
    </div>
  )
}

/**
 * INCPLAN.3 — withdraw a base rise or a confirmed debt milestone entered by mistake: a new entry
 * `{ withdrawn: true }` with a reason (the route refuses one without). Closed, it is one button; open,
 * a reason and the Withdraw button. The route's refusals (a locked month to reopen first, nothing to
 * withdraw) are shown as given.
 */
export function WithdrawForm({ planId, kind, period, what }) {
  const router = useRouter()
  const uid = useId()
  const reasonId = `${uid}-reason`
  const errorId = `${uid}-error`
  const reasonRef = useRef(null)
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [invalid, setInvalid] = useState(false)
  const [done, setDone] = useState(false)

  // Opening it moves focus to the reason, the one thing it asks for.
  useEffect(() => {
    if (open) reasonRef.current?.focus()
  }, [open])

  async function onSubmit(e) {
    e.preventDefault()
    if (saving) return
    const reason = String(new FormData(e.currentTarget).get('reason') ?? '').trim()
    if (!reason) {
      setError(`${WITHDRAW_REASON_NEEDED}.`)
      setInvalid(true)
      reasonRef.current?.focus()
      return
    }
    setError(null)
    setInvalid(false)
    setSaving(true)
    const res = await send(planId, { kind, period, location_id: null, value: { withdrawn: true }, reason })
    setSaving(false)
    if (res.ok) {
      setDone(true)
      setOpen(false)
      router.refresh()
      return
    }
    setError(res.error)
  }

  return (
    <div className="border-t border-un1t-border pt-3">
      <p role="status" className="text-sm text-green-700">{done ? `✓ ${what} withdrawn` : ''}</p>
      {!open ? (
        <Button variant="secondary" size="sm" onClick={() => { setOpen(true); setDone(false) }}>Withdraw {what.toLowerCase()}</Button>
      ) : (
        <form noValidate onSubmit={onSubmit} aria-label={`Withdraw ${what.toLowerCase()}`} className="space-y-2">
          <p className="text-xs text-un1t-subtle">Withdraw it only if it was entered by mistake. It then no longer counts towards pay.</p>
          <div>
            <label htmlFor={reasonId} className={fieldLabel}>Why is it withdrawn? <span className="font-normal text-un1t-subtle">(required)</span></label>
            <textarea
              ref={reasonRef}
              id={reasonId}
              name="reason"
              required
              maxLength={500}
              rows={2}
              className={`${control} max-w-md`}
              aria-invalid={invalid || undefined}
              aria-describedby={error ? errorId : undefined}
            />
          </div>
          {error && (
            <p id={errorId} role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-700">
              <span aria-hidden="true">⚠ </span>{error}
            </p>
          )}
          <div className="flex gap-2">
            <Button type="submit" variant="danger" size="sm" loading={saving}>Withdraw</Button>
            <Button type="button" variant="secondary" size="sm" onClick={() => { setOpen(false); setError(null); setInvalid(false) }}>Cancel</Button>
          </div>
        </form>
      )}
    </div>
  )
}

function NumberField({ name, label, hint, defaultValue, fieldProps, min = 0, max, step = 'any' }) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className={fieldLabel}>{label}</label>
      <input
        id={id}
        name={name}
        type="number"
        // iOS's decimal keypad has no minus key: a field that takes a negative figure gets the full keyboard.
        inputMode={min < 0 ? 'text' : step === '1' ? 'numeric' : 'decimal'}
        min={min}
        max={max}
        step={step}
        required
        defaultValue={defaultValue ?? ''}
        className={control}
        {...fieldProps(name)}
      />
      {hint && <p className="mt-1 text-xs text-un1t-subtle">{hint}</p>}
    </div>
  )
}

function DateField({ name, label, defaultValue, fieldProps }) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className={fieldLabel}>{label}</label>
      <input id={id} name={name} type="date" required defaultValue={defaultValue ?? ''} className={control} {...fieldProps(name)} />
    </div>
  )
}

function Check({ name, label, defaultChecked, required = false }) {
  const id = useId()
  return (
    <div className="flex items-center gap-2">
      <input id={id} name={name} type="checkbox" value="true" required={required} defaultChecked={defaultChecked} className="h-4 w-4 accent-un1t-accent" />
      <label htmlFor={id} className="text-sm text-un1t-text">{label}</label>
    </div>
  )
}

const DAY = /^\d{4}-\d{2}-\d{2}$/

/**
 * Coaching (a quarter) or communication (a month): met or not met. Communication shows each
 * studio's churn for that month beside the choice (`churn`: [{ studio, pct }]).
 */
export function PassFailForm({ kind, churn, current, ...rest }) {
  const passed = current?.value?.passed
  return (
    <EntryForm
      {...rest}
      kind={kind}
      current={current}
      build={(fd) => {
        const v = fd.get('passed')
        if (v !== 'true' && v !== 'false') return { error: 'Choose met or not met.', field: 'passed' }
        return { value: { passed: v === 'true' } }
      }}
    >
      {(fieldProps) => (
        <>
          {churn && churn.length > 0 && (
            <div className="text-xs text-un1t-subtle">
              <p>Churn that month:</p>
              <ul className="mt-0.5 flex flex-wrap gap-x-4">
                {churn.map((c) => (
                  <li key={c.studio}>{c.studio}: <span className="font-medium text-un1t-text">{typeof c.pct === 'number' ? `${c.pct}%` : NOT_TRACKED}</span></li>
                ))}
              </ul>
            </div>
          )}
          <fieldset {...fieldProps('passed')}>
            <legend className={fieldLabel}>{kind === 'coaching' ? 'Coaching standards' : 'Communication standard'}</legend>
            <div className="flex gap-4">
              {[['true', 'Met'], ['false', 'Not met']].map(([v, words]) => (
                <label key={v} className="flex items-center gap-2 text-sm text-un1t-text">
                  <input type="radio" name="passed" value={v} required defaultChecked={typeof passed === 'boolean' && String(passed) === v} className="h-4 w-4 accent-un1t-accent" />
                  {words}
                </label>
              ))}
            </div>
          </fieldset>
        </>
      )}
    </EntryForm>
  )
}

/** A month's cleanliness score, 0 to 100. Saved to every plan that scores it for the same studios. */
export function CleanlinessForm({ current, ...rest }) {
  return (
    <EntryForm
      {...rest}
      kind="cleanliness"
      current={current}
      note={rest.note ?? (rest.locationId
        ? 'Saved to every plan that scores cleanliness at this studio.'
        : 'Saved to every plan that scores cleanliness for the same studios.')}
      build={(fd) => {
        const r = readNumber(fd, 'score', 'a score from 0 to 100', { max: 100 })
        return r.error ? r : { value: { score: r.n } }
      }}
    >
      {(fieldProps) => (
        <NumberField name="score" label="Score (%)" max={100} defaultValue={current?.value?.score} fieldProps={fieldProps} />
      )}
    </EntryForm>
  )
}

/** A quarter's cost control: bills settled on time, and the two ticks. */
export function CostControlForm({ current, ...rest }) {
  const v = current?.value || {}
  return (
    <EntryForm
      {...rest}
      kind="cost_control"
      current={current}
      build={(fd) => {
        const r = readNumber(fd, 'on_time_pct', 'the share of bills settled on time', { max: 100 })
        if (r.error) return r
        return { value: { on_time_pct: r.n, late_flagged: fd.get('late_flagged') === 'true', staff_costs_within_plan: fd.get('staff_costs_within_plan') === 'true' } }
      }}
    >
      {(fieldProps) => (
        <>
          <NumberField name="on_time_pct" label="Bills settled on time (%)" max={100} defaultValue={v.on_time_pct} fieldProps={fieldProps} />
          <Check name="late_flagged" label="Late bills were flagged" defaultChecked={v.late_flagged === true} />
          <Check name="staff_costs_within_plan" label="Staff costs within plan" defaultChecked={v.staff_costs_within_plan === true} />
        </>
      )}
    </EntryForm>
  )
}

/** One counted event's cost, beside its sales. */
export function EventCostForm({ event, current, ...rest }) {
  return (
    <EntryForm
      {...rest}
      kind="event_cost"
      period={`event:${event.id}`}
      locationId={event.location_id}
      current={current}
      title={rest.title ?? event.name}
      note={rest.note ?? 'Saved to every plan that scores events at this studio.'}
      build={(fd) => {
        const r = readNumber(fd, 'cost', 'the event\'s cost in euro')
        return r.error ? r : { value: { cost: r.n } }
      }}
    >
      {(fieldProps) => (
        <>
          {('sales' in event || event.race_date) && (
            <p className="text-sm text-un1t-text">
              {event.race_date ? dayLabel(event.race_date) : ''}
              {event.race_date && 'sales' in event ? ' · ' : ''}
              {'sales' in event ? `Sales ${euro(event.sales) ?? NOT_TRACKED}` : ''}
            </p>
          )}
          <NumberField name="cost" label="Cost (€)" step="0.01" defaultValue={current?.value?.cost} fieldProps={fieldProps} />
        </>
      )}
    </EntryForm>
  )
}

/** A quarter's profit check: the minimum and the combined result. Saved to every plan. */
export function ProfitGateForm({ current, ...rest }) {
  const v = current?.value || {}
  return (
    <EntryForm
      {...rest}
      kind="profit_gate"
      locationId={null}
      current={current}
      title={rest.title ?? 'Profit check'}
      note="Saved to every plan of the organisation for this quarter. A quarter that misses it scores nothing."
      build={(fd) => {
        const min = readNumber(fd, 'minimum', 'the minimum in euro')
        if (min.error) return min
        // A loss is a negative result (the minimum is never below 0).
        const res = readNumber(fd, 'result', 'the combined result in euro', { min: -PROFIT_LIMIT, max: PROFIT_LIMIT })
        return res.error ? res : { value: { minimum: min.n, result: res.n } }
      }}
    >
      {(fieldProps) => (
        <>
          <NumberField name="minimum" label="Minimum (€)" step="0.01" defaultValue={v.minimum} fieldProps={fieldProps} />
          <NumberField name="result" label="Combined result (€)" hint="Enter a loss as a negative figure, for example -1000." min={-PROFIT_LIMIT} max={PROFIT_LIMIT} step="0.01" defaultValue={v.result} fieldProps={fieldProps} />
        </>
      )}
    </EntryForm>
  )
}

/** The opening debt balance, once per plan. */
export function DebtOpeningForm({ current, ...rest }) {
  return (
    <EntryForm
      {...rest}
      kind="debt_opening"
      period="plan"
      locationId={null}
      current={current}
      title={rest.title ?? 'Opening debt balance'}
      build={(fd) => {
        const r = readNumber(fd, 'amount', 'the opening balance in euro')
        return r.error ? r : { value: { amount: r.n } }
      }}
    >
      {(fieldProps) => <NumberField name="amount" label="Opening balance (€)" step="0.01" defaultValue={current?.value?.amount} fieldProps={fieldProps} />}
    </EntryForm>
  )
}

/** A debt balance on a day: the day is the figure's period. */
export function DebtBalanceForm(props) {
  return (
    <EntryForm
      {...props}
      kind="debt_balance"
      period={null}
      locationId={null}
      current={null}
      title={props.title ?? 'A new debt balance'}
      note="A balance for a day already entered replaces it, with a reason."
      build={(fd) => {
        const day = String(fd.get('day') ?? '')
        if (!DAY.test(day)) return { error: 'Enter the day of the balance.', field: 'day' }
        const r = readNumber(fd, 'amount', 'the balance in euro')
        return r.error ? r : { value: { amount: r.n }, period: day }
      }}
    >
      {(fieldProps) => (
        <>
          <DateField name="day" label="Balance on" fieldProps={fieldProps} />
          <NumberField name="amount" label="Balance (€)" step="0.01" fieldProps={fieldProps} />
        </>
      )}
    </EntryForm>
  )
}

/** Confirm a reached milestone: all three conditions must hold. */
export function DebtMilestoneForm({ n, current, ...rest }) {
  return (
    <EntryForm
      {...rest}
      kind="debt_milestone"
      period={`m${n}`}
      locationId={null}
      current={current}
      title={rest.title ?? `Confirm milestone ${n}`}
      build={(fd) => {
        const all = ['accountant_confirmed', 'no_new_borrowing', 'cash_reserve_kept'].every((k) => fd.get(k) === 'true')
        if (!all) return { error: 'A milestone is confirmed only when all three hold. Tick each one.', field: 'accountant_confirmed' }
        return { value: { accountant_confirmed: true, no_new_borrowing: true, cash_reserve_kept: true } }
      }}
    >
      {() => (
        <fieldset>
          <legend className={fieldLabel}>All three must hold</legend>
          <Check name="accountant_confirmed" label="The accountant confirms the balance" required />
          <Check name="no_new_borrowing" label="No new borrowing" required />
          <Check name="cash_reserve_kept" label="The cash reserve is kept" required />
        </fieldset>
      )}
    </EntryForm>
  )
}

/**
 * INCPLAN.3 — one month-end count the member record could not give (Needs you's month_figure), for a
 * studio and a month: a whole number, always with a reason (the route refuses one without).
 */
export function MonthFigureForm({ measure, measureWords, current, ...rest }) {
  return (
    <EntryForm
      {...rest}
      kind="month_figure"
      current={current}
      alwaysReason
      reasonLabel="Why is it entered by hand?"
      build={(fd) => {
        const r = readNumber(fd, 'count', 'a whole number of 0 or more')
        if (r.error) return r
        if (!Number.isInteger(r.n)) return { error: 'Enter a whole number of 0 or more.', field: 'count' }
        return { value: { measure, value: r.n } }
      }}
    >
      {(fieldProps) => (
        <NumberField name="count" label={`Number of ${measureWords}`} step="1" defaultValue={current?.value?.value} fieldProps={fieldProps} />
      )}
    </EntryForm>
  )
}

/** The day the base rise's condition was delivered. The raise starts the month after. A delivered rise can be withdrawn. */
export function BaseRiseForm({ current, ...rest }) {
  const live = current && !isWithdrawn(current)
  return (
    <EntryForm
      {...rest}
      kind="base_rise"
      period="plan"
      locationId={null}
      current={current}
      title={rest.title ?? 'Base rise delivered'}
      after={live ? <WithdrawForm planId={rest.planId} kind="base_rise" period="plan" what="Base rise" /> : null}
      build={(fd) => {
        const day = String(fd.get('delivered_on') ?? '')
        if (!DAY.test(day)) return { error: 'Enter the day it was delivered.', field: 'delivered_on' }
        return { value: { delivered_on: day } }
      }}
    >
      {(fieldProps) => <DateField name="delivered_on" label="Delivered on" defaultValue={current?.value?.delivered_on} fieldProps={fieldProps} />}
    </EntryForm>
  )
}
