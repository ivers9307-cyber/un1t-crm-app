'use client'
// REPLACE.1b — the block dialog's "Offer to team" control. The rule is
// shared/offer-to-team.js (the same one the phone and the route use); the
// route has the last word on "started" (studio clock). Three states: a button
// when the shared rule allows an offer, the open offer's state + Withdraw,
// or nothing.
import { Megaphone } from 'lucide-react'
import { Button } from '@/components/ui'
import { offerRefusal, offerStateLabel } from '@shared/offer-to-team'
import { TOUCH } from './rota-styles'

export default function OfferToTeamControl({ block, offer = null, todayIso, busy = false, onOffer, onWithdraw }) {
  if (offer) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-tone-plum px-4 py-2.5">
        <span className="inline-flex min-w-0 items-center gap-2 text-sm font-medium text-tone-plum-ink">
          <Megaphone size={16} aria-hidden="true" className="shrink-0" />
          <span className="break-words">{offerStateLabel(offer)}</span>
        </span>
        <Button variant="secondary" size="sm" className={TOUCH} onClick={onWithdraw} disabled={busy}>Withdraw offer</Button>
      </div>
    )
  }
  if (offerRefusal(block, { todayIso })) return null
  return (
    <Button variant="secondary" size="sm" className={TOUCH} icon={Megaphone} onClick={onOffer} disabled={busy}>Offer to team</Button>
  )
}
