'use client'
// LinkedAccountsCard.jsx — PERSON-LINK.1
//
// Shows all linked accounts in a person_group and lets the operator
// make a contact primary or unlink it. When the contact isn't grouped
// (person === null) shows a slim "not linked" call-to-action.
//
// Props:
//   person      — aggregatePerson() payload or null
//   contactId   — id of the contact whose page we're on (string UUID)
//   locationId  — active location id (string UUID)
//
// Mutations call the link API:
//   POST   /api/contacts/{id}/link?action=set-primary  → make primary
//   DELETE /api/contacts/{id}/link                     → unlink
// On success: router.refresh() to reload server-side data.
// On failure: inline error per row (doesn't crash the card).
//
// Both changes are confirmed in the shared dialog first.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Link2 } from 'lucide-react'
import { Card, Button, ConfirmDialog, Tag } from '@/components/ui'
import { ROW, TOUCH } from '@/components/contact/profile-ui'
import { initials, accountStatusLabel, formatLastSeen } from '@/lib/person-view'
import { zoneForStudio } from '@/lib/record-time'
import dynamic from 'next/dynamic'

// Lazy-load the link modal so the contact page doesn't pay its
// search-input JS cost on initial render.
const LinkAccountModal = dynamic(() => import('./LinkAccountModal'), { ssr: false })

// Tag tone per account status; anything else is neutral. The words come from
// accountStatusLabel (src/lib/person-view.js).
const STATUS_TONES = {
  member: 'mint', credit_member: 'mint', classpass_payg: 'plum', trial: 'plum', tour: 'apricot', ex_member: 'neutral',
}

// ─── Row component ─────────────────────────────────────────────────────────

function AccountRow({ account, onSetPrimary, onUnlink, busy, error, canManage, zone }) {
  const { name, status, glofoxMemberId, isPrimary, attended30d, lastAttendedAt } = account
  const abbr = initials(name)
  const labelText = accountStatusLabel(status)
  const isBusy = busy?.contactId === account.contactId ? busy.action : null

  // Per-account activity summary: "6 visits/30d · last 12 Jun 2026"
  // Only render when there's at least one piece of activity data.
  const hasActivity = (attended30d > 0) || lastAttendedAt
  const activityLine = hasActivity
    ? [
        attended30d > 0 ? `${attended30d} visit${attended30d === 1 ? '' : 's'}/30d` : null,
        `last ${formatLastSeen(lastAttendedAt, zone)}`,
      ].filter(Boolean).join(' · ')
    : null

  return (
    // Row wraps: on a wide card the actions sit to the right of the
    // identity; in the narrow 280px contact rail they drop onto their
    // own line beneath it instead of crushing the meta text. The
    // identity keeps a min-width floor so it never collapses to a
    // single word-per-line column (the old bug).
    <div className={`flex flex-wrap items-start gap-x-3 gap-y-2 ${ROW}`}>
      {/* Avatar + identity — grows to fill, never shrinks below ~11rem */}
      <div className="flex items-start gap-3 min-w-[11rem] flex-1">
        {/* Avatar */}
        <div
          aria-hidden="true"
          className="grid h-9 w-9 flex-none place-items-center rounded-full bg-tone-mint text-xs font-semibold text-tone-mint-ink"
        >
          {abbr}
        </div>

        {/* Name + meta */}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="min-w-0 break-words text-sm font-medium text-un1t-text">{name || '—'}</span>
            {isPrimary && (
              <Tag>Primary</Tag>
            )}
            {status && (
              <Tag tone={STATUS_TONES[status] || 'neutral'}>{labelText}</Tag>
            )}
          </div>
          {glofoxMemberId && (
            <p className="mt-0.5 break-words text-sm text-un1t-subtle">Member #{glofoxMemberId}</p>
          )}
          {/* Per-account activity strip — shows which account carries the visits */}
          {activityLine && (
            <p className="mt-0.5 text-sm text-un1t-subtle">{activityLine}</p>
          )}
          {error && error.contactId === account.contactId && (
            <p role="alert" className="mt-0.5 text-sm text-un1t-danger">{error.message}</p>
          )}
        </div>
      </div>

      {/* Actions — right-aligned; wrap beneath the identity when the row is tight */}
      {canManage && (
      <div className="flex-none flex items-center gap-1 ml-auto">
        {!isPrimary && (
          <Button
            variant="ghost"
            size="sm"
            className={TOUCH}
            loading={isBusy === 'primary'}
            disabled={!!busy}
            onClick={() => onSetPrimary(account.contactId)}
          >
            Make primary
          </Button>
        )}
        <Button
          variant="ghost"
          size="sm"
          className={TOUCH}
          loading={isBusy === 'unlink'}
          disabled={!!busy}
          onClick={() => onUnlink(account.contactId, name)}
        >
          Unlink
        </Button>
      </div>
      )}
    </div>
  )
}

// ─── Main card ─────────────────────────────────────────────────────────────

// ROLEUI.2 — canManage is POST/DELETE /api/contacts/[id]/link's own rule
// (`contact_linking` at the contact's location; contactWorkGates.canLinkAccounts
// in src/lib/contact-page-gates.js). Without it the card only lists accounts.
// CONTACTDATES.1 — `zones` is location id → zone and `timezone` the contact's
// home studio zone: each account's "last" day is on its own studio's clock.
export default function LinkedAccountsCard({ person, contactId, locationId, canManage = false, zones = null, timezone = null }) {
  const router = useRouter()
  const [modalOpen, setModalOpen] = useState(false)
  // busy: { contactId, action } or null
  const [busy, setBusy] = useState(null)
  // error: { contactId, message } or null
  const [rowError, setRowError] = useState(null)
  // The change waiting for a yes: { action, contactId, label } or null.
  const [asking, setAsking] = useState(null)

  const accounts = person?.accounts || []
  const hasMultiple = accounts.length >= 2

  async function handleSetPrimary(targetContactId) {
    setBusy({ contactId: targetContactId, action: 'primary' })
    setRowError(null)
    try {
      const r = await fetch(`/api/contacts/${targetContactId}/link?action=set-primary`, {
        method: 'POST',
      })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setRowError({ contactId: targetContactId, message: j.error || `Failed (${r.status})` })
      } else {
        router.refresh()
      }
    } catch (e) {
      setRowError({ contactId: targetContactId, message: e?.message || 'Network error' })
    } finally {
      setBusy(null)
    }
  }

  async function handleUnlink(targetContactId) {
    setBusy({ contactId: targetContactId, action: 'unlink' })
    setRowError(null)
    try {
      const r = await fetch(`/api/contacts/${targetContactId}/link`, {
        method: 'DELETE',
      })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setRowError({ contactId: targetContactId, message: j.error || `Failed (${r.status})` })
      } else {
        router.refresh()
      }
    } catch (e) {
      setRowError({ contactId: targetContactId, message: e?.message || 'Network error' })
    } finally {
      setBusy(null)
    }
  }

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <>
      <Card title="Linked accounts">
        {hasMultiple ? (
          <div>
            {accounts.map((account) => (
              <AccountRow
                key={account.contactId}
                account={account}
                onSetPrimary={(id) => setAsking({ action: 'primary', contactId: id })}
                onUnlink={(id, name) => setAsking({ action: 'unlink', contactId: id, label: name || 'this account' })}
                busy={busy}
                error={rowError}
                canManage={canManage}
                zone={zoneForStudio(zones, account.locationId, timezone)}
              />
            ))}
          </div>
        ) : (
          <p className="text-sm text-un1t-subtle">
            This contact isn&apos;t linked to any other accounts.
            {canManage && <> Use &ldquo;Link a duplicate&rdquo; to group multiple Glofox or ClassPass accounts that belong to the same real person.</>}
          </p>
        )}
        {/* Under the list: beside the title it does not fit the narrow column. */}
        {canManage && (
          <Button
            variant="secondary"
            size="sm"
            className={`mt-3 ${TOUCH}`}
            icon={Link2}
            onClick={() => setModalOpen(true)}
          >
            {hasMultiple ? 'Link another' : 'Link a duplicate'}
          </Button>
        )}
      </Card>

      <ConfirmDialog
        open={asking !== null}
        title={asking?.action === 'unlink' ? `Unlink ${asking.label} from this person group?` : 'Make this the primary account?'}
        confirmLabel={asking?.action === 'unlink' ? 'Unlink account' : 'Make primary'}
        onClose={() => setAsking(null)}
        onConfirm={() => {
          const { action, contactId: id } = asking
          setAsking(null)
          if (action === 'unlink') handleUnlink(id)
          else handleSetPrimary(id)
        }}
      >
        {asking?.action === 'unlink'
          ? 'The account will become standalone again.'
          : 'The primary contact is the one used for outreach and de-duplication.'}
      </ConfirmDialog>

      {canManage && modalOpen && (
        <LinkAccountModal
          contactId={contactId}
          locationId={locationId}
          open={modalOpen}
          onClose={() => setModalOpen(false)}
        />
      )}
    </>
  )
}
