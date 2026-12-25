'use client'

// EMAIL-MAILBOX-ADMIN.1 — the operator surface for a studio's email accounts
// and who may read each one.
//
// WHERE THIS LIVES AND WHY
// Settings → Locations → <studio> → Email. It replaces the single "Email
// Inbox / Reply-To" field that used to sit in LocationForm: that field wrote
// locations.email_inbox_reply_to, which mig 485 superseded with
// email_mailboxes (many accounts per studio, each separately permissioned).
// Leaving a one-address field on the Details tab implied a studio still has
// exactly one address and that editing it changed where mail goes — neither
// of which is true any more.
//
// TWO THINGS ON ONE SCREEN, deliberately: the accounts, and who reads each.
// They are one decision ("we're adding sales@ — the front desk handles it"),
// and splitting them across two pages guarantees the second half is forgotten.
//
// ELEVATION IS SHOWN, NOT HIDDEN. Owners and masters work every account here
// with no grant row, and no row can be created or deleted for them. They are
// listed with an "Always" chip and no toggle — if they appeared as ordinary
// grants an operator would try to revoke one, watch nothing change, and stop
// trusting the screen.
//
// What each row draws lives in components/location-settings/EmailAccountParts.
//
// (RETIRE-TICKETS.1 — the per-account "Move to Mail / Move to Email inbox"
// control lived here during the mig-575 surface A/B. The trial ended
// 2026-08-29: Mail is the only email surface, so there is nowhere to move an
// account to and the row, its chip and its confirm are gone.)

import { useCallback, useEffect, useState } from 'react'
import { ChevronDown, Plus } from 'lucide-react'
import { Button, Field, Loading, Tag } from '@/components/ui'
// MAILBOX-CONNECT.6 — the per-account IMAP connection panel. Its own file
// because this card was already 614 lines and the connect flow is a form, a
// live login check, three states and two required disclosures.
import MailboxConnectionSection from './MailboxConnectionSection'
import { MAILBOX_LABEL_MAX, mailboxInputIssues } from '@/lib/email-mailbox-admin'
import { EMAIL_MAILBOX_QUOTA_BYTES, formatBytes } from '@/lib/email-attachment-quota'
import FormSection from '../FormSection'
import NoteStrip from '../NoteStrip'
import { useAsk } from '../use-ask'
import { INPUT, TEXT_LINK } from '../field-classes'
import { FULL, HINT, NOTE_BOX, ON_CARD, TOUCH } from '../staff-form/parts'
import { LoadFailed, Problem } from '../location-settings/parts'
import { AccessList, ReachabilityNotice, StorageRow } from '../location-settings/EmailAccountParts'

export default function EmailMailboxesCard({ locationId }) {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  // The accounts could not be read: nothing below them is drawn, so "no
  // accounts yet" is never said about a list nobody saw.
  const [loadFailed, setLoadFailed] = useState(null) // null, or { reason }
  const [ask, askDialog] = useAsk()
  const [mailboxes, setMailboxes] = useState([])
  const [busy, setBusy] = useState(null)
  const [openAccess, setOpenAccess] = useState(null)

  // Storage (EMAIL-ATTACH.1). Loaded alongside the accounts but kept in its
  // own state so a storage fault never blanks the account list — managing
  // addresses has to keep working when the quota view does not.
  const [storage, setStorage] = useState(null)
  const [storageFailed, setStorageFailed] = useState(null) // null, or { reason }
  const [storageError, setStorageError] = useState(null)
  const [storageNote, setStorageNote] = useState(null)

  // Add form
  const [address, setAddress] = useState('')
  const [label, setLabel] = useState('')
  const [makeDefault, setMakeDefault] = useState(false)
  const [adding, setAdding] = useState(false)
  const [addError, setAddError] = useState(null)

  // Rename
  const [editingId, setEditingId] = useState(null)
  const [editLabel, setEditLabel] = useState('')

  const load = useCallback(async () => {
    setError(null)
    try {
      const res = await fetch(`/api/locations/${locationId}/email/mailboxes`)
      const j = await res.json()
      if (!res.ok || !j.success) {
        setLoadFailed({ reason: j.error || null })
      } else {
        setLoadFailed(null)
        setMailboxes(j.data.mailboxes || [])
      }
    } catch {
      setLoadFailed({ reason: null })
    } finally {
      setLoading(false)
    }
  }, [locationId])

  const loadStorage = useCallback(async () => {
    setStorageError(null)
    try {
      const res = await fetch(`/api/locations/${locationId}/email/storage`)
      const j = await res.json()
      if (!res.ok || !j.success) {
        // Said out loud rather than rendered as an empty bar: "0 of 5 GB" on a
        // failed read is the reassuring wrong answer on the one screen an
        // operator opens to find out whether there is room.
        setStorageFailed({ reason: j.error || null })
        setStorage(null)
      } else {
        setStorageFailed(null)
        setStorage(j.data)
      }
    } catch {
      setStorageFailed({ reason: null })
      setStorage(null)
    }
  }, [locationId])

  useEffect(() => { load() }, [load])
  useEffect(() => { loadStorage() }, [loadStorage])

  // Client-side mirror of the DB's own CHECKs, from the same pure module the
  // route uses — so the message is identical whichever side catches it.
  const draftIssues = mailboxInputIssues({ address, label })
  const draftTouched = address.trim() !== '' || label.trim() !== ''

  async function send(url, method, body) {
    try {
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      return await res.json().catch(() => ({ success: false, error: `HTTP ${res.status}` }))
    } catch {
      return { success: false, error: 'No answer came back, so this may or may not have gone through. Check your connection and reload the page to see.' }
    }
  }

  async function handleAdd(e) {
    e.preventDefault()
    setAddError(null)
    if (draftIssues.length > 0) { setAddError(draftIssues[0]); return }
    setAdding(true)
    const j = await send(`/api/locations/${locationId}/email/mailboxes`, 'POST', {
      address, label, is_default: makeDefault,
    })
    setAdding(false)
    if (!j.success) { setAddError(j.error || 'Could not add that account.'); return }
    setAddress(''); setLabel(''); setMakeDefault(false)
    await load()
  }

  async function patchMailbox(mailboxId, patch, key) {
    setBusy(`${mailboxId}:${key}`)
    setError(null)
    const j = await send(`/api/locations/${locationId}/email/mailboxes/${mailboxId}`, 'PATCH', patch)
    setBusy(null)
    if (!j.success) { setError(j.error || 'Could not save that change.'); return false }
    await load()
    return true
  }

  // Attachments are a member's correspondence and the bytes do not come back,
  // so this asks before it acts.
  async function prune(row) {
    const name = row.mailbox_id ? (row.label || row.address) : 'the unfiled attachments'
    if (!(await ask({
      title: `Delete old attachments for ${name}?`,
      body: (
        <>
          This permanently deletes attachments on solved and closed conversations older than a year. The messages and the
          file names stay on the conversations. The files themselves cannot be recovered.
        </>
      ),
      confirmLabel: 'Delete the attachments',
      danger: true,
    }))) return

    setBusy(`storage:${row.mailbox_id || 'unfiled'}`)
    setStorageError(null)
    setStorageNote(null)
    const j = await send(`/api/locations/${locationId}/email/storage`, 'POST', {
      action: 'prune',
      mailbox_id: row.mailbox_id,
      older_than_days: 365,
    })
    setBusy(null)
    if (!j.success) { setStorageError(j.error || 'Could not free up space.'); return }

    const freed = formatBytes(j.data.bytes_freed)
    setStorageNote(
      j.data.pruned === 0
        ? 'Nothing to remove: every attachment here is either recent or on a conversation that is still open.'
        : `Removed ${j.data.pruned} attachment${j.data.pruned === 1 ? '' : 's'}, freeing ${freed}.` +
          (j.data.remaining > 0 ? ' There is more to clear, so run it again.' : '')
    )
    await loadStorage()
  }

  async function recalculate() {
    setBusy('storage:recalc')
    setStorageError(null)
    setStorageNote(null)
    const j = await send(`/api/locations/${locationId}/email/storage`, 'POST', { action: 'recalculate' })
    setBusy(null)
    if (!j.success) { setStorageError(j.error || 'Could not recalculate.'); return }
    setStorageNote('Recalculated from the stored files.')
    await loadStorage()
  }

  async function setAccess(mailboxId, profileId, granted) {
    setBusy(`${mailboxId}:${profileId}`)
    setError(null)
    const j = await send(
      `/api/locations/${locationId}/email/mailboxes/${mailboxId}/access`,
      'PUT',
      { profile_id: profileId, granted }
    )
    setBusy(null)
    if (!j.success) { setError(j.error || 'Could not change access.'); return }
    await load()
  }

  if (loading || loadFailed) {
    return (
      <FormSection title="Email accounts">
        {loading
          ? <Loading inline size="sm" label="Loading accounts…" className="text-un1t-subtle" />
          : <LoadFailed what="this studio’s email accounts" onRetry={load} reason={loadFailed.reason} />}
      </FormSection>
    )
  }

  return (
    <div className="space-y-6">
      <FormSection
        title="Email accounts"
        hint={(
          <>
            Each account is an address this studio receives mail at. Everything sent to one lands in
            its own account filter in <a href="/communications/mail" className={TEXT_LINK}>Mail</a>, and
            replies go back out from the same address. The <strong>default</strong> account is the
            one stamped as Reply-To on campaign and marketing sends. An address can belong to only one
            account across the whole estate, because inbound mail has to route somewhere unambiguous.
          </>
        )}
      >
        {error && <NoteStrip>{error}</NoteStrip>}

        {mailboxes.length === 0 ? (
          <p className={HINT}>
            This studio has no email accounts yet. Add one below. Until then, nothing routes into
            Mail for this studio.
          </p>
        ) : (
          <ul className="divide-y divide-un1t-border border-t border-un1t-border">
            {mailboxes.map((m) => {
              const isOpen = openAccess === m.id
              const readers = (m.access || []).filter(a => a.access !== 'none').length
              return (
                <li key={m.id} className="space-y-3 pt-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-[1_1_14rem]">
                      {editingId === m.id ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={editLabel}
                            maxLength={MAILBOX_LABEL_MAX}
                            onChange={(e) => setEditLabel(e.target.value)}
                            aria-label={`Label for ${m.address}`}
                            className={`${INPUT} w-48`}
                          />
                          <Button
                            type="button"
                            size="sm"
                            className={TOUCH}
                            loading={busy === `${m.id}:label`}
                            onClick={async () => {
                              const ok = await patchMailbox(m.id, { label: editLabel }, 'label')
                              if (ok) setEditingId(null)
                            }}
                          >
                            Save
                          </Button>
                          <Button type="button" size="sm" variant="secondary" className={ON_CARD} onClick={() => setEditingId(null)}>
                            Cancel
                          </Button>
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="break-words text-base font-semibold text-un1t-text">{m.label}</h3>
                          {m.is_default && <Tag tone="plum">Default</Tag>}
                          {!m.active && <Tag tone="apricot">Deactivated</Tag>}
                          {/* Next to Default on purpose. "Default" and "Cannot
                              receive" on the same line is the sentence an owner
                              needs to read in one glance — it is the pairing,
                              not either tag, that is the problem. */}
                          {m.reachability?.notice?.chip && <Tag tone="rose">{m.reachability.notice.chip}</Tag>}
                        </div>
                      )}
                      <p className={`mt-1 break-all ${HINT}`}>{m.address}</p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {editingId !== m.id && (
                        <Button
                          type="button" size="sm" variant="secondary" className={ON_CARD}
                          onClick={() => { setEditingId(m.id); setEditLabel(m.label) }}
                        >
                          Rename
                        </Button>
                      )}
                      {m.active && !m.is_default && (
                        <Button
                          type="button" size="sm" variant="secondary" className={ON_CARD}
                          loading={busy === `${m.id}:default`}
                          onClick={() => patchMailbox(m.id, { is_default: true }, 'default')}
                        >
                          Make default
                        </Button>
                      )}
                      <Button
                        type="button" size="sm" variant="secondary" className={ON_CARD}
                        loading={busy === `${m.id}:active`}
                        onClick={() => patchMailbox(m.id, { active: !m.active }, 'active')}
                      >
                        {m.active ? 'Deactivate' : 'Reactivate'}
                      </Button>
                    </div>
                  </div>

                  <ReachabilityNotice notice={m.reachability?.notice} />

                  {!m.active && (
                    <p className={HINT}>
                      Deactivated: mail sent here no longer routes anywhere and the tab is hidden from
                      everyone, owners included. The account and its conversation history are kept, so
                      reactivating restores them exactly.
                    </p>
                  )}

                  <div>
                    <div className="border-t border-un1t-border">
                      <button
                        type="button"
                        onClick={() => setOpenAccess(isOpen ? null : m.id)}
                        aria-expanded={isOpen}
                        className="flex min-h-[44px] w-full items-center gap-2 py-2 text-left text-sm font-medium text-un1t-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-un1t-accent"
                      >
                        <span>Who can work this inbox</span>
                        <span className="font-normal text-un1t-subtle">({readers})</span>
                        <ChevronDown size={16} className={`ml-auto shrink-0 text-un1t-subtle transition-transform ${isOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
                      </button>
                      {isOpen && (
                        <div className="pb-4">
                          <AccessList
                            people={m.access || []}
                            busyId={busy?.startsWith(`${m.id}:`) ? busy.slice(m.id.length + 1) : null}
                            onChange={(profileId, granted) => setAccess(m.id, profileId, granted)}
                          />
                        </div>
                      )}
                    </div>

                    {/* MAILBOX-CONNECT.6 — how mail REACHES this account. Rendered
                        for deactivated accounts too: an operator must always be
                        able to disconnect a stored login, and hiding the panel
                        would strand the credential. `onChanged` reloads the list so
                        the state tag, which reads off mailbox.ingress, is right
                        immediately after a connect or a disconnect. */}
                    <MailboxConnectionSection
                      locationId={locationId}
                      mailbox={m}
                      reachability={m.reachability}
                      onChanged={load}
                    />
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </FormSection>

      <FormSection title="Add an account">
        <form onSubmit={handleAdd} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="mailbox-address" label="Address">
              {(control) => (
                <input
                  {...control} type="email" value={address} onChange={(e) => setAddress(e.target.value)}
                  placeholder="sales@yourgym.com" className={FULL}
                />
              )}
            </Field>
            <Field id="mailbox-label" label="Label" hint={`Names the tab staff click. Up to ${MAILBOX_LABEL_MAX} characters.`}>
              {(control) => (
                <input
                  {...control} type="text" value={label} maxLength={MAILBOX_LABEL_MAX} onChange={(e) => setLabel(e.target.value)}
                  placeholder="Sales" className={FULL}
                />
              )}
            </Field>
          </div>

          <label className="flex min-h-[44px] cursor-pointer items-center gap-3 text-sm text-un1t-text md:min-h-0">
            <input
              type="checkbox"
              checked={makeDefault}
              onChange={(e) => setMakeDefault(e.target.checked)}
              className="h-5 w-5 shrink-0 accent-un1t-accent"
            />
            <span>
              Make this the studio&apos;s default account
              {mailboxes.some(m => m.is_default) && (
                <span className="text-un1t-subtle"> (the current default moves off automatically)</span>
              )}
            </span>
          </label>

          {draftTouched && draftIssues.length > 0 && <Problem>{draftIssues[0]}</Problem>}
          {addError && <NoteStrip>{addError}</NoteStrip>}

          <Button type="submit" icon={Plus} className={TOUCH} loading={adding} disabled={draftIssues.length > 0}>
            Add account
          </Button>
        </form>
      </FormSection>

      {/* EMAIL-ATTACH.1 — storage, on the same screen as the accounts because
          "how full is accounts@" is a question about an account, and a separate
          page is a page nobody opens until the mailbox has already stopped
          keeping files. */}
      <FormSection
        title="Attachment storage"
        hint={(
          <>
            Files members send are kept in a private store, {formatBytes(storage?.quota_bytes || EMAIL_MAILBOX_QUOTA_BYTES)} per
            account. <strong>Email is never rejected</strong>: if an account fills up the message still
            arrives in full, and the attachment is listed on the conversation as &ldquo;not stored&rdquo; so you
            can ask for a resend.
          </>
        )}
      >
        {storageError && <NoteStrip>{storageError}</NoteStrip>}
        {storageNote && <p role="status" className={NOTE_BOX}>{storageNote}</p>}
        {storageFailed && <LoadFailed what="the storage figures" onRetry={loadStorage} reason={storageFailed.reason} />}
        {!storage && !storageFailed && <Loading inline size="sm" label="Loading storage…" className="text-un1t-subtle" />}

        {storage && (
          <>
            {storage.mailboxes.length === 0 && <p className={HINT}>No accounts yet, so nothing is stored.</p>}
            <ul className="divide-y divide-un1t-border border-y border-un1t-border empty:hidden">
              {storage.mailboxes.map(row => (
                <StorageRow
                  key={row.mailbox_id}
                  row={row}
                  onPrune={prune}
                  busy={busy === `storage:${row.mailbox_id}`}
                />
              ))}
              {storage.unfiled && (
                <StorageRow
                  row={storage.unfiled}
                  onPrune={prune}
                  busy={busy === 'storage:unfiled'}
                />
              )}
            </ul>

            {storage.unfiled && (
              <p className={HINT}>
                &ldquo;Unfiled&rdquo; holds files from accounts that no longer exist. Their conversations are
                kept, so the files are still charged to this studio until you clear them.
              </p>
            )}

            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <Button
                type="button" size="sm" variant="secondary" className={ON_CARD}
                loading={busy === 'storage:recalc'} onClick={recalculate}
              >
                Recalculate
              </Button>
              <span className={`min-w-0 flex-[1_1_16rem] ${HINT}`}>
                Re-counts these figures from the files themselves. Worth doing if a number looks wrong.
              </span>
            </div>
          </>
        )}
      </FormSection>
      {askDialog}
    </div>
  )
}
