'use client'

import { useState } from 'react'
import { Plus, Trash2, Copy, Ban, ArrowRightCircle } from 'lucide-react'
import { Button, Tag } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import { useAsk } from '@/components/use-ask'
import AnswerList from '@/components/AnswerList'
import MoveEntryDialog from '@/components/MoveEntryDialog'
import { MemberRow, AddMemberRow } from './TeamMembers'
import { actorOf, settledNote, leadOf, money, waveTimeText } from './entry-format'

// Row buttons are a finger tall on a phone.
const TAP = 'max-md:h-11'

export default function TeamCard({ registration, placedIntoName = null, waves, onChanged, onError, onNotice, canCancel = false, canMove = false, currency = 'EUR', customerOrigin = '' }) {
  const team = registration.teams
  const wave = registration.wave
  // FINDTEAM.6 — a placed solo's entry is history: a chip, and no actions.
  const isPlaced = registration.status === 'placed'
  const members = (team?.team_members || []).slice().sort((a, b) =>
    (a.role === 'captain' ? 0 : 1) - (b.role === 'captain' ? 0 : 1)
  )
  const [showAddMember, setShowAddMember] = useState(false)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [moving, setMoving] = useState(false)
  const [ask, askDialog] = useAsk()

  async function moveWave(newWaveId) {
    if (newWaveId === registration.wave_id) return
    setBusy(true)
    try {
      const r = await fetch(`/api/event-registrations/${registration.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ wave_id: newWaveId }),
      })
      const j = await r.json()
      if (!r.ok || j.success === false) onError(j.message || j.error || `Move failed`)
      else onChanged()
    } catch (e) {
      onError(e.message || 'Network error')
    } finally {
      setBusy(false)
    }
  }

  async function copyPaymentLink() {
    // Link to our own /event-pay page (embedded checkout for either
    // provider) rather than a provider-hosted URL — Stripe Connect events
    // have no hosted URL. W1.L3b — this is a CUSTOMER link the operator
    // pastes on, so it is minted on the event's tenant host (customerOrigin,
    // resolved by the server page), never the CRM host the operator is on.
    // The CRM origin is only the fallback when the page could not resolve one.
    const paymentId = registration.payment?.id
    const origin = customerOrigin || window.location.origin
    const url = paymentId ? `${origin}/event-pay/${paymentId}` : null
    if (!url) { onError('No payment link available for this team yet.'); return }
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      onError(`Couldn't copy automatically. Link: ${url}`)
    }
  }

  // AGENT-EVENTS.3 follow-up — soft-cancel: frees the spot and keeps
  // the registration + payment history (vs Remove, which deletes the
  // row). It never touches money: a refund is made from Orders.
  async function cancelRegistration() {
    if (!(await ask({
      title: `Cancel team "${team?.name}"'s entry?`,
      body: 'The spot is freed but the registration and any payment record are kept. This does not refund them. A refund is made from Orders.',
      confirmLabel: 'Cancel the entry',
      cancelLabel: 'Keep the entry',
      danger: true,
    }))) return
    setBusy(true)
    try {
      const r = await fetch(`/api/registrations/${registration.id}/cancel`, { method: 'POST' })
      const j = await r.json()
      if (!r.ok || j.success === false) onError(j.error || 'Cancel failed')
      else onChanged()
    } catch (e) {
      onError(e.message || 'Network error')
    } finally {
      setBusy(false)
    }
  }

  // EVENT-MOVE.3 — record that the move's price difference was collected
  // (a payment link, cash, …) or waived. Records a decision, never moves
  // money; only SQL can undo it, so ask first, like Cancel entry.
  async function settleGap(how) {
    const move = registration.last_move
    if (!move?.id) return
    if (!(await ask({ title: `Mark the ${money(move.price_gap_cents, currency)} difference as ${how}?`, confirmLabel: `Mark as ${how}` }))) return
    setBusy(true)
    try {
      const r = await fetch(`/api/event-registrations/${registration.id}/moves/${move.id}/settle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ how }),
      })
      const j = await r.json()
      if (!r.ok || j.success === false) onError(j.message || j.error || 'Could not save the difference')
      else {
        // Someone settled it first, the other way: say so rather than let
        // the reload quietly show an answer that is not the one clicked.
        const stood = j.data?.unchanged ? j.data.move : null
        if (stood?.gap_settled_how && stood.gap_settled_how !== how) {
          onNotice(`Already marked ${stood.gap_settled_how} by ${(typeof stood.gap_settled_by_name === 'string' && stood.gap_settled_by_name.trim()) || 'staff'}.`)
        }
        onChanged()
      }
    } catch (e) {
      onError(e.message || 'Network error')
    } finally {
      setBusy(false)
    }
  }

  // EVENT-MOVE.5 — email the customer a link to pay the difference (the
  // route reuses a pending one), and copy it so staff hold it either way.
  // Paying it marks the difference collected on its own.
  async function sendGapLink() {
    const move = registration.last_move
    if (!move?.id) return
    const lead = leadOf(registration)
    if (!(await ask({ title: `Send ${lead} a payment link for ${money(move.price_gap_cents, currency)}?`, confirmLabel: 'Send the link' }))) return
    setBusy(true)
    try {
      const r = await fetch(`/api/event-registrations/${registration.id}/moves/${move.id}/gap-link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: true }),
      })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        onError(j.message || j.error || 'Could not create the payment link')
        // Settled meanwhile: reload so the chip clears.
        if (j.error === 'already_settled') onChanged()
        return
      }
      const url = j.data?.url || ''
      let copiedLink = false
      if (url) {
        try { await navigator.clipboard.writeText(url); copiedLink = true } catch { copiedLink = false }
      }
      if (j.data?.emailed) onNotice(`Payment link sent to ${lead}`)
      else if (copiedLink) onNotice('Payment link copied; the email could not be sent')
      else onNotice(`The email could not be sent. Payment link: ${url}`)
    } catch (e) {
      onError(e.message || 'Network error')
    } finally {
      setBusy(false)
    }
  }

  async function removeRegistration() {
    if (!(await ask({
      title: `Remove team "${team?.name}" from this race?`,
      body: 'This deletes the registration. To free the place and keep the record, use Cancel entry.',
      confirmLabel: 'Remove the team',
      cancelLabel: 'Keep the team',
      danger: true,
    }))) return
    setBusy(true)
    try {
      const r = await fetch(`/api/event-registrations/${registration.id}`, { method: 'DELETE' })
      const j = await r.json()
      if (!r.ok || j.success === false) onError(j.error || `Remove failed`)
      else onChanged()
    } catch (e) {
      onError(e.message || 'Network error')
    } finally {
      setBusy(false)
    }
  }

  const move = registration.last_move
  const movedText = move && (move.time_change ? 'Time changed' : `Moved from ${move.from_event?.name || 'another event'}`)

  return (
    <article className="py-4">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <h3 className="min-w-0 break-words text-base font-semibold text-un1t-text">{team?.name || '(no team)'}</h3>
        <StatusTag status={registration.status} lapsed={registration.lapsed === true} />
        {isPlaced && <Tag tone="plum">{placedIntoName ? `Placed → team ${placedIntoName}` : 'Placed'}</Tag>}
        {registration.team_composition === 'all_members' && <Tag tone="mint">Members</Tag>}
        {/* SAMETIME.1 — a change of time stays on this event. */}
        {move && (
          <Tag
            tone="plum"
            title={`${movedText} by ${actorOf(move)} on ${new Date(move.created_at).toLocaleDateString('en-IE')}${move.forced ? ' (wave was full)' : ''}${settledNote(move)}`}
          >
            {movedText}
          </Tag>
        )}
        {move && move.notified_at === null && (
          <Tag tone="apricot" title="The customer was not emailed about this move. Tell them yourself.">Not emailed</Tag>
        )}
      </div>

      {(team?.size || wave) && (
        <p className="mt-0.5 text-sm text-un1t-subtle">
          {[team?.size && `${team.size}-person`, wave && `Wave: ${waveTimeText(wave)}`].filter(Boolean).join(' · ')}
        </p>
      )}

      {move?.price_gap_cents > 0 && !move.gap_settled_at && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Tag tone="apricot">{money(move.price_gap_cents, currency)} difference outstanding</Tag>
          {/* Confirmed only: a cancelled or unpaid entry owes no difference (the routes refuse not_active). */}
          {canMove && registration.status === 'confirmed' && (
            <>
              <Button variant="secondary" size="sm" className={TAP} onClick={() => settleGap('collected')} disabled={busy} title="The customer has paid the difference (payment link, cash, …)">
                Collected
              </Button>
              <Button variant="secondary" size="sm" className={TAP} onClick={() => settleGap('waived')} disabled={busy} title="Let the difference go; the customer owes nothing more">
                Waived
              </Button>
              <Button variant="secondary" size="sm" className={TAP} onClick={sendGapLink} disabled={busy} title="Email the customer a link to pay the difference (the link is copied too). Paying it marks the difference collected.">
                Send payment link
              </Button>
            </>
          )}
        </div>
      )}

      {!isPlaced && (
        <div className="mt-3 space-y-1">
          {/* QUESTIONS.1 — the entry's answers. */}
          <AnswerList staff answers={registration.answers_display} className="text-un1t-subtle" />
          {members.map((m) => (
            <MemberRow key={m.id} member={m} onChanged={onChanged} onError={onError} />
          ))}
          {showAddMember && (
            <AddMemberRow
              teamId={team?.id}
              onAdded={() => { setShowAddMember(false); onChanged() }}
              onCancel={() => setShowAddMember(false)}
              onError={onError}
            />
          )}
        </div>
      )}

      {!isPlaced && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <select
            value={registration.wave_id || ''}
            onChange={(e) => moveWave(e.target.value)}
            disabled={busy}
            className={`${INPUT} max-md:w-full md:py-1 green:md:min-h-[36px]`}
            title="Move to a different wave"
          >
            {waves.map((w) => (
              <option key={w.id} value={w.id}>{waveTimeText(w)}</option>
            ))}
          </select>
          {!showAddMember && (
            <Button variant="secondary" size="sm" icon={Plus} className={TAP} onClick={() => setShowAddMember(true)}>Add member</Button>
          )}
          {registration.status === 'pending_payment' && registration.payment?.id && (
            <Button variant="secondary" size="sm" icon={Copy} className={TAP} onClick={copyPaymentLink} disabled={busy} title="Copy the payment link to send to the customer">
              {copied ? 'Copied!' : 'Payment link'}
            </Button>
          )}
          {/* Confirmed only: an unpaid entry's payment link is priced for this event (EVENT-MOVE.4). */}
          {canMove && registration.status === 'confirmed' && (
            <Button variant="secondary" size="sm" icon={ArrowRightCircle} className={TAP} onClick={() => setMoving(true)} disabled={busy} title="Move this entry to another event">
              Move to event
            </Button>
          )}
          {registration.status !== 'cancelled' && canCancel && (
            <Button
              variant="ghost"
              size="sm"
              icon={Ban}
              className={TAP}
              onClick={cancelRegistration}
              disabled={busy}
              title="Cancel this entry — frees the spot, keeps the registration and payment history. This does not refund them. A refund is made from Orders."
            >
              Cancel entry
            </Button>
          )}
          <Button variant="ghost" size="sm" icon={Trash2} className={TAP} onClick={removeRegistration} disabled={busy} title="Remove this team from the race entirely (deletes the registration)">
            Remove
          </Button>
        </div>
      )}

      {moving && !isPlaced && (
        <MoveEntryDialog
          open
          staff
          registration={registration}
          onClose={() => setMoving(false)}
          onMoved={() => { setMoving(false); onChanged() }}
          onNotice={onNotice}
        />
      )}
      {askDialog}
    </article>
  )
}

// ENTRYPOLICY.1 — `lapsed`: an unpaid entry past the event's hold (the teams
// route judges it, holdsPlace). Still pending_payment on the row; shown apart
// so staff can see it holds no place. Confirm by hand or delete as before.
const STATUS_TONE = { confirmed: 'mint', pending_payment: 'apricot', placed: 'plum', no_show: 'rose' }

function StatusTag({ status, lapsed = false }) {
  if (status === 'pending_payment' && lapsed) {
    return <Tag title="Unpaid past the event's hold: this entry no longer holds a place. Confirm it by hand or delete it.">Lapsed (unpaid)</Tag>
  }
  // inline-block, because ::first-letter does nothing on a flex box.
  return <Tag tone={STATUS_TONE[status]} className="!inline-block first-letter:uppercase">{status?.replaceAll('_', ' ')}</Tag>
}
