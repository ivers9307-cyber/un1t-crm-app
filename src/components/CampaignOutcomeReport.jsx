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
import { OUTCOME_WINDOWS, OUTCOME_METRICS, readOutcome } from 'shared/campaign-outcome'

const READING_TONE = { good: 'mint', mild: 'apricot', none: 'neutral' }
const HEAD = 'py-2.5 pr-4 font-medium'
const CELL = 'py-3 pr-4'

const pct = (r) => (r == null ? '—' : `${(r * 100).toFixed(1)}%`)

// The comparison in words. In shared/, because the phone says it too (PHONEMKT.1).
export { readOutcome }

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
          {OUTCOME_WINDOWS.map(d => (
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
              {OUTCOME_METRICS.map(m => {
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
