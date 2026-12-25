'use client'

// STUDIO-PIN.3 — /account section for managing your studio-device PIN
// + home_screen_path.
//
// Two pieces:
//   1. Studio PIN — set / change / clear a 4-digit PIN. The PIN is
//      what you'll type at the Mac / iPad lock screen. Globally
//      unique across the platform.
//   2. Home screen — the URL the Mac / iPad lands on after PIN
//      unlock. Defaults to /dashboard.

import { useState } from 'react'
import NoteStrip from '@/components/NoteStrip'
import { Button, Field } from '@/components/ui'
import { INPUT, chipClasses } from '@/components/field-classes'
import { NOT_KNOWN } from '@/components/money/answers'
import { useAsk } from '@/components/use-ask'
import { HINT, LABEL, ON_CARD, Panel, SavedTag } from './account/parts'

export default function StudioPinSettings({
  hasPinSet,
  pinSetAt,
  homeScreenPath,
}) {
  return (
    <Panel title="Studio devices">
      <PinPanel hasPinSet={hasPinSet} pinSetAt={pinSetAt} />
      <HomeScreenPanel initial={homeScreenPath || '/dashboard'} />
    </Panel>
  )
}

function PinPanel({ hasPinSet, pinSetAt }) {
  const [showForm, setShowForm] = useState(false)
  const [pin, setPin] = useState('')
  const [confirmPin, setConfirmPin] = useState('')
  const [error, setError] = useState(null)
  const [success, setSuccess] = useState(null)
  const [submitting, setSubmitting] = useState(false)
  const [ask, askDialog] = useAsk()
  const [isSet, setIsSet] = useState(Boolean(hasPinSet))
  const [setAt, setSetAt] = useState(pinSetAt)

  const save = async (e) => {
    e.preventDefault()
    setError(null)
    setSuccess(null)
    if (!/^\d{4}$/.test(pin)) {
      setError('PIN must be exactly 4 digits.')
      return
    }
    if (pin !== confirmPin) {
      setError('PINs don\'t match.')
      return
    }
    setSubmitting(true)
    try {
      const res = await fetch('/api/auth/set-pin', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ pin }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) {
        setError(json.error || 'Failed to save PIN.')
        return
      }
      setIsSet(true)
      setSetAt(new Date().toISOString())
      setShowForm(false)
      setPin('')
      setConfirmPin('')
      setSuccess('PIN saved.')
    } catch {
      // Nothing came back: the change may or may not have been made.
      setError(NOT_KNOWN)
    } finally {
      setSubmitting(false)
    }
  }

  const clear = async () => {
    if (!(await ask({
      title: 'Clear your studio PIN?',
      body: 'You won’t be able to sign in on studio devices until you set a new one.',
      confirmLabel: 'Clear PIN',
      danger: true,
    }))) return
    setError(null)
    setSuccess(null)
    setSubmitting(true)
    try {
      const res = await fetch('/api/auth/set-pin', { method: 'DELETE' })
      const json = await res.json()
      if (!res.ok || !json.success) {
        setError(json.error || 'Failed to clear PIN.')
        return
      }
      setIsSet(false)
      setSetAt(null)
      setSuccess('PIN cleared.')
    } catch {
      // Nothing came back: the change may or may not have been made.
      setError(NOT_KNOWN)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div>
      {askDialog}
      <h3 className={LABEL}>Studio PIN</h3>
      <p className={`mt-0.5 max-w-prose ${HINT}`}>
        {isSet
          ? <>Set {setAt ? `on ${new Date(setAt).toLocaleDateString('en-IE')}` : ''}. Use this 4-digit PIN to sign in on a paired studio Mac or iPad.</>
          : <>You don’t have a PIN yet. Set one to sign in on paired studio Macs and iPads.</>}
      </p>
      {error && <NoteStrip className="mt-3">{error}</NoteStrip>}

      {showForm ? (
        <form onSubmit={save} className="mt-3 grid grid-cols-1 items-end gap-3 sm:grid-cols-[10rem_10rem_auto]">
          <Field id="studio-pin-new" label="New PIN (4 digits)">
            {(p) => (
              <input
                {...p}
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                pattern="\d{4}"
                maxLength={4}
                required
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                className={`${INPUT} w-full text-center tracking-widest`}
              />
            )}
          </Field>
          <Field id="studio-pin-confirm" label="Confirm">
            {(p) => (
              <input
                {...p}
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                pattern="\d{4}"
                maxLength={4}
                required
                value={confirmPin}
                onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, ''))}
                className={`${INPUT} w-full text-center tracking-widest`}
              />
            )}
          </Field>
          <div className="flex gap-2">
            <Button type="submit" loading={submitting}>{submitting ? 'Saving…' : 'Save PIN'}</Button>
            <Button type="button" variant="secondary" className={ON_CARD}
              onClick={() => { setShowForm(false); setPin(''); setConfirmPin(''); setError(null) }}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button type="button" variant="secondary" className={ON_CARD} onClick={() => setShowForm(true)}>
            {isSet ? 'Change PIN' : 'Set PIN'}
          </Button>
          {isSet && <Button type="button" variant="ghost" onClick={clear} disabled={submitting}>Clear PIN</Button>}
          <SavedTag show={Boolean(success)}>{success}</SavedTag>
        </div>
      )}
    </div>
  )
}

function HomeScreenPanel({ initial }) {
  const [value, setValue] = useState(initial)
  const [saved, setSaved] = useState(initial)
  const [error, setError] = useState(null)
  const [success, setSuccess] = useState(null)
  const [submitting, setSubmitting] = useState(false)

  const presets = [
    { path: '/dashboard',  label: 'Dashboard' },
    { path: '/schedule',   label: 'Schedule' },
    { path: '/contacts',   label: 'Contacts' },
    { path: '/approvals',  label: 'Approvals' },
  ]

  const save = async () => {
    setError(null)
    setSuccess(null)
    if (!/^\/[A-Za-z0-9/_\-]*$/.test(value)) {
      setError('Must be a relative path starting with /.')
      return
    }
    setSubmitting(true)
    try {
      const res = await fetch('/api/auth/set-pin', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ home_screen_path: value }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) {
        setError(json.error || 'Failed to save.')
        return
      }
      setSaved(value)
      setSuccess('Home screen saved.')
    } catch {
      // Nothing came back: the change may or may not have been made.
      setError(NOT_KNOWN)
    } finally {
      setSubmitting(false)
    }
  }

  const dirty = value !== saved

  return (
    <div className="border-t border-un1t-border pt-4">
      <h3 className={LABEL}>Home screen on studio devices</h3>
      <p className={`mt-0.5 max-w-prose ${HINT}`}>
        After PIN unlock, the Mac or iPad lands here. Defaults to your dashboard; reception staff often pick the Schedule.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {presets.map((p) => (
          <button key={p.path} type="button" aria-pressed={value === p.path} onClick={() => setValue(p.path)} className={chipClasses(value === p.path)}>
            {p.label}
          </button>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input
          type="text"
          aria-label="Home screen page"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="/dashboard"
          className={`${INPUT} min-w-0 max-w-xs flex-1`}
        />
        <Button type="button" onClick={save} loading={submitting} disabled={!dirty}>{submitting ? 'Saving…' : 'Save'}</Button>
        <SavedTag show={Boolean(success)}>{success}</SavedTag>
      </div>
      {error && <NoteStrip className="mt-3">{error}</NoteStrip>}
    </div>
  )
}
