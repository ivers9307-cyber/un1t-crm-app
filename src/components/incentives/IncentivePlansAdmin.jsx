'use client'
// INCPLAN.1 — the organisation admin's screen: create a plan, give it new terms from a date, end it.
// It posts to the plan routes and shows their 422 / 409 messages as given (the route's rules are the
// judge; nothing here repeats them).
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button, Modal, Field, EmptyState } from '@/components/ui'
import TermsEditor from './TermsEditor'
import { termsToDraft, draftToTerms } from './terms-draft'
import { euro } from './format'
import { planStateLabel } from './PlanList'

const input = 'w-full rounded-lg border border-un1t-border bg-white px-3 py-2 text-sm text-un1t-text'

async function send(url, method, body) {
  let res
  try {
    res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  } catch {
    return { ok: false, error: 'Could not reach the server. Check your connection and try again.' }
  }
  let json = null
  try { json = await res.json() } catch { /* not JSON */ }
  if (res.ok && json?.success) return { ok: true, data: json.data }
  const issues = Array.isArray(json?.issues) ? json.issues.map((i) => (i.path ? `${i.path}: ${i.message}` : i.message)) : []
  return { ok: false, error: json?.error || 'Something went wrong. Try again.', issues }
}

function ErrorBox({ error }) {
  if (!error) return null
  return (
    <div role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-700">
      <p>{error.error}</p>
      {error.issues?.length > 0 && <ul className="mt-1 list-disc pl-5">{error.issues.map((m, i) => <li key={i}>{m}</li>)}</ul>}
    </div>
  )
}

function NewPlanDialog({ open, onClose, studios, people, onDone }) {
  const [personId, setPersonId] = useState('')
  const [role, setRole] = useState('')
  const [startsOn, setStartsOn] = useState('')
  const [locIds, setLocIds] = useState([])
  const [draft, setDraft] = useState(() => termsToDraft(null, []))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const chosen = studios.filter((s) => locIds.includes(s.id))

  const toggle = (id) => {
    const next = locIds.includes(id) ? locIds.filter((x) => x !== id) : [...locIds, id]
    setLocIds(next)
    setDraft((d) => ({ ...d, tiers: d.tiers.map((t) => ({ ...t, thresholds: Object.fromEntries(next.map((x) => [x, t.thresholds[x] ?? ''])) })) }))
  }

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const result = await send('/api/incentive-plans', 'POST', {
      profile_id: personId, location_ids: locIds, role_label: role, starts_on: startsOn, terms: draftToTerms(draft, locIds),
    })
    setBusy(false)
    if (!result.ok) { setError(result); return }
    onDone()
  }

  return (
    <Modal open={open} onClose={onClose} title="New incentive plan" size="lg"
      footer={(
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="new-plan-form" loading={busy}>Create plan</Button>
        </>
      )}>
      <form id="new-plan-form" onSubmit={submit} className="space-y-4">
        <ErrorBox error={error} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="np-person" label="Person" required>
            {(p) => (
              <select {...p} className={input} value={personId} onChange={(e) => setPersonId(e.target.value)} required>
                <option value="">Choose a person</option>
                {people.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            )}
          </Field>
          <Field id="np-role" label="Role" required>
            {(p) => <input {...p} className={input} value={role} onChange={(e) => setRole(e.target.value)} required maxLength={100} />}
          </Field>
          <Field id="np-start" label="Starts on" required>
            {(p) => <input {...p} type="date" className={input} value={startsOn} onChange={(e) => setStartsOn(e.target.value)} required />}
          </Field>
        </div>
        <fieldset>
          <legend className="mb-1 text-sm font-medium text-un1t-text">Studios the plan covers</legend>
          <div className="flex flex-wrap gap-4">
            {studios.map((s) => (
              <label key={s.id} className="flex items-center gap-2 text-sm text-un1t-text">
                <input type="checkbox" checked={locIds.includes(s.id)} onChange={() => toggle(s.id)} />
                {s.name}
              </label>
            ))}
          </div>
        </fieldset>
        {chosen.length > 0 && <TermsEditor draft={draft} onChange={setDraft} studios={chosen} idPrefix="np" />}
      </form>
    </Modal>
  )
}

function NewTermsDialog({ plan, studios, onClose, onDone }) {
  const [state, setState] = useState({ loading: true, draft: null, error: null })
  const [from, setFrom] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const covered = studios.filter((s) => plan.location_ids.includes(s.id))

  useEffect(() => {
    const ctl = new AbortController()
    fetch(`/api/incentive-plans/${plan.id}/terms`, { signal: ctl.signal })
      .then((r) => r.json())
      .then((json) => {
        if (!json?.success) { setState({ loading: false, draft: null, error: { error: json?.error || 'Could not load the current terms.' } }); return }
        setState({ loading: false, draft: termsToDraft(json.data.version.terms, plan.location_ids), error: null })
      })
      .catch((err) => {
        if (err?.name === 'AbortError') return
        setState({ loading: false, draft: null, error: { error: 'Could not load the current terms.' } })
      })
    return () => ctl.abort()
  }, [plan.id, plan.location_ids])

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const result = await send(`/api/incentive-plans/${plan.id}/versions`, 'POST', { effective_from: from, terms: draftToTerms(state.draft, plan.location_ids) })
    setBusy(false)
    if (!result.ok) { setError(result); return }
    onDone()
  }

  return (
    <Modal open onClose={onClose} title={`New terms for ${plan.person_name || 'this plan'}`} size="lg"
      footer={(
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="new-terms-form" loading={busy} disabled={!state.draft}>Save new terms</Button>
        </>
      )}>
      {state.loading && <p className="text-sm text-un1t-subtle">Loading the current terms…</p>}
      <ErrorBox error={state.error} />
      {state.draft && (
        <form id="new-terms-form" onSubmit={submit} className="space-y-4">
          <p className="text-sm text-un1t-subtle">Earlier months keep the terms they were earned under. The new terms apply from the date you choose.</p>
          <ErrorBox error={error} />
          <Field id="nt-from" label="Terms start on" required>
            {(p) => <input {...p} type="date" className={input} value={from} onChange={(e) => setFrom(e.target.value)} required />}
          </Field>
          <TermsEditor draft={state.draft} onChange={(d) => setState({ ...state, draft: d })} studios={covered} idPrefix="nt" />
        </form>
      )}
    </Modal>
  )
}

function EndPlanDialog({ plan, onClose, onDone }) {
  const [endsOn, setEndsOn] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const submit = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const result = await send(`/api/incentive-plans/${plan.id}/end`, 'POST', endsOn ? { ends_on: endsOn } : {})
    setBusy(false)
    if (!result.ok) { setError(result); return }
    onDone()
  }
  return (
    <Modal open onClose={onClose} title={`End the plan for ${plan.person_name || 'this person'}?`}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose}>Keep the plan</Button>
          <Button type="submit" form="end-plan-form" variant="danger" loading={busy}>End plan</Button>
        </>
      )}>
      <form id="end-plan-form" onSubmit={submit} className="space-y-4">
        <p className="text-sm text-un1t-subtle">They stop seeing the plan going forward. Past months stay as they were earned.</p>
        <ErrorBox error={error} />
        <Field id="ep-date" label="Last day of the plan" hint="Leave blank for today (the studio’s own day).">
          {(p) => <input {...p} type="date" className={input} value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />}
        </Field>
      </form>
    </Modal>
  )
}

/**
 * @param {object} props
 * @param {Array} props.plans    loadPlanList rows
 * @param {Array<{id:string,name:string}>} props.studios  the organisation's studios
 * @param {Array<{id:string,name:string}>} props.people   staff who can be given a plan
 */
export default function IncentivePlansAdmin({ plans, studios, people }) {
  const router = useRouter()
  const [dialog, setDialog] = useState(null) // { kind: 'new' } | { kind: 'terms'|'end', plan }
  const close = () => setDialog(null)
  const done = () => { setDialog(null); router.refresh() }
  const nameOf = new Map(studios.map((s) => [s.id, s.name]))

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button onClick={() => setDialog({ kind: 'new' })}>New plan</Button>
      </div>

      {plans.length === 0 ? (
        <EmptyState title="No plans yet" description="Create a plan to give someone an incentive dashboard." />
      ) : (
        <div role="region" aria-labelledby="admin-plans-caption" tabIndex={0} className="overflow-x-auto rounded-xl border border-un1t-border bg-white">
          <table className="w-full border-collapse text-sm">
            <caption id="admin-plans-caption" className="px-4 py-3 text-left text-sm font-semibold text-un1t-text">Incentive plans</caption>
            <thead>
              <tr className="border-y border-un1t-border text-left text-xs uppercase tracking-wide text-un1t-subtle">
                <th scope="col" className="px-4 py-2 font-medium">Person</th>
                <th scope="col" className="px-4 py-2 font-medium">Studios</th>
                <th scope="col" className="px-4 py-2 font-medium">Pay now (provisional)</th>
                <th scope="col" className="px-4 py-2 font-medium">Status</th>
                <th scope="col" className="px-4 py-2 font-medium"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {plans.map((p) => (
                <tr key={p.id} className="border-b border-un1t-border last:border-0 align-top">
                  <th scope="row" className="px-4 py-3 text-left font-medium text-un1t-text">
                    {p.person_name || 'Unnamed'}
                    <div className="text-xs font-normal text-un1t-subtle">{p.role_label} · from {p.starts_on}{p.ends_on ? ` to ${p.ends_on}` : ''}</div>
                  </th>
                  <td className="px-4 py-3">{p.location_ids.map((id) => nameOf.get(id) || 'Studio').join(', ')}</td>
                  <td className="px-4 py-3">{euro(p.provisional_pay?.total) ?? 'Open the plan'}</td>
                  <td className="px-4 py-3">{planStateLabel(p) ?? 'Active'}</td>
                  <td className="px-4 py-3 text-right">
                    {p.state !== 'ended' && (
                      <div className="flex justify-end gap-2">
                        <Button size="sm" variant="secondary" onClick={() => setDialog({ kind: 'terms', plan: p })}>New terms</Button>
                        <Button size="sm" variant="ghost" onClick={() => setDialog({ kind: 'end', plan: p })}>End plan</Button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {dialog?.kind === 'new' && <NewPlanDialog open onClose={close} studios={studios} people={people} onDone={done} />}
      {dialog?.kind === 'terms' && <NewTermsDialog plan={dialog.plan} studios={studios} onClose={close} onDone={done} />}
      {dialog?.kind === 'end' && <EndPlanDialog plan={dialog.plan} onClose={close} onDone={done} />}
    </div>
  )
}
