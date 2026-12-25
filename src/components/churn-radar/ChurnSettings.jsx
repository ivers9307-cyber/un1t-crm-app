'use client'
// The two settings under the churn lists. Settings that could not be read are
// not shown as empty: saving an empty box would switch them off.
import { useEffect, useState } from 'react'
import { Button, Field, Loading } from '@/components/ui'
import { Notice, Section } from '@/components/dashboard/Report'

const INPUT = 'min-h-[44px] w-full rounded-lg border border-un1t-border bg-un1t-bg px-3 py-2 text-sm text-un1t-text placeholder:text-un1t-subtle focus:outline-none focus:ring-2 focus:ring-un1t-accent'

function Unread({ why }) {
  return <Notice tone="rose" role="alert">{why}. These settings are not shown because they could not be read. Refresh the page to try again.</Notice>
}

function SaveRow({ label, saving, saved, err, onSave }) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-3">
      <Button type="button" variant="secondary" loading={saving} disabled={saving} onClick={onSave} className="max-md:min-h-[44px]">{label}</Button>
      {saved && <span role="status" className="text-sm font-semibold text-tone-mint-ink">Saved.</span>}
      {err && <span role="alert" className="text-sm font-semibold text-un1t-danger">{err}</span>}
    </div>
  )
}

// RADAR-DIGEST.1 — recipient editor for the weekly email digest.
// Reads / writes locations.churn_digest_recipients via the
// digest-settings API. Empty list = digest off.
export function DigestSettings() {
  const [text, setText] = useState(null)   // null = still loading
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [err, setErr] = useState(null)
  const [unread, setUnread] = useState(null)   // why the settings could not be read

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const r = await fetch('/api/churn-radar/digest-settings', { cache: 'no-store' })
        const j = await r.json()
        if (!r.ok || !j.success) throw new Error(j.error || 'Failed to load digest settings')
        if (!cancelled) setText((j.data.recipients || []).join('\n'))
      } catch (e) {
        if (!cancelled) setUnread(e.message)
      }
    })()
    return () => { cancelled = true }
  }, [])

  async function save() {
    setSaving(true); setErr(null); setSaved(false)
    try {
      const recipients = text.split(/[\n,]/).map((s) => s.trim()).filter(Boolean)
      const r = await fetch('/api/churn-radar/digest-settings', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ recipients }),
      })
      const j = await r.json()
      if (!r.ok || !j.success) throw new Error(j.error || 'Save failed')
      setText((j.data.recipients || []).join('\n'))
      setSaved(true)
      setTimeout(() => setSaved(false), 4000)
    } catch (e) {
      setErr(e.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Section title="Weekly email digest">
      <p className="py-3 text-sm text-un1t-subtle">
        Who receives the Monday churn summary: current numbers, the change on the week before, and the trend over
        recent weeks. One email address per line. Leave blank to turn the digest off.
      </p>
      {unread ? (
        <Unread why={unread} />
      ) : text === null ? (
        <Loading />
      ) : (
        <>
          <Field id="digest-recipients" label="Email addresses">
            {(control) => (
              <textarea {...control} value={text} onChange={(e) => setText(e.target.value)} rows={3} placeholder="name@example.com" className={INPUT} />
            )}
          </Field>
          <SaveRow label="Save recipients" saving={saving} saved={saved} err={err} onSave={save} />
        </>
      )}
    </Section>
  )
}

// RADAR-PAY.1 / DUNNING.5 — the payment-reminders automation: which
// sequence the one-click "Send payment reminder" (and, when switched on,
// a failed membership payment) enrols members into. Reads / writes
// locations.dunning_sequence_id + dunning_auto_enroll via dunning-settings.
export function DunningSettings() {
  const [state, setState] = useState(null)   // null = loading
  const [sel, setSel] = useState('')
  const [auto, setAuto] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [err, setErr] = useState(null)
  const [unread, setUnread] = useState(null)   // why the settings could not be read

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const r = await fetch('/api/churn-radar/dunning-settings', { cache: 'no-store' })
        const j = await r.json()
        if (!r.ok || !j.success) throw new Error(j.error || 'Failed to load dunning settings')
        if (!cancelled) {
          setState(j.data)
          setSel(j.data.dunning_sequence_id || '')
          setAuto(!!j.data.dunning_auto_enroll)
        }
      } catch (e) {
        if (!cancelled) setUnread(e.message)
      }
    })()
    return () => { cancelled = true }
  }, [])

  async function save() {
    setSaving(true); setErr(null); setSaved(false)
    try {
      const r = await fetch('/api/churn-radar/dunning-settings', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ dunning_sequence_id: sel || null, dunning_auto_enroll: sel ? auto : false }),
      })
      const j = await r.json()
      if (!r.ok || !j.success) throw new Error(j.error || 'Save failed')
      setSaved(true)
      setTimeout(() => setSaved(false), 4000)
    } catch (e) {
      setErr(e.message)
    } finally {
      setSaving(false)
    }
  }

  const sequences = state?.sequences || []
  const chosen = sequences.find((s) => s.id === sel)

  return (
    <Section title="Payment reminders">
      <p className="py-3 text-sm text-un1t-subtle">
        The automation that reminds a member to update their card when a <strong>membership payment fails</strong>. Install
        &ldquo;Overdue membership payment &rarr; Pay now reminders&rdquo; from the automations templates (or build a manual
        one), pick it here, and choose whether it starts by itself. <strong>Send payment reminder</strong> on the Overdue
        tab uses the same automation. Leave unset to hide the button.
      </p>
      {unread ? (
        <Unread why={unread} />
      ) : state === null ? (
        <Loading />
      ) : sequences.length === 0 ? (
        <Notice>
          No manual automations yet. Install the card-update reminders template under Automations &rarr; Templates (or
          build one with a manual trigger), then come back to pick it here.
        </Notice>
      ) : (
        <>
          <Field id="dunning-sequence" label="Automation">
            {(control) => (
              <select {...control} value={sel} onChange={(e) => setSel(e.target.value)} className={INPUT}>
                <option value="">None (reminder button hidden)</option>
                {sequences.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}{s.status === 'active' ? '' : ' (paused)'}</option>
                ))}
              </select>
            )}
          </Field>
          {chosen && chosen.status !== 'active' && (
            <Notice className="mt-3">This sequence is paused. Activate it under Sequences or reminders won&apos;t send.</Notice>
          )}
          <label className={`mt-3 flex min-h-[44px] items-start gap-3 text-sm ${sel ? 'text-un1t-text' : 'text-un1t-subtle'}`}>
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 shrink-0 accent-un1t-accent"
              checked={!!sel && auto}
              disabled={!sel}
              onChange={(e) => setAuto(e.target.checked)}
            />
            <span>
              <strong>Start reminders automatically</strong> when a membership payment fails. Fees, class packs and custom
              charges never trigger it; the run stops the moment the membership payment is paid or written off, or the
              membership pauses.
            </span>
          </label>
          <SaveRow label="Save payment reminders" saving={saving} saved={saved} err={err} onSave={save} />
        </>
      )}
    </Section>
  )
}
