// EVENT-WAITLIST.1 — the waitlist offer round (mig 713), every 10 minutes.
//
// For every event with people waiting: rows of a past event expire; an event
// that is published, open for registration and has room in any time offers
// everyone not offered in the last 24 h at once (email always, WhatsApp when
// the location has an APPROVED offer template: the one it picked for the
// 'event_waitlist_offer' purpose, else one named `event_waitlist_offer`). The first to
// complete a booking gets the place: the register route is the arbiter.
// src/lib/event-waitlist.js runWaitlistOffers.
//
// Stamps its heartbeat on every completed run (a run with nothing to offer is
// healthy). Per-row send failures are counts in the outcome, never a missed
// stamp; only a run that could not read the list throws, returns 500 and
// leaves the row to go stale.
//
// OPENSOON.1 — the same tick then tells the people who asked to hear when an
// event's booking opens (src/lib/event-open-notices.js runOpenNotices, mig
// 921): one email each, once, claimed row by row, at most 150 a run and 120 s.
// It runs AFTER the offer round and can never fail it: the offers' answer,
// their outcome and their heartbeat stamp are what they were before this step
// existed. Its counts ride beside them as `open_notices`; when the step throws
// that field is { error: 'failed' } and the failure is a logError (the error
// log is where it is seen: this heartbeat belongs to the offers). With no
// table (code live before mig 921) it does nothing: { table_missing: true }.
import { runWaitlistOffers } from '@/lib/event-waitlist'
import { runOpenNotices } from '@/lib/event-open-notices'
import { defineCron } from '@/lib/define-cron'
import { logError } from '@/lib/log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

export const GET = defineCron({ heartbeat: 'event-waitlist-offers' }, async ({ db }) => {
  const offers = await runWaitlistOffers(db)
  let openNotices
  try {
    openNotices = await runOpenNotices(db)
  } catch (err) {
    logError('event-open-notices', 'the booking-opens notices step failed; the waitlist offers are unaffected', { err })
    openNotices = { error: 'failed' }
  }
  const data = { ...offers, open_notices: openNotices }
  return { body: { data }, outcome: data }
})
