'use client'

// RADAR-AGENT — agent analytics / "needs review" feed (plan §4e).
// Manager+ operator screen: headline numbers, containment rate,
// most-asked topics, and the list of conversations the agent escalated
// (each links to its channel inbox). Read-only; trailing-window.

import { useState, useEffect } from 'react'
import Link from 'next/link'
import CouldNotAnswer from './CouldNotAnswer'
import ReviewFlagCounts from './ReviewFlagCounts'
import { reviewFlagLabel } from '@/lib/agent/review-flags'
import NoteStrip from '@/components/NoteStrip'
import { Loading, Stat } from '@/components/ui'
import { TEXT_LINK, chipClasses } from '@/components/field-classes'
import SettingsPage from '@/components/settings/SettingsPage'
import { BackLink, HEADING, ROWS } from '@/components/admin/parts'

const WINDOWS = [7, 30, 90]
const TOPIC_LABELS = {
  sales: 'Sales', account: 'Account', pause: 'Pauses',
  cancellation: 'Cancellations', hours: 'Opening hours', other: 'Other',
}

const HELP = 'mt-2 max-w-prose text-sm text-un1t-subtle'
const OPEN = 'inline-flex min-h-[44px] items-center md:min-h-0'
const day = (d) => new Date(d).toLocaleDateString('en-IE', { month: 'short', day: 'numeric' })
const threadHref = (channel, id) => (channel === 'instagram'
  ? `/communications/inbox?c=${id}&ch=ig`
  : `/communications/inbox?c=${id}`)

export default function AgentAnalyticsClient() {
  const [days, setDays] = useState(30)
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    fetch(`/api/agent/analytics?days=${days}`)
      .then(r => r.json())
      .then(d => {
        if (cancelled) return
        if (d.success) { setData(d); setError(null) } else setError(d.error || 'Could not load the figures.')
      })
      .catch(() => { if (!cancelled) setError('Could not load the figures. Reload the page to try again.') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [days])

  const c = data?.combined
  const contain = data?.containment_rate

  return (
    <SettingsPage
      title="Agent activity"
      context={<><BackLink href="/settings/customer-agent">Customer agent</BackLink><span className="block">How the customer agent is doing across WhatsApp and Instagram, over the last {days} days.</span></>}
      action={(
        <div className="flex gap-2" role="group" aria-label="Days shown">
          {WINDOWS.map(w => (
            <button key={w} type="button" aria-pressed={days === w} onClick={() => setDays(w)} className={chipClasses(days === w)}>{w} days</button>
          ))}
        </div>
      )}
    >
      {loading ? (
        <Loading />
      ) : error ? (
        <NoteStrip>{error}</NoteStrip>
      ) : (
        <div className="space-y-10">
          <div className="grid grid-cols-2 gap-6 md:grid-cols-4">
            <Stat label="Agent replies" value={c.agent_replies} hint={`${c.agent_handled} conversations`} />
            <Stat label="Contained" value={contain == null ? 'None yet' : `${contain}%`} hint="Handled without a person" />
            <Stat label="Escalated" value={c.escalated} hint="Handed to a person" />
            <Stat label="Inbound" value={c.inbound_total} hint={`${c.verified} identity verified`} />
          </div>

          {/* AGENT-ANALYTICS.2 — outcomes: what the agent actually did */}
          {data.actions && (
            <section>
              <h2 className={`mb-3 ${HEADING}`}>Outcomes</h2>
              <div className="grid grid-cols-2 gap-6 md:grid-cols-5">
                <Stat label="Bookings made" value={data.actions.bookings} hint="Classes, events, consultations" />
                <Stat label="Cancellations" value={data.actions.cancellations} hint="Processed" />
                <Stat label="Awaiting approval" value={data.actions.pending_approvals} hint="In Approvals now" />
                <Stat label="Follow-ups sent" value={data.actions.followups_sent} />
                <Stat label="Check-ins sent" value={data.actions.checkins_sent} hint="After a first class" />
              </div>
            </section>
          )}

          {/* MIA-BOARD.4 — the nightly reviewer's flagged conversations:
              the threads a manager should actually read, worst first. */}
          {data.flagged_reviews && data.flagged_reviews.length > 0 && (
            <section>
              <h2 className={`mb-3 ${HEADING}`}>Flagged conversations</h2>
              <ul className={ROWS}>
                {data.flagged_reviews.map((r, i) => (
                  <li key={`${r.channel}-${r.conversation_id}-${i}`}>
                    <Link href={threadHref(r.channel, r.conversation_id)} className="block py-3 text-sm hover:bg-un1t-surface">
                      <span className="flex flex-wrap items-baseline justify-between gap-x-4">
                        <span className="font-semibold text-un1t-text">
                          {r.score != null ? `${r.score}/5` : 'Flagged'}
                          {(r.flags || []).length > 0 && <span className="ml-2 font-normal text-tone-apricot-ink">{r.flags.map(reviewFlagLabel).join(', ')}</span>}
                        </span>
                        <span className="text-un1t-subtle">{r.channel}, {r.review_date}</span>
                      </span>
                      {r.summary && <span className="mt-0.5 block text-un1t-text">{r.summary}</span>}
                      {r.worst_quote && <span className="mt-0.5 block text-un1t-subtle">&ldquo;{r.worst_quote}&rdquo;</span>}
                    </Link>
                  </li>
                ))}
              </ul>
              <p className={HELP}>
                Reviewed nightly against the agent rubric. Recurring flags usually mean a missing Knowledge entry or Extra rule.
              </p>
            </section>
          )}

          {/* MIAREVIEW.1 — the reviewer's fixed flags, counted. */}
          <ReviewFlagCounts counts={data.review_flags} />

          {/* MIAGAPS.1 — handoffs by fixed kind, and what she had no fact for. */}
          <CouldNotAnswer list={data.could_not_answer} categories={data.handoff_categories} />

          {/* MIA-BOARD.4 — handoff reasons in the agent's own words: the
              knowledge-gap detector. */}
          {data.handoff_reasons && data.handoff_reasons.length > 0 && (
            <section>
              <h2 className={`mb-3 ${HEADING}`}>Why Mia handed off</h2>
              <ul className={ROWS}>
                {data.handoff_reasons.map((h, i) => (
                  <li key={i} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2 text-sm">
                    <span className="min-w-0 flex-[1_1_260px] break-words text-un1t-text">{h.reason}</span>
                    <Link href={threadHref(h.channel, h.conversation_id)} className={`${OPEN} ${TEXT_LINK}`}>Open, {day(h.created_at)}</Link>
                  </li>
                ))}
              </ul>
              <p className={HELP}>A reason that keeps recurring is a Knowledge entry waiting to be written.</p>
            </section>
          )}

          {/* AGENT-QA.1 — inbox thumbs feedback */}
          {data.feedback && (data.feedback.up + data.feedback.down > 0) && (
            <section>
              <h2 className={HEADING}>Quality feedback</h2>
              <p className="mb-3 mt-0.5 text-sm text-un1t-subtle">{data.feedback.up} good, {data.feedback.down} bad</p>
              {data.feedback.recent_downs.length === 0 ? (
                <p className="text-sm text-un1t-subtle">No negative feedback in this window.</p>
              ) : (
                <ul className={ROWS}>
                  {data.feedback.recent_downs.map((f, i) => (
                    <li key={i} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2 text-sm">
                      <span className="min-w-0 flex-[1_1_260px] break-words text-un1t-text">{f.note || <span className="text-un1t-subtle">No note left</span>}</span>
                      <span className="text-un1t-subtle">{f.channel}, {new Date(f.created_at).toLocaleDateString('en-IE')}</span>
                    </li>
                  ))}
                </ul>
              )}
              <p className={HELP}>Turn recurring complaints into Knowledge entries or Extra rules in agent settings.</p>
            </section>
          )}

          <div className="grid gap-10 md:grid-cols-2">
            {/* Most-asked topics */}
            <section>
              <h2 className={`mb-3 ${HEADING}`}>What customers asked</h2>
              {(!data.topics || data.topics.length === 0) ? (
                <p className="text-sm text-un1t-subtle">No inbound messages in this window.</p>
              ) : (
                <ul className="space-y-3">
                  {data.topics.map(({ topic, count }) => {
                    const max = data.topics[0].count || 1
                    return (
                      <li key={topic}>
                        <div className="mb-1 flex justify-between text-sm text-un1t-text">
                          <span>{TOPIC_LABELS[topic] || topic}</span><span className="tabular-nums">{count}</span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-un1t-control" aria-hidden="true">
                          <div className="h-full rounded-full bg-un1t-accent" style={{ width: `${Math.round((count / max) * 100)}%` }} />
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>

            {/* Escalations to review */}
            <section>
              <h2 className={`mb-3 ${HEADING}`}>Escalated, to review</h2>
              {(!data.escalations || data.escalations.length === 0) ? (
                <p className="text-sm text-un1t-subtle">Nothing escalated in this window.</p>
              ) : (
                <ul className={ROWS}>
                  {data.escalations.map(e => (
                    <li key={`${e.channel}-${e.id}`}>
                      <Link href={threadHref(e.channel, e.id)} className="flex min-h-[44px] items-center justify-between py-2 text-sm hover:bg-un1t-surface">
                        <span className="font-medium capitalize text-un1t-text">{e.channel}</span>
                        <span className="text-un1t-subtle">{day(e.handed_off_at)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      )}
    </SettingsPage>
  )
}
