// GAPS-P7 — is the list growing or shrinking, and is deliverability drifting.
//
// A server component with no client JavaScript and no chart library. The repo
// has recharts and it would have worked, but it costs a ~150KB lazy chunk and
// a 'use client' boundary to draw twelve rows of mixed units (counts, rates,
// and a signed net) that a table already shows exactly. The bars here are two
// divs and a width percentage.
//
// THE HEADLINE IS NET LIST CHANGE, and at Stillorgan it is negative. The
// number is stated plainly and left to speak: no verdict, no advice, no
// commentary about what it means for the business.
//
// NOT EVERY OPT-OUT IS A DEPARTURE, and the second table is why this component
// has two of them. 5,519 opt-out rows landed on 2026-05-13 as a data
// migration. They are excluded from the net (consent-sources.js) but they are
// NOT hidden: the "recorded but not counted" table puts them on screen with
// their reason, so an operator can see that May's consent activity was an
// import rather than wondering why the numbers moved. Excluding something from
// a headline and deleting it from a page are different things.
//
// Rates below the minimum denominator are NOT SHOWN. Measured 2026-08-09, July
// carried 137 sends and a 76.64% open rate. Printed in the same column as
// June's 46.33% on 9,739 sends it reads as the best month of the year; it is
// 105 people. The month still appears, with its counts, and the cell says why
// there is no rate. Same posture as readOutcome in CampaignOutcomeReport.

import { MIN_RATE_SENDS } from '@/lib/list-health-trend'
// REPORT-SOT.1 — the chip moved to its own file so this table and the
// non-campaign panel below it render an identical reading identically.
import ReadingChip from './ReadingChip'
import { Stat } from '@/components/ui'
import { FOOT_ROW, HEAD_ROW, LEAD, NotLoaded, ReportSection, ReportTable, ROW, SMALL_PRINT, SUB, TD, TH, TH_LEAD } from '@/components/marketing/report'

const n = (v) => Number(v || 0).toLocaleString()
const signed = (v) => (v > 0 ? `+${n(v)}` : v < 0 ? `-${n(Math.abs(v))}` : '0')

export default function ListHealthTrend({ trend, failed = false }) {
  if (failed) {
    return (
      <ReportSection title="Growth and deliverability by month">
        <NotLoaded>The monthly figures could not be loaded.</NotLoaded>
      </ReportSection>
    )
  }
  const { months, totals } = trend
  // A studio with nothing on record gets a sentence, not twelve rows of
  // zeroes. The grid always returns the current month, so "no months" and
  // "one empty month" are the same state.
  const nothingRecorded = totals.sends === 0 && totals.opt_ins === 0 && totals.unsubscribes === 0
    && totals.unsub_policy === 0 && totals.excluded_bulk === 0 && totals.consent_unknown === 0
  if (!months.length || nothingRecorded) {
    return (
      <ReportSection title="Growth and deliverability by month">
        <p className="text-sm text-un1t-subtle">No sends or consent changes recorded at this studio yet.</p>
      </ReportSection>
    )
  }

  const windowLabel = months.length === 1
    ? months[0].label
    : `${months[0].label} to ${months[months.length - 1].label}`

  // The second table earns its space only when there is something in it.
  const hasExcluded = totals.unsub_policy > 0 || totals.excluded_bulk > 0 || totals.consent_unknown > 0

  return (
    <div className="space-y-8">
      <ReportSection
        title="List growth"
        hint={<>
          People joining and leaving the marketing list at this studio, {windowLabel}. Leaving counts
          unsubscribes people made themselves, plus addresses that permanently failed or reported the mail as
          spam. One-off imports and automatic ClassPass exclusions are listed separately below and are not
          counted here.
        </>}
      >

        <div className="mb-5 grid grid-cols-1 gap-5 sm:grid-cols-3">
          <Stat
            label="Net change"
            value={totals.direction === 'growing' ? <span className="text-tone-mint-ink">{signed(totals.net_list_change)}</span> : signed(totals.net_list_change)}
            hint={`Across ${totals.months} ${totals.months === 1 ? 'month' : 'months'}`}
            danger={totals.direction === 'shrinking'}
          />
          <Stat label="Joined" value={n(totals.opt_ins)} hint="Opted in to marketing email" />
          <Stat
            label="Left"
            value={n(totals.unsubscribes)}
            hint={`${n(totals.unsub_deliverability)} of these were failed addresses`}
          />
        </div>

        <ReportTable caption="Marketing list joiners and leavers by month">
            <thead>
              <tr className={HEAD_ROW}>
                <th scope="col" className={TH_LEAD}>Month</th>
                <th scope="col" className={TH}>Joined</th>
                <th scope="col" className={TH}>Left</th>
                <th scope="col" className={TH}>Net</th>
                <th scope="col" className="py-2.5 pl-3 font-medium w-2/5">Joined against left</th>
              </tr>
            </thead>
            <tbody>
              {months.map((m) => (
                <tr key={m.month} className={ROW}>
                  <th scope="row" className={LEAD}>{m.label}</th>
                  <td className={TD}>{n(m.opt_ins)}</td>
                  <td className={TD}>
                    {n(m.unsubscribes)}
                    {m.unsub_deliverability > 0 && (
                      <span className={SUB}>{n(m.unsub_deliverability)} failed addresses</span>
                    )}
                  </td>
                  <td className={`px-3 py-2.5 text-right font-semibold ${m.net_list_change < 0 ? 'text-un1t-danger' : m.net_list_change > 0 ? 'text-tone-mint-ink' : 'text-un1t-subtle'}`}>
                    {signed(m.net_list_change)}
                  </td>
                  <td className="py-2.5 pl-3">
                    {/* CSS-only bars on one shared scale, so the two series are
                        comparable by eye without a chart library. */}
                    <div className="space-y-1" aria-hidden="true">
                      <div className="h-2 rounded-full bg-tone-mint-ink" style={{ width: `${m.opt_in_bar}%` }} />
                      <div className="h-2 rounded-full bg-un1t-danger" style={{ width: `${m.unsubscribe_bar}%` }} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
        </ReportTable>
      </ReportSection>

      {hasExcluded && (
        <ReportSection
          title="Recorded, but not counted as leaving"
          hint={<>
            These consent changes are on the record and are the reason a month can look busy without anyone
            actually leaving. They are kept out of the figures above so a one-off data update does not read
            as people unsubscribing.
          </>}
        >

          <ReportTable caption="Consent changes excluded from the net list change, by month">
              <thead>
                <tr className={HEAD_ROW}>
                  <th scope="col" className={TH_LEAD}>Month</th>
                  <th scope="col" className={TH}>ClassPass rule</th>
                  <th scope="col" className={TH}>One-off updates</th>
                  <th scope="col" className={TH}>Unclassified</th>
                </tr>
              </thead>
              <tbody>
                {months.map((m) => (
                  <tr key={m.month} className={ROW}>
                    <th scope="row" className={LEAD}>{m.label}</th>
                    <td className={TD}>{n(m.unsub_policy)}</td>
                    <td className={TD}>{n(m.excluded_bulk)}</td>
                    <td className={m.consent_unknown > 0 ? 'px-3 py-2.5 text-right font-semibold text-tone-apricot-ink' : TD}>
                      {n(m.consent_unknown)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className={FOOT_ROW}>
                  <th scope="row" className={`${LEAD} !font-semibold`}>Whole period</th>
                  <td className={TD}>{n(totals.unsub_policy)}</td>
                  <td className={TD}>{n(totals.excluded_bulk)}</td>
                  <td className={TD}>{n(totals.consent_unknown)}</td>
                </tr>
              </tfoot>
          </ReportTable>

          <div className={SMALL_PRINT}>
            <p>
              <b className="text-un1t-text">ClassPass rule.</b> Moving a member onto ClassPass pay as you go
              switches off their marketing consent automatically. They cannot be emailed, and the
              &quot;can be emailed now&quot; figure at the top of this page already reflects that, but nobody
              chose to leave, so it is not counted as a departure.
            </p>
            <p>
              <b className="text-un1t-text">One-off updates.</b> Imports and corrections applied in bulk. They
              record a change to what was already true rather than someone acting on an email.
            </p>
            {totals.consent_unknown > 0 && (
              <p className="text-tone-apricot-ink">
                <b>Unclassified.</b> {n(totals.consent_unknown)} consent{' '}
                {totals.consent_unknown === 1 ? 'change' : 'changes'} came from{' '}
                {totals.unknown_sources.length === 1 ? 'a source' : 'sources'} nobody has categorised:{' '}
                {totals.unknown_sources.join(', ') || 'not recorded'}. They are counted nowhere until someone
                decides what they mean. Add them to the consent source list to bring them into the figures.
              </p>
            )}
          </div>
        </ReportSection>
      )}

      <ReportSection
        title="Deliverability by month"
        hint={<>
          All marketing email from this studio goes out on one sending domain, so bounces and spam reports
          from any campaign affect every campaign. A bounce rate over 2% is the usual warning level and over
          5% is serious; for spam reports the levels are 0.1% and 0.3%.
        </>}
      >

        <ReportTable wide caption="Campaign sends, bounce rate, open rate and spam reports by month">
            <thead>
              <tr className={HEAD_ROW}>
                <th scope="col" className={TH_LEAD}>Month</th>
                <th scope="col" className={TH}>Campaigns</th>
                <th scope="col" className={TH}>Campaign sends</th>
                <th scope="col" className={TH}>Bounces</th>
                <th scope="col" className={TH}>Opens</th>
                <th scope="col" className={TH}>Spam reports</th>
                <th scope="col" className="py-2.5 pl-3 font-medium">Bounce rate</th>
              </tr>
            </thead>
            <tbody>
              {months.map((m) => (
                <tr key={m.month} className={ROW}>
                  <th scope="row" className={LEAD}>{m.label}</th>
                  <td className={TD}>{n(m.campaigns)}</td>
                  <td className={TD}>{n(m.sends)}</td>
                  <td className={TD}>
                    {n(m.bounces)}
                    {m.hard_bounces > 0 && (
                      <span className={SUB}>{n(m.hard_bounces)} permanent</span>
                    )}
                  </td>
                  <td className={TD}>
                    {n(m.opens)}
                    <span className={SUB}>{m.open_rate_label}</span>
                  </td>
                  <td className={TD}>{n(m.complaints)}</td>
                  <td className="py-2.5 pl-3">
                    <div className="text-un1t-text">
                      {m.rates_readable && m.bounce_rate != null ? `${(m.bounce_rate * 100).toFixed(2)}%` : 'Not read'}
                    </div>
                    <div className="mt-1"><ReadingChip reading={m.bounce_reading} /></div>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className={FOOT_ROW}>
                <th scope="row" className={`${LEAD} !font-semibold`}>Whole period</th>
                <td className={TD}>{n(totals.campaigns)}</td>
                <td className={TD}>{n(totals.sends)}</td>
                <td className={TD}>{n(totals.bounces)}</td>
                <td className={TD}>
                  {n(totals.opens)}
                  <span className={SUB}>{totals.open_rate_label}</span>
                </td>
                <td className={TD}>{n(totals.complaints)}</td>
                <td className="py-2.5 pl-3">
                  <div className="text-un1t-text">
                    {totals.rates_readable && totals.bounce_rate != null ? `${(totals.bounce_rate * 100).toFixed(2)}%` : 'Not read'}
                  </div>
                  <div className="mt-1"><ReadingChip reading={totals.bounce_reading} /></div>
                </td>
              </tr>
            </tfoot>
        </ReportTable>

        <div className={SMALL_PRINT}>
          <p>
            Spam reports across the whole period: {n(totals.complaints)} on {n(totals.sends)} campaign sends.{' '}
            {totals.complaint_reading.text}
          </p>
          <p>
            A rate is only shown for a month with at least {n(MIN_RATE_SENDS)} sends. Below that, two or
            three bounces are enough to cross a warning level on their own, so the counts are shown and the
            rate is left out rather than read as a result.
          </p>
          <p>
            Campaigns only. Automated sequence email and booking confirmations are sent through a different
            path and are not counted in this table, so these figures are not the studio&apos;s total email
            volume. An automatic resend to people who did not open counts as its own campaign, and a campaign
            still sending at midnight on the 1st appears in both months.
          </p>
          <p>
            Opens are counted from a tracking image, and some mail providers load that image without anyone
            reading the email, so the open rate is a direction of travel rather than an exact figure.
            Addresses the provider refused at send time carry no send timestamp and appear in the bounce
            breakdown below rather than in a month here.
          </p>
        </div>
      </ReportSection>
    </div>
  )
}
