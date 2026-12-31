// GAPS-P2, moved here by PHONEMKT.1 — what an email campaign produced, in words.
// The web campaign page (CampaignOutcomeReport.jsx) and the phone's Email
// results screen both say it from here, so they cannot read one result two ways.

/** The days after a click that count, offered as a choice. */
export const OUTCOME_WINDOWS = Object.freeze([3, 7, 14, 30])

export const OUTCOME_METRICS = Object.freeze([
  { key: 'event_registrations', label: 'Event registrations' },
  { key: 'class_attendances', label: 'Classes attended', note: 'Attendance, not booking — Glofox gives us the class time, not when it was booked.' },
  { key: 'purchases', label: 'Purchases' },
])

/**
 * The comparison in words. Deliberately refuses to call anything a result when
 * the control matched it: "no measurable difference" is the honest reading of
 * 11.1% against 9.2%, and an operator who skims should get that, not a number.
 */
export function readOutcome(clickedRate, controlRate) {
  if (clickedRate == null) return { tone: 'none', text: 'No clickers to measure.' }
  if (clickedRate === 0 && (controlRate ?? 0) === 0) return { tone: 'none', text: 'Nothing recorded either way.' }
  if (controlRate == null || controlRate === 0) {
    return clickedRate > 0
      ? { tone: 'good', text: 'Only clickers did this.' }
      : { tone: 'none', text: 'Nothing recorded either way.' }
  }
  const lift = clickedRate / controlRate
  // Thresholds are deliberately conservative. On these volumes (45 clickers,
  // 5 events) a 1.2x ratio is noise — the real Nutrable send produced exactly
  // that on class attendance, 11.1% vs 9.2%, and calling it "slightly above"
  // would be the panel committing the very error it exists to prevent. A
  // difference has to be half again as large before it is worth a word.
  if (lift >= 2) return { tone: 'good', text: `${lift.toFixed(1)}× the people who never opened it.` }
  if (lift >= 1.5) return { tone: 'mild', text: `Somewhat above the people who never opened it (${lift.toFixed(1)}×).` }
  return { tone: 'none', text: 'No measurable difference from people who never opened it.' }
}
