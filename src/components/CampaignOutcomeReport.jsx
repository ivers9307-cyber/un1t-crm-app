'use client'

// GAPS-P2 (mig 513) — what a campaign actually produced.
//
// THE COMPARISON IS THE HEADLINE, not the attributed number. A campaign's
// clickers registering for 5 events means nothing on its own; it means a great
// deal against 0 for people who never opened it. The real Nutrable send makes
// the case in one screen: event registrations ran 11.1% vs 0% (a genuine
// effect), while class attendance ran 11.1% vs 9.2% (noise — members attend
// anyway). Shown alone, that second row reads as a result and an operator
// spends money on it.
//
// WHAT IS DELIBERATELY ABSENT: recurring membership revenue. It was measured
// at €0-10 per campaign because UN1T's income is monthly direct debit, which
// does not correlate with an email click — a windowed figure would relabel
// whatever debits landed that week as "campaign revenue". Only discrete
// purchases appear here. Omitting a number nobody can stand behind is the
// feature.
//
// The window is on screen and adjustable because the answer genuinely depends
// on it: two independent runs of this join disagreed (6 vs 5 registrations)
// purely on window choice.

import { useEffect, useState } from 'react'
import { Loading, Tag } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import { chipClasses } from '@/components/field-classes'
import { HEAD_ROW, ROW, ReportTable } from '@/components/marketing/report'

const WINDOW_OPTIONS = [3, 7, 14, 30]

const METRICS = [
  { key: 'event_registrations', label: 'Event registrations' },
  { key: 'class_attendances', label: 'Classes attended', note: 'Attendance, not booking — Glofox gives us the class time, not when it was booked.' },
  { key: 'purchases', label: 'Purchases' },
]

const READING_TONE = { good: 'mint', mild: 'apricot', none: 'neutral' }
const HEAD = 'py-2.5 pr-4 font-medium'
const CELL = 'py-3 pr-4'

const pct = (r) => (r == null ? '—' : `${(r * 100).toFixed(1)}%`)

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

export default function CampaignOutcomeReport({ campaignId }) {
  const [windowDays, setWindowDays] = useState(7)
  const [state, setState] = useState({ status: 'loading', data: null })

  useEffect(() => {
    let live = true
    setState(s => ({ ...s, status: 'loading' }))
    fetch(`/api/campaigns/${campaignId}/outcomes?window_days=${windowDays}`)
      .then(r => r.json())
      .then(j => {
        if (!live) return
        setState(j?.success
          ? { status: 'ready', data: j.data }
          : { status: 'error', data: null, error: j?.error || 'Could not load the outcome report' })
      })
      .catch(() => { if (live) setState({ status: 'error', data: null, error: 'Could not load the outcome report' }) })
    return () => { live = false }
  }, [campaignId, windowDays])

  if (state.status === 'loading') return <Loading label="Working out what this campaign produced…" />
  if (state.status === 'error') return <NoteStrip>{state.error}</NoteStrip>

  const { clicked, not_opened: control } = state.data

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-lg font-bold text-un1t-text">What happened next</h3>
        <div role="group" aria-labelledby="outcome-window-label" className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-un1t-subtle" id="outcome-window-label">Counted within</span>
          {WINDOW_OPTIONS.map(d => (
            <button key={d} type="button" onClick={() => setWindowDays(d)} aria-pressed={windowDays === d} className={chipClasses(windowDays === d)}>
              {d} days
            </button>
          ))}
        </div>
      </div>

      {clicked.contacts === 0 ? (
        <p className="text-sm text-un1t-subtle">
          Nobody clicked a link in this campaign, so there is nothing to attribute to it.
        </p>
      ) : (
        <>
          <p className="text-sm text-un1t-subtle">
            <b className="text-un1t-text">{clicked.contacts.toLocaleString()}</b> clicked,{' '}
            compared against <b className="text-un1t-text">{control.contacts.toLocaleString()}</b> who were sent it and never opened it
          </p>

          <ReportTable caption={`Outcomes within ${windowDays} days, for people who clicked compared with people who never opened`}>
            <thead>
              <tr className={HEAD_ROW}>
                {['Outcome', 'Clicked', 'Never opened', 'Reading'].map(h => <th key={h} scope="col" className={HEAD}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {METRICS.map(m => {
                const reading = readOutcome(clicked.rates[m.key], control.rates[m.key])
                return (
                  <tr key={m.key} className={ROW}>
                    <th scope="row" className={`${CELL} min-w-[150px] text-left font-normal text-un1t-text`}>
                      {m.label}
                      {m.note && <span className="block text-sm text-un1t-subtle">{m.note}</span>}
                    </th>
                    <td className={`${CELL} whitespace-nowrap text-un1t-text`}>
                      <b>{clicked[m.key].toLocaleString()}</b>
                      <span className="text-un1t-subtle"> · {pct(clicked.rates[m.key])}</span>
                    </td>
                    <td className={`${CELL} whitespace-nowrap text-un1t-subtle`}>
                      {control[m.key].toLocaleString()} · {pct(control.rates[m.key])}
                    </td>
                    <td className={`${CELL} min-w-[170px]`}>
                      <Tag tone={READING_TONE[reading.tone]} className="!whitespace-normal">{reading.text}</Tag>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </ReportTable>

          <p className="max-w-3xl text-sm text-un1t-subtle">
            Counted for {windowDays} days from each person&apos;s first click, and for the comparison group from when the
            email was sent. These are outcomes <b>attributed</b> to the campaign, not caused by it — the comparison
            group is what tells you the difference. Monthly membership payments are not counted: they run on direct
            debit and do not follow a click, so including them would credit the campaign with income it did not produce.
          </p>
        </>
      )}
    </section>
  )
}
