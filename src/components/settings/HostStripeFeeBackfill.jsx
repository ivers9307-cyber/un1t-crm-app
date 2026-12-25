'use client'

// FEEBACKFILL.1 — Stripe's processing fee for this host's event payments that
// completed before the fee was recorded (HOSTEARN.1). An organisation-admin
// job: preview first (asks Stripe, writes nothing), then store. Each press
// walks every page of POST /api/hosts/[id]/backfill-stripe-fees.

import { useState } from 'react'
import FormSection from '@/components/FormSection'
import NoteStrip from '@/components/NoteStrip'
import { useAsk } from '@/components/use-ask'
import { problem } from './host/requests'
import { ACTIONS, CardButton, Note } from './host/parts'

// A runaway guard: 100 payments a page, so this is 20,000 payments.
const MAX_PAGES = 200

const money = (cents) => `€${(Number(cents || 0) / 100).toFixed(2)}`

export async function runFeeBackfill(hostId, dry, fetchImpl = fetch) {
  const total = { dry, outstanding: 0, scanned: 0, readable: 0, written: 0, unreadable: 0, amount_total_cents: 0, fee_total_cents: 0, complete: false }
  let after = null
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const qs = new URLSearchParams({ dry: dry ? '1' : '0' })
    if (after) qs.set('after', after)
    const res = await fetchImpl(`/api/hosts/${hostId}/backfill-stripe-fees?${qs}`, { method: 'POST' })
    const json = await res.json().catch(() => ({}))
    if (!res.ok || !json.success) throw new Error(json.error || 'The fee backfill failed.')
    const d = json.data
    if (page === 0) total.outstanding = d.outstanding
    for (const k of ['scanned', 'readable', 'written', 'unreadable', 'amount_total_cents', 'fee_total_cents']) total[k] += d[k] || 0
    if (d.done) { total.complete = true; break }
    // A page that moved nowhere would loop for ever: stop and say so.
    if (!d.next_after || d.next_after === after) break
    after = d.next_after
  }
  return total
}

export default function HostStripeFeeBackfill({ hostId }) {
  const [state, setState] = useState({ running: false, result: null, error: null })
  const [ask, askDialog] = useAsk()

  async function go(dry) {
    if (state.running) return
    if (!dry && !(await ask({
      title: "Store Stripe's processing fee on every payment listed in the preview?",
      body: 'No money moves. Only payments with no fee stored are filled in.',
      confirmLabel: 'Store fees',
    }))) return
    setState((prev) => ({ ...prev, running: true, error: null }))
    try {
      setState({ running: false, result: await runFeeBackfill(hostId, dry), error: null })
    } catch (e) {
      setState((prev) => ({ ...prev, running: false, error: problem(e, 'Preview again to see what is left. A fee already stored is never changed.') }))
    }
  }

  const r = state.result
  return (
    <FormSection title="Stripe processing fees">
      <Note>
        Fill in what Stripe charged for payments that completed before the fee was recorded, so the host&apos;s earnings show a true net. Each figure is read from Stripe, never estimated. Preview first; the live run only fills payments with no fee stored.
      </Note>
      <div className={ACTIONS}>
        <CardButton type="button" loading={state.running} onClick={() => go(true)}>Preview fee backfill</CardButton>
        {r && r.dry && r.readable > 0 && (
          <CardButton type="button" loading={state.running} onClick={() => go(false)}>Store fees</CardButton>
        )}
      </div>
      {r && (
        <Note>
          {r.outstanding} without a fee · checked {r.scanned} · Stripe answered for {r.readable} · no answer for {r.unreadable} ·
          {' '}fees {money(r.fee_total_cents)} on {money(r.amount_total_cents)} taken
          {r.dry ? ' (preview, nothing stored)' : ` · stored ${r.written}`}
          {r.complete ? '' : ' · stopped early, press again'}
        </Note>
      )}
      {state.error && <NoteStrip>{state.error}</NoteStrip>}
      {askDialog}
    </FormSection>
  )
}
