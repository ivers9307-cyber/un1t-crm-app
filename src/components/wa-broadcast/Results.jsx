// What a finished WhatsApp broadcast did: the figures, what people did next,
// who was left out, and the recipient list.
import { Stat, Tag } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import RecipientRows, { recipientTime } from '../communications/RecipientRows'
import FailedSends from './FailedSends'

const nf = (n) => Number(n || 0).toLocaleString()
// The reply window in whole days, from the hours the server counted with.
const replyWindowDays = (counts) => Math.round(Number(counts?.windowHours || 72) / 24)
const FIGURES = 'grid grid-cols-2 gap-x-4 gap-y-5'
const SMALL = 'max-w-3xl text-sm text-un1t-subtle'
const STATUS_TONE = { read: 'mint', delivered: 'mint', failed: 'rose' }

export function ResultsPanel({ broadcast, figures, fromCounters, replies, failedRecipients, failedCount }) {
  const ds = broadcast.delivery_summary
  return (
    <div className="space-y-6">
      {/* COMMS-DETAIL-FIX.1 — every figure is counted from the recipient rows,
          the same source the failed-sends list below uses, so the two can
          never disagree. */}
      <div className={`${FIGURES} lg:grid-cols-4`}>
        <Stat label="Sent" value={nf(figures.sent)} hint={figures.audience > 0 ? `of ${nf(figures.audience)} in the audience` : null} />
        <Stat label="Delivered" value={nf(figures.delivered)} />
        <Stat label="Read" value={nf(figures.read)} />
        <Stat label="Failed" value={nf(figures.failed)} danger={figures.failed > 0} />
      </div>

      {/* WAREPLIES.1 — what people did next. Counted when this page is opened
          (whatsapp-broadcast-replies.js holds the two definitions). A count
          that could not be read is said to be missing, never shown as a zero;
          nothing is shown for a broadcast with no message rows to measure. */}
      {replies?.ok && replies.counts?.measured > 0 && (
        <div data-testid="wa-reply-counts" className="border-t border-un1t-border pt-5">
          <div className={`${FIGURES} lg:grid-cols-4`}>
            <Stat
              label="Replied"
              value={nf(replies.counts.replied)}
              hint={`wrote back within ${replyWindowDays(replies.counts)} days${replies.counts.stillCounting ? ', so far' : ''}`}
            />
            <Stat
              label="Opted out"
              value={nf(replies.counts.optedOut)}
              hint={`stopped WhatsApp marketing within ${replyWindowDays(replies.counts)} days${replies.counts.stillCounting ? ', so far' : ''}`}
            />
          </div>
          <p className={`${SMALL} mt-3`}>
            A reply is counted while this broadcast was the last message the studio had sent
            that person. Reactions are not counted, and someone who opted out is counted under
            Opted out only.
          </p>
        </div>
      )}
      {replies && !replies.ok && (
        <p data-testid="wa-reply-counts-missing" className={SMALL}>
          {replies.tooLarge
            ? 'Replies and opt-outs are not counted for a broadcast this large.'
            : 'Replies and opt-outs could not be counted just now.'}
        </p>
      )}

      {/* WACAPPED.1 — a recipient parked by Meta's cross-business frequency cap
          (131049) is a retryable park, in neither Sent nor Failed. Explain it;
          do not reclassify it. Live-counted rows only: the stored counters have
          no capped column. */}
      {!fromCounters && figures.capped > 0 && (
        <p data-testid="wa-capped-note" className={SMALL}>
          {nf(figures.capped)} of the {nf(figures.queued)} queued are parked by WhatsApp&apos;s
          per-recipient frequency cap, so they count as neither sent nor failed. A later tick
          retries them.
          {figures.unaccounted > 0
            ? ` The other ${nf(figures.unaccounted)} have not been attempted yet.`
            : ''}
        </p>
      )}

      {/* A cancelled broadcast has TWO true totals and this says both: the
          audience recorded when the send started, and what got queued before it
          stopped. Neither corrects the other. */}
      {figures.stoppedShort && (
        <NoteStrip tone="apricot">
          <span data-testid="wa-cancelled-note">
            Cancelled part-way. {nf(figures.queued)} of the {nf(figures.audience)} contacts this
            broadcast was aimed at had been queued when it stopped; the other {nf(figures.neverQueued)} were
            never queued and never will be.
          </span>
        </NoteStrip>
      )}

      {/* The fallback is labelled rather than presented as measurement. */}
      {fromCounters && (
        <p className={SMALL}>
          Recipient rows could not be counted just now, so these figures come from the broadcast&apos;s
          stored counters. Those lag behind delivery and can under-report failures.
        </p>
      )}

      {ds && (ds.matched - ds.reachable) > 0 && (
        <section className="border-t border-un1t-border pt-5">
          <h2 className="text-lg font-bold text-un1t-text">Excluded from this send</h2>
          <p className="mt-1 text-sm text-un1t-text">
            {(ds.matched - ds.reachable).toLocaleString()} of {ds.matched.toLocaleString()} matched contacts weren&apos;t reachable on WhatsApp.
          </p>
          <ul className="mt-2 list-disc space-y-0.5 pl-5 text-sm text-un1t-subtle">
            {ds.excluded?.no_number ? <li>{ds.excluded.no_number} have no WhatsApp number</li> : null}
            {ds.excluded?.no_consent ? <li>{ds.excluded.no_consent} haven&apos;t opted into WhatsApp marketing</li> : null}
            {ds.excluded?.opted_out ? <li>{ds.excluded.opted_out} opted out</li> : null}
            {ds.excluded?.undeliverable ? <li>{ds.excluded.undeliverable} not on WhatsApp (undeliverable)</li> : null}
          </ul>
        </section>
      )}
      <FailedSends failedRecipients={failedRecipients} failedCount={failedCount} />
    </div>
  )
}

export function RecipientsTable({ recipients }) {
  return (
    <RecipientRows
      timeLabels={['Sent', 'Delivered', 'Read']}
      rows={recipients.map((r) => ({
        id: r.id,
        name: r.contacts?.name || 'Unknown',
        sub: r.contacts?.wa_phone || r.contacts?.phone,
        status: <Tag tone={STATUS_TONE[r.status]} className="capitalize">{r.status}</Tag>,
        // Meta's own per-recipient error: without it a failure cannot be understood here.
        problem: r.status === 'failed' ? r.error_message : null,
        times: [r.sent_at, r.delivered_at, r.read_at].map(recipientTime),
      }))}
    />
  )
}
