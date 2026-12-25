'use client'

// FEES.1 — the class-fees review page body: tabs (Due, Outstanding,
// Undecided, History), waive with a reason, and the studio's fee settings.

import { useCallback, useEffect, useState } from 'react'
import { Button, Card, EmptyState, Loading, Modal, Field, Tag } from '@/components/ui'
import { INPUT, TEXT_LINK, chipClasses } from '@/components/field-classes'
import { FIELD, Notice, TOUCH, resultClasses } from '@/components/contact/profile-ui'
import RecordTable from '@/components/requests/RecordTable'
import { NOT_KNOWN, changeProblem, readProblem } from '@/components/money/answers'
import { useAsk } from '@/components/use-ask'
import { formatInZone } from '@/lib/location-time'

const TABS = [
  { key: 'due', label: 'Due to charge' },
  { key: 'outstanding', label: 'Outstanding' },
  { key: 'undecided', label: 'Undecided' },
  { key: 'history', label: 'History' },
  { key: 'exempt', label: 'Never charged' },
]

const KIND = { late_cancel: 'Late cancel', no_show: 'No-show' }
const STATUS = {
  preview: { label: 'Dry run, not charged', tone: 'neutral' },
  appealed: { label: 'Appealed, on hold', tone: 'plum' },
  pending: { label: 'To charge', tone: 'neutral' },
  charging: { label: 'Charging', tone: 'apricot' },
  retry_scheduled: { label: 'Retry scheduled', tone: 'apricot' },
  outstanding: { label: 'Outstanding', tone: 'rose' },
  charged: { label: 'Charged', tone: 'mint' },
  waived: { label: 'Waived', tone: 'neutral' },
  recorded: { label: 'Credit kept', tone: 'neutral' },
  undecided: { label: 'Not marked', tone: 'apricot' },
}
const WAIVABLE = new Set(['preview', 'pending', 'retry_scheduled', 'outstanding', 'appealed'])
const APPEALABLE = new Set(['pending', 'retry_scheduled', 'outstanding'])
const APPEAL_REASON = { illness: 'Ill', injury: 'Injured', emergency: 'Emergency', other: 'Something else' }
const euro = (c) => `€${(Number(c || 0) / 100).toFixed(2)}`

const WORKING = 'Working…'

export default function ClassFeesReview({ locationId, canEditSettings }) {
  const [tab, setTab] = useState('due')
  const [rows, setRows] = useState([])
  const [settings, setSettings] = useState(null)
  const [zone, setZone] = useState(null)
  const [notUn1t, setNotUn1t] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [waiving, setWaiving] = useState(null)
  const [exempt, setExempt] = useState([])

  async function setExemption(contactId, on) {
    const res = await fetch('/api/class-fees/exemptions', {
      method: on ? 'POST' : 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ location_id: locationId, contact_id: contactId }),
    })
    const json = await res.json().catch(() => ({}))
    if (!res.ok || !json.success) throw new Error(json.error || NOT_KNOWN)
    await load()
    return json.data
  }
  const [rowMsg, setRowMsg] = useState({})
  const [ask, askDialog] = useAsk()

  async function rowAction(r, path, done, custom = null) {
    setRowMsg((m) => ({ ...m, [r.id]: WORKING }))
    if (custom) {
      try { const out = await custom(); setRowMsg((m) => ({ ...m, [r.id]: out })) } catch (e) { setRowMsg((m) => ({ ...m, [r.id]: changeProblem(e) })) }
      return
    }
    try {
      const res = await fetch(`/api/class-fees/${r.id}/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ location_id: locationId }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.error || NOT_KNOWN)
      setRowMsg((m) => ({ ...m, [r.id]: done(json.data) }))
    } catch (e) {
      setRowMsg((m) => ({ ...m, [r.id]: changeProblem(e) }))
    }
  }
  const about = (r) => [r.member_name || 'This member', r.class_title, r.amount_cents ? euro(r.amount_cents) : null].filter(Boolean).join(', ')
  const chargeAnyway = async (r) => {
    if (!(await ask({ title: 'Charge this fee anyway?', body: `${about(r)}. It goes back to charging and is taken at the next hourly run.`, confirmLabel: 'Charge fee', cancelLabel: 'Keep on hold' }))) return
    await rowAction(r, 'charge-anyway', () => { load(); return 'Back to charging: taken at the next hourly run.' })
  }
  const neverCharge = async (r) => {
    if (!(await ask({ title: 'Never charge this member?', body: `${r.member_name || 'This member'} is never charged a class fee here from now on, and their fees still to be charged are waived.`, confirmLabel: 'Never charge them' }))) return
    await rowAction(r, null, null, () => setExemption(r.contact_id, true).then((d) => `Never charged from now on${d?.waived ? ` (${d.waived} fee(s) waived)` : ''}.`))
  }
  const appealLink = (r) => rowAction(r, 'appeal-link', (d) => {
    try { navigator.clipboard?.writeText(d.url) } catch { /* the link is shown anyway */ }
    return `Appeal link copied: ${d.url}`
  })

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      if (tab === 'exempt') {
        const ex = await fetch(`/api/class-fees/exemptions?location_id=${encodeURIComponent(locationId)}`)
        const exJson = await ex.json()
        if (!ex.ok || !exJson.success) throw new Error(exJson.error || 'The list could not be read. Try again.')
        setExempt(exJson.data.rows || [])
      }
      const res = await fetch(`/api/class-fees?location_id=${encodeURIComponent(locationId)}&tab=${tab === 'exempt' ? 'due' : tab}`)
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.error || 'The fees could not be read. Try again.')
      setRows(json.data.rows || [])
      setSettings(json.data.settings)
      setZone(json.data.zone)
      setNotUn1t(!!json.data.notUn1t)
    } catch (e) {
      setError(readProblem(e, 'the fees'))
    } finally {
      setLoading(false)
    }
  }, [locationId, tab])

  useEffect(() => { load() }, [load])

  const when = (iso) => (iso && zone ? formatInZone(iso, zone, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : '')

  if (notUn1t) {
    return <EmptyState title="Not a un1t.online studio" description="Class fees work only at a studio whose bookings live in un1t.online." />
  }

  return (
    <div className="space-y-6">
      {settings && !settings.enabled && (
        <Notice tone="apricot">Class fees are switched off at this studio. Nothing is listed or charged until an owner switches them on below.</Notice>
      )}
      {settings?.enabled && settings.chargingPaused && (
        <Notice tone="apricot">Charging is paused (dry run): fees are listed and emailed to you as &quot;Dry run, not charged&quot;. They stay uncharged after you switch charging on; only fees found from then on are charged, and members are emailed only then.</Notice>
      )}

      <div className="flex flex-wrap gap-2" role="group" aria-label="Which fees to show">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            aria-pressed={tab === t.key}
            className={chipClasses(tab === t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'undecided' && (
        <p className="text-sm text-un1t-subtle">These bookings are still marked booked after the class. Mark them attended or no-show in un1t.online; they are never charged while unmarked.</p>
      )}

      {tab === 'exempt' && !loading && !error && (
        <ExemptList rows={exempt} onRemove={(cid) => setExemption(cid, false)} />
      )}

      {loading && tab !== 'exempt' ? <Loading /> : error ? (
        <Notice role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="min-w-0 flex-1">{error}</span>
          <Button variant="secondary" size="sm" className={TOUCH} onClick={load}>Try again</Button>
        </Notice>
      ) : tab === 'exempt' ? null : rows.length === 0 ? (
        <EmptyState title="Nothing here" description={tab === 'due' ? 'No fees are waiting to be charged.' : 'No rows to show.'} />
      ) : (
        <RecordTable
          rows={rows}
          rowKey={(r) => r.id}
          rowClassName="md:align-top"
          columns={[
            {
              key: 'member', header: 'Member', lead: true,
              render: (r) => (r.contact_id ? <a className={`${TEXT_LINK} max-md:inline-flex max-md:min-h-[44px] max-md:items-center`} href={`/contacts/${r.contact_id}`}>{r.member_name || 'Member'}</a> : (r.member_name || 'Not linked to a contact')),
            },
            { key: 'class', header: 'Class', render: (r) => <>{r.class_title || 'Class'}<div className="text-un1t-subtle">{when(r.starts_at)}</div></> },
            { key: 'what', header: 'What', render: (r) => <FeeWhat r={r} msg={rowMsg[r.id]} /> },
            { key: 'amount', header: 'Amount', align: 'right', render: (r) => (r.penalty === 'credit_forfeit' ? 'Credit' : r.amount_cents ? <span className="font-semibold">{euro(r.amount_cents)}</span> : null) },
            {
              key: 'status', header: 'Status',
              render: (r) => {
                const st = STATUS[r.status] || { label: r.status, tone: 'neutral' }
                return (
                  <>
                    <Tag tone={st.tone}>{st.label}</Tag>
                    {r.status === 'pending' && r.charge_due_at && <div className="mt-1 text-un1t-subtle">{when(r.charge_due_at)}</div>}
                    {r.status === 'retry_scheduled' && r.next_attempt_at && <div className="mt-1 text-un1t-subtle">Retry {when(r.next_attempt_at)}</div>}
                  </>
                )
              },
            },
            {
              key: 'actions', header: <span className="sr-only">Actions</span>, bare: true,
              render: (r) => (WAIVABLE.has(r.status) || r.status === 'appealed') && (
                <div className="flex flex-wrap gap-1 md:justify-end">
                  {WAIVABLE.has(r.status) && (
                    <Button variant="secondary" size="sm" className={TOUCH} onClick={() => setWaiving(r)}>Waive</Button>
                  )}
                  {r.status === 'appealed' && (
                    <Button variant="ghost" size="sm" className={TOUCH} disabled={rowMsg[r.id] === WORKING} onClick={() => chargeAnyway(r)}>Charge anyway</Button>
                  )}
                  {r.contact_id && r.penalty === 'fee' && WAIVABLE.has(r.status) && (
                    <Button variant="ghost" size="sm" className={TOUCH} disabled={rowMsg[r.id] === WORKING} onClick={() => neverCharge(r)}>Never charge</Button>
                  )}
                  {settings?.appealsEnabled && APPEALABLE.has(r.status) && r.penalty === 'fee' && (
                    <Button variant="ghost" size="sm" className={TOUCH} disabled={rowMsg[r.id] === WORKING} onClick={() => appealLink(r)}>Appeal link</Button>
                  )}
                </div>
              ),
            },
          ]}
        />
      )}
      {askDialog}

      {waiving && (
        <WaiveModal
          fee={waiving}
          locationId={locationId}
          onClose={() => setWaiving(null)}
          onDone={() => { setWaiving(null); load() }}
        />
      )}

      {settings && <SettingsCard locationId={locationId} settings={settings} canEdit={canEditSettings} onSaved={load} />}
    </div>
  )
}

// What the fee is for, and anything that has happened to it.
function FeeWhat({ r, msg }) {
  return (
    <>
      {KIND[r.kind] || 'Not known'}
      {r.kind === 'late_cancel' && Number.isFinite(r.minutes_before_start) && <div className="text-un1t-subtle">{r.minutes_before_start} min before</div>}
      {r.failure_message && <div className="text-un1t-danger">{r.failure_message}</div>}
      {r.status === 'waived' && r.waived_reason && <div className="text-un1t-subtle">Waived: {r.waived_reason}</div>}
      {r.appealed_at && (
        <div className="text-tone-plum-ink">
          Appeal: {APPEAL_REASON[r.appeal_reason] || r.appeal_reason}{r.appeal_text ? `, "${r.appeal_text}"` : ''}
        </div>
      )}
      {r.notice_sent_at && <div className="text-un1t-subtle">Member emailed</div>}
      {msg && <div role="status" className="break-all text-un1t-text">{msg}</div>}
    </>
  )
}

export function WaiveModal({ fee, locationId, onClose, onDone }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setErr(null)
    try {
      const res = await fetch(`/api/class-fees/${fee.id}/waive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ location_id: locationId, reason }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.error || NOT_KNOWN)
      onDone()
    } catch (e2) {
      setErr(changeProblem(e2))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal open onClose={onClose} title="Waive this fee">
      <form onSubmit={submit} className="space-y-3">
        <p className="text-sm text-un1t-subtle">{fee.charge_description}</p>
        <Field id="waive-reason" label="Reason" required>
          {(p) => <textarea {...p} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} className={FIELD} />}
        </Field>
        {err && <Notice role="alert">{err}</Notice>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={busy || !reason.trim()}>{busy ? 'Waiving…' : 'Waive fee'}</Button>
        </div>
      </form>
    </Modal>
  )
}

function SettingsCard({ locationId, settings, canEdit, onSaved }) {
  const [form, setForm] = useState(() => ({
    enabled: settings.enabled,
    charging_paused: settings.chargingPaused,
    late: (settings.lateCancelFeeCents / 100).toFixed(2),
    noShow: (settings.noShowFeeCents / 100).toFixed(2),
    emails: settings.reviewEmails.join(', '),
    fg: {
      swap: settings.forgiveness.swap.on,
      swap_minutes: settings.forgiveness.swap.minutes,
      spot_refilled: settings.forgiveness.spotRefilled.on,
      new_member: settings.forgiveness.newMember.on,
      new_member_days: settings.forgiveness.newMember.days,
      first_offence: settings.forgiveness.firstOffence.on,
      first_offence_days: settings.forgiveness.firstOffence.days,
      monthly_cap: settings.forgiveness.monthlyCap.on,
      monthly_cap_count: settings.forgiveness.monthlyCap.cap,
    },
    notice_enabled: settings.noticeEnabled,
    appeals_enabled: settings.appealsEnabled,
    notice_subject: settings.noticeSubject,
    notice_body: settings.noticeBody,
    appeal_line: settings.appealLine,
  }))
  const setFg = (k, v) => setForm((f) => ({ ...f, fg: { ...f.fg, [k]: v } }))
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  const toCents = (v) => Math.round(Number(String(v).replace(',', '.')) * 100)

  async function save(e) {
    e.preventDefault()
    setBusy(true)
    setMsg(null)
    try {
      const late = toCents(form.late)
      const noShow = toCents(form.noShow)
      if (!Number.isFinite(late) || !Number.isFinite(noShow) || late < 0 || noShow < 0) throw new Error('Enter the fees as euro amounts, e.g. 10.00')
      const res = await fetch('/api/class-fees/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          location_id: locationId,
          enabled: form.enabled,
          charging_paused: form.charging_paused,
          late_cancel_fee_cents: late,
          no_show_fee_cents: noShow,
          review_emails: form.emails.split(/[,\s]+/).map((s) => s.trim()).filter(Boolean),
          forgiveness: {
            ...form.fg,
            swap_minutes: Number(form.fg.swap_minutes),
            new_member_days: Number(form.fg.new_member_days),
            first_offence_days: Number(form.fg.first_offence_days),
            monthly_cap_count: Number(form.fg.monthly_cap_count),
          },
          notice_enabled: form.notice_enabled,
          appeals_enabled: form.appeals_enabled,
          notice_subject: form.notice_subject,
          notice_body: form.notice_body,
          appeal_line: form.appeal_line,
        }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.error || NOT_KNOWN)
      setMsg('Saved')
      onSaved()
    } catch (e2) {
      setMsg(changeProblem(e2))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card title="Settings">
      <form onSubmit={save} className="grid gap-4 sm:grid-cols-2">
        <label className={`flex items-center gap-2 text-sm ${TOUCH}`}>
          <input type="checkbox" disabled={!canEdit} checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
          Class fees on at this studio
        </label>
        <label className={`flex items-center gap-2 text-sm ${TOUCH}`}>
          <input type="checkbox" disabled={!canEdit} checked={form.charging_paused} onChange={(e) => setForm({ ...form, charging_paused: e.target.checked })} />
          Pause charging (list and email only)
        </label>
        <Field id="fee-late" label="Late cancellation fee (€)">
          {(p) => <input {...p} disabled={!canEdit} inputMode="decimal" value={form.late} onChange={(e) => setForm({ ...form, late: e.target.value })} className={FIELD} />}
        </Field>
        <Field id="fee-noshow" label="No-show fee (€)">
          {(p) => <input {...p} disabled={!canEdit} inputMode="decimal" value={form.noShow} onChange={(e) => setForm({ ...form, noShow: e.target.value })} className={FIELD} />}
        </Field>
        <Field id="fee-emails" label="Review email recipients" hint="Comma-separated. They get the list at 23:00." className="sm:col-span-2">
          {(p) => <input {...p} disabled={!canEdit} value={form.emails} onChange={(e) => setForm({ ...form, emails: e.target.value })} className={FIELD} />}
        </Field>
        <fieldset className="sm:col-span-2 space-y-2">
          <legend className="text-sm font-medium text-un1t-text mb-1">Forgive automatically</legend>
          <ForgiveRow disabled={!canEdit} checked={form.fg.swap} onCheck={(v) => setFg('swap', v)}
            label="Moved to another class" num={form.fg.swap_minutes} onNum={(v) => setFg('swap_minutes', v)} unit="minutes to rebook" />
          <ForgiveRow disabled={!canEdit} checked={form.fg.new_member} onCheck={(v) => setFg('new_member', v)}
            label="New members and trials" num={form.fg.new_member_days} onNum={(v) => setFg('new_member_days', v)} unit="days from joining" />
          <ForgiveRow disabled={!canEdit} checked={form.fg.first_offence} onCheck={(v) => setFg('first_offence', v)}
            label="First offence is a warning" num={form.fg.first_offence_days} onNum={(v) => setFg('first_offence_days', v)} unit="day window" />
          <ForgiveRow disabled={!canEdit} checked={form.fg.spot_refilled} onCheck={(v) => setFg('spot_refilled', v)}
            label="Spot taken by someone else (late cancels)" />
          <ForgiveRow disabled={!canEdit} checked={form.fg.monthly_cap} onCheck={(v) => setFg('monthly_cap', v)}
            label="Monthly limit per member" num={form.fg.monthly_cap_count} onNum={(v) => setFg('monthly_cap_count', v)} unit="fees a month at most" />
          <p className="text-sm text-un1t-subtle">A forgiven fee shows on History as waived, with the rule that forgave it.</p>
        </fieldset>
        <fieldset className="sm:col-span-2 space-y-3">
          <legend className="text-sm font-medium text-un1t-text mb-1">Members</legend>
          <label className={`flex items-center gap-2 text-sm ${TOUCH}`}>
            <input type="checkbox" disabled={!canEdit} checked={form.notice_enabled} onChange={(e) => setForm({ ...form, notice_enabled: e.target.checked })} />
            Email each member about their fee at {String(settings.detectHour).padStart(2, '0')}:00 (only while charging is on)
          </label>
          <label className={`flex items-center gap-2 text-sm ${TOUCH}`}>
            <input type="checkbox" disabled={!canEdit} checked={form.appeals_enabled} onChange={(e) => setForm({ ...form, appeals_enabled: e.target.checked })} />
            Let members appeal a fee (an appeal holds it until you decide)
          </label>
          <p className="text-sm text-un1t-subtle">The two work on their own: with the email off you can still copy an appeal link from a fee and send it yourself.</p>
          <Field id="notice-subject" label="Email subject">
            {(p) => <input {...p} disabled={!canEdit} value={form.notice_subject} onChange={(e) => setForm({ ...form, notice_subject: e.target.value })} className={FIELD} />}
          </Field>
          <Field id="notice-body" label="Email text" hint="Placeholders: {first_name} {what} {what_lower} {class} {class_time} {amount} {charge_time} {studio}. A blank line starts a new paragraph.">
            {(p) => <textarea {...p} rows={6} disabled={!canEdit} value={form.notice_body} onChange={(e) => setForm({ ...form, notice_body: e.target.value })} className={FIELD} />}
          </Field>
          <Field id="appeal-line" label="Appeal line (added when appeals are on)" hint="Must include {appeal_link}.">
            {(p) => <textarea {...p} rows={2} disabled={!canEdit} value={form.appeal_line} onChange={(e) => setForm({ ...form, appeal_line: e.target.value })} className={FIELD} />}
          </Field>
        </fieldset>
        <p className="text-sm text-un1t-subtle sm:col-span-2">
          A cancellation is late inside un1t.online&apos;s own cancellation window. The list is made at {String(settings.detectHour).padStart(2, '0')}:00 and fees are charged at {String(settings.chargeHour).padStart(2, '0')}:00 the next day; a refused charge is tried once more 7 days later. Pack members who lose a credit are recorded, never charged.
        </p>
        {canEdit ? (
          <div className="sm:col-span-2 flex items-center gap-3">
            <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save settings'}</Button>
            {msg && <span role={msg === 'Saved' ? 'status' : 'alert'} className={resultClasses(msg === 'Saved')}>{msg}</span>}
          </div>
        ) : (
          <p className="text-sm text-un1t-subtle sm:col-span-2">Only an owner or master can change these.</p>
        )}
      </form>
    </Card>
  )
}

function ForgiveRow({ disabled, checked, onCheck, label, num, onNum, unit }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <label className={`flex items-center gap-2 ${TOUCH}`}>
        <input type="checkbox" disabled={disabled} checked={checked} onChange={(e) => onCheck(e.target.checked)} />
        {label}
      </label>
      {onNum && (
        <span className="flex items-center gap-1 text-un1t-subtle">
          <input
            type="number"
            min={1}
            disabled={disabled || !checked}
            value={num}
            onChange={(e) => onNum(e.target.value)}
            className={`w-20 ${INPUT}`}
            aria-label={`${label}: ${unit}`}
          />
          {unit}
        </span>
      )}
    </div>
  )
}

function ExemptList({ rows, onRemove }) {
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(null)
  const remove = (contactId) => {
    setBusy(contactId)
    setMsg(null)
    onRemove(contactId).catch((e) => setMsg(changeProblem(e))).finally(() => setBusy(null))
  }
  return (
    <div className="space-y-3">
      <p className="max-w-prose text-sm text-un1t-subtle">
        These members are never charged a class fee here. Their late cancels and no-shows still show on History as waived. Add someone with &quot;Never charge&quot; on a fee or on their contact page.
      </p>
      {rows.length === 0 ? (
        <EmptyState padding="md" title="Nobody yet." />
      ) : (
        <ul className="divide-y divide-un1t-border border-y border-un1t-border">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
              <div className="min-w-0">
                <a className={`${TEXT_LINK} max-md:inline-flex max-md:min-h-[44px] max-md:items-center`} href={`/contacts/${r.contact_id}`}>{r.member_name || r.member_email || 'Member'}</a>
                {r.note && <div className="break-words text-un1t-subtle">{r.note}</div>}
              </div>
              <Button variant="ghost" size="sm" className={TOUCH} loading={busy === r.contact_id} onClick={() => remove(r.contact_id)}>Remove</Button>
            </li>
          ))}
        </ul>
      )}
      {msg && <Notice role="alert">{msg}</Notice>}
    </div>
  )
}
