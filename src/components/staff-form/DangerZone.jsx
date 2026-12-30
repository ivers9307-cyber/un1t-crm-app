'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Trash2, UserCheck, UserX } from 'lucide-react'
import { Button, Modal } from '@/components/ui'
import { describeTombstoneImpact, describeAuthOutcome, describeDeleteResult, needsAuthRetry } from '@/lib/staff-tombstone'
import FormSection from '../FormSection'
import { FULL, HINT, ON_CARD, TOUCH, WARN_BOX } from './parts'

const Problem = ({ children }) => <p role="alert" className="text-sm font-medium text-un1t-danger">{children}</p>
const BUTTONS = 'flex flex-wrap items-center gap-2'

// Danger Zone — destructive actions on a staff member.
//
// Visible states:
//   active staff       → Deactivate button (everyone authorized to edit)
//   inactive staff     → Reactivate button + Permanent delete (master only)
//
// Both destructive actions go through a confirmation step. Permanent
// delete additionally requires typing the staff member's name to
// match — that's the second-confirm UX standard for irreversible
// destructive actions in this codebase (see contact delete-with-impact).
export default function DangerZone({ staffId, staffName, isActive, callerIsMaster }) {
  return (
    <FormSection title="Deactivate or delete">
      <p className={HINT}>
        {isActive
          ? "Deactivating ends their access to the CRM and the app at once, and turns off their doors. Their history (shifts, contact events, audit log) stays intact, which is almost always what you want when someone leaves. If they still work at another studio, use Archive in the team list instead."
          : "This account is deactivated. Reactivate to restore access, or permanently delete (master only). Permanent delete removes their personal details, staff access, any admin role and upcoming shifts (their login is disabled too, unless the same account is also a gym member or event host); their past shifts (including any already started today), leave, invoices and reports stay under their name."}
      </p>

      {isActive ? (
        <DeactivateButton staffId={staffId} staffName={staffName} />
      ) : (
        <div className="space-y-4">
          <ReactivateButton staffId={staffId} />
          {callerIsMaster && (
            <PermanentDeleteButton staffId={staffId} staffName={staffName} />
          )}
        </div>
      )}
    </FormSection>
  )
}

// Soft-archive (DELETE /api/staff/[id]). Two-state inline confirm.
function DeactivateButton({ staffId, staffName }) {
  const router = useRouter()
  const [state, setState] = useState('idle') // idle | confirming | working | error | warned
  const [error, setError] = useState(null)
  // ACTIVEUSER.1 — the deactivation landed but their LOGIN was not disabled
  // (the ban failed, or the login is also a member's / host's), or their doors
  // may still be on. Shown until
  // the operator has read it: router.refresh() swaps this whole component for
  // the Reactivate button, so it only runs from "Done".
  const [warning, setWarning] = useState(null)

  async function run() {
    setState('working')
    setError(null)
    try {
      const res = await fetch(`/api/staff/${staffId}`, { method: 'DELETE' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || data.success === false) {
        throw new Error(data.error || `Deactivate failed (${res.status})`)
      }
      if (data.warning) {
        setWarning({ text: data.warning, retryable: data.data?.doors_open || data.data?.login === 'ban_failed' || data.data?.login === 'kept_unverified' })
        setState('warned')
        return
      }
      router.refresh()
      setState('idle')
    } catch (e) {
      setState('error')
      setError(e.message || 'Deactivate failed')
    }
  }

  if (state === 'warned' && warning) {
    return (
      <div role="status" className={`space-y-3 ${WARN_BOX}`}>
        <p><strong className="font-semibold">{staffName} is deactivated.</strong> {warning.text}</p>
        <div className={BUTTONS}>
          {warning.retryable && <Button size="sm" variant="secondary" className={ON_CARD} onClick={run}>Try again</Button>}
          <Button size="sm" variant="secondary" className={ON_CARD} onClick={() => { setWarning(null); setState('idle'); router.refresh() }}>Done</Button>
        </div>
      </div>
    )
  }

  if (state === 'confirming' || state === 'working' || state === 'error') {
    return (
      <div className="space-y-3 border-t border-un1t-border pt-4">
        <p className="text-sm text-un1t-text">
          Deactivate <strong className="font-semibold">{staffName}</strong>?
          They lose the CRM and the app at once, then their doors are turned off. If the door system does not answer, you are told and can try again.
          You can reactivate them at any time.
        </p>
        <div className={BUTTONS}>
          <Button size="sm" variant="danger" className={TOUCH} icon={UserX} loading={state === 'working'} onClick={run}>
            {state === 'working' ? 'Deactivating…' : 'Yes, deactivate'}
          </Button>
          <Button size="sm" variant="secondary" className={ON_CARD} disabled={state === 'working'} onClick={() => { setState('idle'); setError(null) }}>
            Cancel
          </Button>
        </div>
        {error && <Problem>{error}</Problem>}
      </div>
    )
  }

  return (
    <Button variant="secondary" icon={UserX} className={ON_CARD} onClick={() => setState('confirming')}>
      Deactivate staff member
    </Button>
  )
}

// Reactivate (PUT /api/staff/[id] with active:true). One-step — low risk.
// ACTIVEUSER.1 — it also lifts the login ban. If THAT fails the route answers
// 502 (login_restore_failed) although the profile is now active: the error
// stays on screen with this button still under it, and pressing it again is
// the retry (the route re-attempts the unban for an already-active profile).
function ReactivateButton({ staffId }) {
  const router = useRouter()
  const [state, setState] = useState('idle') // idle | working | error | done
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)

  async function run() {
    setState('working')
    setError(null)
    try {
      const res = await fetch(`/api/staff/${staffId}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ active: true }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || data.success === false) {
        throw new Error(data.error || `Reactivate failed (${res.status})`)
      }
      if (data.notice) {
        // Shown until read: router.refresh() swaps this component for the
        // Deactivate button, so it only runs from "Done".
        setNotice(data.notice)
        setState('done')
        return
      }
      router.refresh()
      setState('idle')
    } catch (e) {
      setState('error')
      setError(e.message || 'Reactivate failed')
    }
  }

  if (state === 'done' && notice) {
    return (
      <div role="status" className="space-y-3 rounded-lg bg-tone-mint px-3 py-2 text-sm text-tone-mint-ink">
        <p><strong className="font-semibold">Reactivated.</strong> {notice}</p>
        <Button size="sm" variant="secondary" className={ON_CARD} onClick={() => { setNotice(null); setState('idle'); router.refresh() }}>Done</Button>
      </div>
    )
  }

  return (
    <div className="space-y-2">
      <Button variant="secondary" icon={UserCheck} className={ON_CARD} loading={state === 'working'} onClick={run}>
        {state === 'working' ? 'Reactivating…' : 'Reactivate staff member'}
      </Button>
      {error && <Problem>{error}</Problem>}
    </div>
  )
}

// Permanent delete (DELETE /api/staff/[id]/permanent).
// Master-only. Requires typed-name match.
function PermanentDeleteButton({ staffId, staffName }) {
  const router = useRouter()
  const [state, setState] = useState('idle') // idle | confirming | working | error
  const [typedName, setTypedName] = useState('')
  const [error, setError] = useState(null)
  // STAFFDELETE.1 — GET is a dry run of the very function DELETE calls, so
  // what this dialog promises is what will happen.
  const [impact, setImpact] = useState(null)
  // The person is already deleted but their login step did not finish.
  const [loginRetry, setLoginRetry] = useState(false)
  // What went, once it has gone. Closing it is the only way on.
  const [done, setDone] = useState(null)

  async function openConfirm() {
    setState('confirming')
    setImpact(null)
    try {
      const res = await fetch(`/api/staff/${staffId}/permanent`)
      const data = await res.json().catch(() => ({}))
      // `login` is what will happen to their LOGIN — it is NOT always removed.
      if (res.ok && data.success) setImpact({ ...describeTombstoneImpact(data.data), login: describeAuthOutcome(data.data?.auth) })
      else setError(data.error || `Could not load what this will remove (${res.status})`)
    } catch (e) {
      setError(e.message || 'Could not load what this will remove')
    }
  }

  const expectsConfirmText = (staffName || 'this user').trim()
  const matches = typedName.trim().toLowerCase() === expectsConfirmText.toLowerCase()

  async function run() {
    if (!matches) return
    setState('working')
    setError(null)
    try {
      const res = await fetch(`/api/staff/${staffId}/permanent`, { method: 'DELETE' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || data.success === false) {
        throw new Error(data.error || `Delete failed (${res.status})`)
      }
      // The profile is a tombstone now — there is no page to return to. Tell
      // the operator what was removed (and any login caveat) before leaving.
      // If the login step did not finish (the ban failed), stay here: the
      // detail page 404s a tombstone, so this dialog is the only place to
      // retry from. Pressing the button again re-runs ONLY that step.
      if (needsAuthRetry(data.data)) {
        setLoginRetry(true)
        setState('error')
        setError([...describeDeleteResult(data.data), data.warning].filter(Boolean).join(' '))
        return
      }
      setDone([...describeDeleteResult(data.data), data.warning].filter(Boolean))
    } catch (e) {
      setState('error')
      setError(e.message || 'Delete failed')
    }
  }

  if (done) {
    const leave = () => router.push('/settings')
    return (
      <Modal open onClose={leave} size="sm" title="Permanently deleted" footer={<Button onClick={leave}>Back to Settings</Button>}>
        <div className="space-y-2 text-sm text-un1t-text green:text-base">
          {done.map((line) => <p key={line}>{line}</p>)}
        </div>
      </Modal>
    )
  }

  if (state === 'confirming' || state === 'working' || state === 'error') {
    return (
      <div className="space-y-4 border-t border-un1t-border pt-4">
        <div className="space-y-2 text-sm text-un1t-text">
          <strong className="block font-semibold text-un1t-danger">This cannot be undone.</strong>
          <p>
            Permanently deleting <strong className="font-semibold">{staffName}</strong> removes their personal details
            (email, photo, PIN, door credentials, devices), their staff access and every studio assignment. Any
            admin role they held is taken off the account, and kept on record.
          </p>
          {impact ? (
            <>
              <ul className="list-disc space-y-0.5 pl-4">
                {impact.removes.map((line) => <li key={line}>{line}</li>)}
              </ul>
              {impact.keptToday && <p>{impact.keptToday}</p>}
              {impact.demotion && <p>{impact.demotion}</p>}
              {impact.reports && <p className="font-semibold text-un1t-danger">{impact.reports}</p>}
              <p>{impact.login}</p>
              <p>{impact.keeps}</p>
            </>
          ) : !error ? (
            <p className="text-un1t-subtle">Checking their upcoming shifts…</p>
          ) : null}
          <p className="text-un1t-subtle">
            Their name stays on those records so payroll, leave and invoice history remain reportable. They can never be reactivated.
          </p>
        </div>
        <div>
          <label htmlFor="confirm-delete-name" className="mb-1.5 block text-sm text-un1t-text">
            Type <strong className="font-semibold">{expectsConfirmText}</strong> to confirm:
          </label>
          <input
            id="confirm-delete-name"
            type="text"
            value={typedName}
            onChange={(e) => setTypedName(e.target.value)}
            disabled={state === 'working'}
            className={FULL}
            autoComplete="off"
          />
        </div>
        <div className={BUTTONS}>
          <Button size="sm" variant="danger" className={TOUCH} icon={Trash2} loading={state === 'working'} disabled={!matches || !impact} onClick={run}>
            {state === 'working' ? 'Working…' : loginRetry ? 'Retry disabling their login' : 'Permanently delete'}
          </Button>
          <Button
            size="sm" variant="secondary" className={ON_CARD} disabled={state === 'working'}
            onClick={() => { if (loginRetry) { router.push('/settings'); return } setState('idle'); setError(null); setTypedName('') }}
          >
            {loginRetry ? 'Leave (already deleted)' : 'Cancel'}
          </Button>
        </div>
        {error && <Problem>{error}</Problem>}
      </div>
    )
  }

  return (
    <Button variant="danger" icon={Trash2} className={TOUCH} onClick={openConfirm}>
      Permanently delete (GDPR)
    </Button>
  )
}
