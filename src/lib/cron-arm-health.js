// HEARTBEAT.1 — heartbeat rows for the cron ARMS that ride another cron's
// schedule, and when an arm's run is clean enough to stamp its own row.
//
// WHY. An arm that shares a parent cron shares its heartbeat row, and that row
// is stamped whatever the arm did. /api/cron/health-check reads only
// cron_health.is_stale (mig 053), never last_outcome, so an arm that throws on
// every run pages nobody: its failure is a field in a response nobody keeps.
// SWAPHB.1 (mig 623) fixed that for the swap cover arm of checklist-sweep; this
// does the same for:
//
//   'shift-reminders' — runShiftReminders (src/lib/shift-reminders.js), the
//                       shift arm of the */5 send-push-reminders cron.
//   'roster-runway'   — runRosterRunwayAlerts (src/lib/roster-runway-notify.js),
//                       the first arm of the hourly contract-reminders cron, on
//                       its own daily slot (DAILY_SLOTS['roster-runway']: 08:00
//                       UTC for Europe/Dublin, 08:00 local elsewhere). Stamped
//                       only on a tick that took one of its slots, so the row
//                       keeps its daily clock.
//   'shift-time-changes' — runShiftTimeChangeNotices (src/lib/block-edit-notify.js,
//                       BLOCKEDIT.1), the time-change notice arm of send-push-reminders.
//   'replace-notices' — runReplaceNotices (src/lib/shift-replace-notify.js,
//                       REPLACE.1a), the held replace-notice arm of the */5
//                       send-push-reminders cron.
//   'qualification-digest' — runQualificationDigest (src/lib/qualification-digest.js,
//                       QUALS.1), the second arm of contract-reminders, on its
//                       own daily slot (DAILY_SLOTS['qualification-digest']) at
//                       each organisation's anchor studio; daily clock, as above.
//
// Seeding (stampHeartbeat is UPDATE-only): 'shift-reminders' and
// 'roster-runway' by mig 633, 'shift-time-changes' by mig 639,
// 'replace-notices' by mig 640, 'qualification-digest' by mig 635. Each
// row's upsert is (re-)run RIGHT AFTER the deploy that stamps it: a row
// seeded before that code is live goes stale after interval + grace.
//
// REPLACE.1b adds a fifth:
//
//   'shift-offer-sweep' — runShiftOfferSweep (src/lib/shift-offer-server.js),
//                       the "Offer to team" arm of the */5 send-push-reminders
//                       cron. Seeded by mig 642, applied RIGHT AFTER the deploy.
//
// TRIALDONE.7 adds a sixth, the first on the */15 agent-followups cron:
//
//   'trial-done-outreach' — runTrialDoneOutreach (src/lib/agent/trial-done-runner.js),
//                       the trial-finisher opener and follow-up arm. Seeded by
//                       mig 757, applied RIGHT AFTER the deploy.
//
// UN1TWELCOME.5 adds a seventh, on the */15 un1t-online-sync cron:
//
//   'un1t-welcome-sweep' — sweepUn1tWelcomes (src/lib/un1t-online-welcome.js),
//                       the welcome-email enrolment arm. Stamped by the route
//                       only when every studio's sweep finished clean. Seeded
//                       by mig 791, applied RIGHT AFTER the deploy.
//
// PAIDTRIALTRIGGER.1 adds an eighth, on the same */15 un1t-online-sync cron:
//
//   'un1t-paid-trial-purchase-sweep' — sweepPaidTrialPurchases
//                       (src/lib/un1t-paid-trial-purchases.js), the €39
//                       purchase enrolment arm. Same stamp rule as the welcome
//                       sweep, independent of it. Seeded by mig 805, applied
//                       RIGHT AFTER the deploy.
//
// BLACKFRIDAY.6 adds another, on the */2 process-trial-purchases cron
// (BLACKFRIDAY.9f moved it off un1t-online-sync, whose write fence its
// set-password step broke):
//
//   'un1t-offer-purchase-sweep' — sweepUn1tOfferPurchases
//                       (src/lib/un1t-offer-purchases.js), the Black Friday
//                       offer purchase arm (records off-page un1t.online sales,
//                       settles page rows, expires stale ones), run last for
//                       every un1t.online studio. Stamped by the route only
//                       when the studio list was read and every studio's sweep
//                       returned ok. Seeded by mig 828, applied RIGHT AFTER
//                       the deploy.
//
// STAFFPAYLINK.1 adds another, on the */2 process-trial-purchases cron:
//
//   'staff-payment-link-sweep' — sweepStaffPaymentLinks
//                       (src/lib/staff-payment-link-sweep.js), the staff
//                       payment link arm (settles staff_payment_links rows to
//                       paid off the un1t_transactions mirror, runs the
//                       set-password step for each, expires stale live
//                       links), run for every un1t.online studio. Stamped by
//                       the route only when the studio list was read and
//                       every studio's sweep returned ok. Seeded by mig 842,
//                       applied RIGHT AFTER the deploy.
//
// STILL39SEQ.1 adds a ninth, on the */2 process-trial-purchases cron:
//
//   'trial-checkout-purchase-sweep' — sweepCheckoutTrialPurchases
//                       (src/lib/trial-checkout-purchase-sweep.js), the
//                       checkout (Glofox studio) €39 purchase enrolment arm.
//                       Stamped only when the sweep returned ok, after the
//                       parent's stamp. Seeded by mig 806, applied RIGHT AFTER
//                       the deploy.
//
// HOSTSTATS.1 adds a tenth, on the daily purge-webhook-payloads cron:
//
//   'purge-event-page-views' — runEventPageViewsPurgeArm
//                       (src/lib/event-page-views-purge.js), the 180-day
//                       retention arm for event_page_views. Stamps its own
//                       row only when its run returned ok (an idle run is
//                       clean); the parent never reads its result for its
//                       own stamp. Seeded by mig 822, applied RIGHT AFTER
//                       the deploy.
//
// HOSTPAGE.2 adds an eleventh, on the hourly event-reminders cron:
//
//   'event-rating-requests' — runRatingRequests (src/lib/event-rating-requests.js),
//                       the "How was <event>?" arm, on its own daily slot
//                       (DAILY_SLOTS['event-rating-requests'], 09:00 on each
//                       studio's clock, riding event-reminders). Stamped only
//                       on a tick that took one of ITS slots and returned an
//                       outcome with no read or claim fault. Seeded by mig
//                       824, applied RIGHT AFTER the deploy.
//
// TRIALABANDON.1 adds a twelfth, on the */2 process-trial-purchases cron:
//
//   'trial-checkout-abandoned-sweep' — sweepAbandonedTrialCheckouts
//                       (src/lib/trial-checkout-abandoned.js), the abandoned
//                       €39 checkout arm (exits buyers, enrols unpaid
//                       checkouts). Stamped only when the sweep returned ok (a
//                       held person or a failed read is not ok), right after
//                       the checkout purchase sweep. Seeded by mig 836,
//                       applied RIGHT AFTER the deploy.
//
// ONBOARD.2 adds two, seeded together by mig 936, applied RIGHT AFTER the deploy:
//
//   'staff-leaving' — runStaffLeaving (src/lib/staff-leaving-run.js), the third
//                       arm of contract-reminders, every hour and on no slot:
//                       doors go off after a last day. It says itself whether it
//                       was clean (every door off, every notice sent).
//   'purge-staff-arrivals' — purgeStaffArrivals (src/lib/staff-arrivals-purge.js),
//                       the three-year retention arm of purge-contact-ip-log.
//
// NOTIFCENTRE.1 adds two, seeded by mig 945, applied BEFORE the deploy (their
// clocks start a day ahead). Both say themselves whether they were clean:
//
//   'staff-message-ring' — runStaffMessageRing (src/lib/staff-notifications/ring.js),
//                       the */5 send-push-reminders arm: rings phones from 07:00
//                       for a manager's message written at night.
//   'purge-staff-notifications' — purgeStaffNotifications (…/purge.js), the 90-day
//                       retention arm of purge-contact-ip-log.
//
// THE RULE. Stamp only when the arm RETURNED an outcome object (a throw, or a
// resolved non-object, has not shown it ran) and that outcome carries no
// fault in the arm's own machinery. A run with nothing to send is healthy (a
// quiet day, a quiet-hours tick, no locations): otherwise the shift row would
// go stale every night. A failed DELIVERY to one device is not an arm fault:
// both arms release that claim and retry it (next tick / next day), and the
// count rides in the row's last_outcome.

export const SHIFT_REMINDERS_HEARTBEAT = 'shift-reminders'
export const ROSTER_RUNWAY_HEARTBEAT = 'roster-runway'
// BLOCKEDIT.1 — the time-change notice arm (src/lib/block-edit-notify.js
// runShiftTimeChangeNotices) of the */5 send-push-reminders cron. Seeded by mig 639.
export const SHIFT_TIME_CHANGES_HEARTBEAT = 'shift-time-changes'
export const REPLACE_NOTICES_HEARTBEAT = 'replace-notices'
// REPLACE.1b — the shift-offer arm (src/lib/shift-offer-server.js
// runShiftOfferSweep) of the */5 send-push-reminders cron. Seeded by mig 642.
export const SHIFT_OFFER_SWEEP_HEARTBEAT = 'shift-offer-sweep'
// HOSTSTATS.1 — the event_page_views retention arm of the daily
// purge-webhook-payloads cron (src/lib/event-page-views-purge.js). Seeded by mig 822.
export const PURGE_EVENT_PAGE_VIEWS_HEARTBEAT = 'purge-event-page-views'
// HOSTPAGE.2 — the rating-request arm of the hourly event-reminders cron
// (src/lib/event-rating-requests.js). Seeded by mig 824.
export const EVENT_RATING_REQUESTS_HEARTBEAT = 'event-rating-requests'
/** Clean when the arm returned an outcome with no read fault and no failed claim (a quiet morning is clean). */
export function ratingRequestsArmHealthy(outcome) {
  return isOutcome(outcome) && (outcome.request_read_failed || 0) === 0 && (outcome.claim_failed || 0) === 0
}

// runShiftReminders' counters that mean the ARM went wrong, not a device:
//   shift_claim_failed — a ledger claim insert failed; that reminder was NOT sent.
//   shift_send_threw   — notifyUsers threw (documented never to); claim kept, reminder lost.
//   shift_read_capped  — the shift read hit the 1,000-row cap; reminders were missed.
// NOT here: shift_send_failed (nothing delivered, claim released, next tick retries).
export const SHIFT_ARM_FAULT_KEYS = Object.freeze(['shift_claim_failed', 'shift_send_threw', 'shift_read_capped'])

const isOutcome = (v) => v != null && typeof v === 'object' && !Array.isArray(v)
const count = (v) => (Number.isFinite(v) ? v : 0)

/** True when a runShiftReminders() summary shows a clean run (see the header). */
export function shiftReminderArmHealthy(summary) {
  if (!isOutcome(summary)) return false
  return SHIFT_ARM_FAULT_KEYS.every((key) => count(summary[key]) === 0)
}

/**
 * True when a runRosterRunwayAlerts() outcome shows a clean run. The arm throws
 * on every failure of its own (a locations or runway read), which the parent
 * cron records as { error }; `failed` is a per-recipient delivery count whose
 * claims are released for the next daily run, so it does not block the stamp.
 * C1 RECIPIENTS.1: `recipients_failed` DOES block it: the arm's own "who can
 * publish here" read failed, so nobody was told. Nothing was claimed and the
 * next daily run retries, but a stamp would call the run clean. With the
 * row's 86,400 s + 43,200 s, one bad day turns it stale that evening.
 */
export function runwayArmHealthy(outcome) {
  if (!isOutcome(outcome)) return false
  if (Object.prototype.hasOwnProperty.call(outcome, 'error')) return false
  return count(outcome.recipients_failed) === 0
}

// QUALS.1 — the weekly qualification digest arm of contract-reminders. Seeded by mig 635.
export const QUALIFICATION_DIGEST_HEARTBEAT = 'qualification-digest'

/**
 * True when a runQualificationDigest() outcome shows a clean run. The arm
 * throws on every failure of its own (a read, the week's stamps included),
 * which the cron records as { error }. NOT faults: `failed` (a delivery that
 * failed outright, not stamped, retried the next day) and `stamp_failed` (the
 * digest WAS delivered; a lost week stamp costs a duplicate the next day,
 * logged). A week with nothing due, and a quiet-hours run, are clean.
 */
export function qualificationDigestArmHealthy(outcome) {
  if (!isOutcome(outcome)) return false
  return !Object.prototype.hasOwnProperty.call(outcome, 'error')
}

// runShiftTimeChangeNotices' counters that mean the ARM went wrong, not a device:
//   time_change_read_failed  — the unsent-rows read failed; nobody was told this tick.
//   time_change_read_capped  — the read hit the 1,000-row page; the rest waited.
//   time_change_stamp_failed — a 'not_needed' stamp failed; that row is re-planned
//                              next tick, and meanwhile the drawer shows it unsent.
// NOT here: time_change_send_failed (claim released, next tick retries),
// time_change_deduped / _undelivered (left for the re-publish safety net) and
// time_change_told_stamp_failed (the coach WAS told; logged and counted).
export const TIME_CHANGE_ARM_FAULT_KEYS = Object.freeze(['time_change_read_failed', 'time_change_read_capped', 'time_change_stamp_failed'])

/** True when a runShiftTimeChangeNotices() summary shows a clean run (quiet ticks included). */
export function timeChangeArmHealthy(summary) {
  if (!isOutcome(summary)) return false
  return TIME_CHANGE_ARM_FAULT_KEYS.every((key) => count(summary[key]) === 0)
}

/**
 * REPLACE.1a — true when a runReplaceNotices() outcome shows a clean run.
 * Faults in the arm's own machinery, each retried next tick:
 *   errors       — the held-row read, or the silent (no-message) stamp, failed.
 *   stamp_failed — a notice was DELIVERED but its rows could not be stamped:
 *                  the coach is told again next tick, until the stamp lands.
 * A quiet-hours tick and a tick with nothing held are healthy. NOT a fault:
 * send_failed (nothing delivered, nothing stamped, next tick retries) and
 * undelivered (opted out / unreachable, left for the re-publish safety net).
 */
export function replaceNoticeArmHealthy(outcome) {
  if (!isOutcome(outcome)) return false
  return count(outcome.errors) === 0 && count(outcome.stamp_failed) === 0
}

/**
 * REPLACE.1b — true when a runShiftOfferSweep() outcome shows a clean run.
 * Faults in the arm's own machinery, each retried next tick:
 *   errors       — an offer list could not be read, a list filled its 200-row
 *                  guard (capped: the rest waited), or a lease / close /
 *                  give-up write failed.
 *   stamp_failed — a notice was DELIVERED but its stamp did not land: it is
 *                  sent again once the lease expires, until the stamp lands.
 * A quiet-hours tick, a tick with no offers and a busy lease are healthy. NOT
 * a fault: retry (the audience could not be read, or the send failed
 * outright: the lease is released and the next tick retries) and gave_up
 * (logged loudly on its own, and shown on the manager's line).
 */
export function offerSweepArmHealthy(outcome) {
  if (!isOutcome(outcome)) return false
  return count(outcome.errors) === 0 && count(outcome.stamp_failed) === 0
}

// TRIALDONE.7 — the trial-done outreach arm (src/lib/agent/trial-done-runner.js
// runTrialDoneOutreach) of the */15 agent-followups cron. Seeded by mig 757,
// applied RIGHT AFTER the deploy that stamps it.
export const TRIAL_DONE_HEARTBEAT = 'trial-done-outreach'

// runTrialDoneOutreach's skip reasons that mean the ARM went wrong: a
// studio-level read it needs for everyone failed (so nobody at that studio
// was served this tick), or the arm threw (studio_error for a studio, error
// for one person or one swept row). NOT here, like mig 755's per-intent
// errors: a per-person deferral (eligibility, consent, staff, thread or
// contact unreadable, a lost claim or row insert: each retried next tick and
// logged), a failed delivery (claim released), a closed row (stale,
// window_passed, purchased, left_trial_done ...) and a studio config gap
// (no_number, template_not_approved, sale_path_off, test_list_invalid,
// no_board, reads_unavailable), which integration health and the settings
// card show.
export const TRIAL_DONE_ARM_FAULT_KEYS = Object.freeze([
  'locations_read_failed', 'settings_unreadable', 'zone_read_failed', 'cap_read_failed', 'board_read_failed',
  'deals_read_failed', 'inputs_unreadable', 'outreach_read_failed', 'sweep_read_failed', 'studio_error', 'error',
])

/**
 * TRIALDONE.7 — true when a runTrialDoneOutreach() outcome shows a clean run.
 * The outcome must carry its reasons object (the arm always returns one); a
 * throw or anything else has not shown it ran. A tick with every studio
 * switched off (the default), outside daytime or with nobody due is healthy.
 */
export function trialDoneArmHealthy(outcome) {
  if (!isOutcome(outcome) || !isOutcome(outcome.reasons)) return false
  return TRIAL_DONE_ARM_FAULT_KEYS.every((key) => count(outcome.reasons[key]) === 0)
}

// MIACARD.1 — the payment-watch arm (src/lib/agent/payment-watch-runner.js) of
// the */15 agent-followups cron. Seeded by mig 947, applied RIGHT AFTER the deploy.
export const PAYMENT_WATCH_HEARTBEAT = 'mia-payment-watch'

/** True when every watch was read and settled (or left waiting) without an error. */
export function paymentWatchArmHealthy(outcome) {
  return isOutcome(outcome) && count(outcome.errors) === 0
}

// C5 REPLACENITS.1 — the */5 send-push-reminders tick log line. The route
// logs its summary only when the tick did something, so a quiet night writes
// nothing. The replace and offer arms report a NESTED outcome
// (summary.replace_notices, summary.shift_offers), and the old top-level test
// (`v > 0`) is always false for an object: a notice told, an offer sent, a
// give-up never reached the log. Each nested outcome is judged by the
// counters that mean something HAPPENED. Left out on purpose, because they
// repeat every tick while nothing changes: a held notice (rows, groups,
// quiet, fresh, undelivered) and a waiting offer (open, claimed_owed, none,
// busy, leased, quiet_hours).
export const REPLACE_NOTICE_NEWS_KEYS = Object.freeze(['told', 'silent', 'started', 'gone', 'send_failed', 'stamp_failed', 'errors'])
export const OFFER_SWEEP_NEWS_KEYS = Object.freeze(['expired', 'filled', 'raced', 'retry', 'sent', 'stamp_failed', 'gave_up', 'capped', 'errors'])

const NESTED_NEWS_KEYS = Object.freeze({ replace_notices: REPLACE_NOTICE_NEWS_KEYS, shift_offers: OFFER_SWEEP_NEWS_KEYS })
// Top-level keys that are 1 on every tick from 22:00 to 07:00.
const QUIET_KEYS = new Set(['quiet_hours', 'time_change_quiet'])

/** True when a send-push-reminders tick summary is worth one log line. */
export function pushReminderTickIsNews(summary) {
  if (!isOutcome(summary)) return false
  return Object.entries(summary).some(([k, v]) => {
    if (QUIET_KEYS.has(k)) return false
    const nested = NESTED_NEWS_KEYS[k]
    if (nested) return isOutcome(v) && nested.some((key) => count(v[key]) > 0)
    if (Array.isArray(v)) return v.length > 0
    return count(v) > 0
  })
}
