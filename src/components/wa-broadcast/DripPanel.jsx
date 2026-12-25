// A drip that is running: its pace, how far it has got, and pause or cancel.
// Every handler belongs to WABroadcastEditor.
import { Button, Field, Stat, Tag } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import { estimateDripDays } from '@/lib/whatsapp-drip'
import FailedSends from './FailedSends'

const nf = (n) => Number(n || 0).toLocaleString()
const PHONE = 'max-md:min-h-[44px]'
const WINDOW_TONE = { sending: 'mint', paused: 'apricot' }

export default function DripPanel({
  broadcast, dripProgress, figures, fromCounters, handlePauseToggle, pausing, handleCancel, cancelling,
  editingDrip, setEditingDrip, capInput, setCapInput, tickInput, setTickInput, handleSaveDripSettings, savingDrip,
  failedRecipients, failedCount,
}) {
  const w = dripProgress?.window
  // Same display object as the finished panel, so the two halves of one
  // broadcast's life can never drift apart.
  const { sent, delivered: reached, read, failed, audience: total } = figures
  const done = sent + failed
  const remaining = Math.max(0, total - done)
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0
  const cap = broadcast.daily_cap || 500
  const days = estimateDripDays(remaining, cap)

  return (
    <div className="space-y-6">
      <section className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 className="text-lg font-bold text-un1t-text">Drip in progress</h2>
            {w && (
              <Tag tone={WINDOW_TONE[w.state]} className="!whitespace-normal">
                {w.state === 'sending' ? 'Sending' : w.state === 'paused' ? 'Paused' : `Window closed — resumes ${w.resumesAt}`}
              </Tag>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" className={PHONE} onClick={handlePauseToggle} disabled={pausing || cancelling}>
              {pausing ? '…' : broadcast.paused_at ? 'Resume' : 'Pause'}
            </Button>
            <Button variant="secondary" size="sm" className={`${PHONE} !text-un1t-danger`} onClick={handleCancel} disabled={pausing || cancelling}>
              {cancelling ? '…' : 'Cancel'}
            </Button>
          </div>
        </div>

        <div role="progressbar" aria-label="Sent so far" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} className="h-2 overflow-hidden rounded-full bg-un1t-control">
          <div className="h-full bg-un1t-accent transition-all motion-reduce:transition-none" style={{ width: `${pct}%` }} />
        </div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-3 lg:grid-cols-6">
          <Stat label="Sent" value={sent.toLocaleString()} />
          <Stat label="Delivered" value={reached.toLocaleString()} />
          <Stat label="Read" value={read.toLocaleString()} />
          <Stat label="Failed" value={failed.toLocaleString()} danger={failed > 0} />
          <Stat label="Remaining" value={remaining.toLocaleString()} />
          <Stat label="Est. days left" value={remaining === 0 ? '0' : `~${days}`} />
        </div>
        <p className="text-sm text-un1t-subtle">
          {dripProgress?.sentToday != null ? `${nf(dripProgress.sentToday)} of ${nf(cap)} sent today · ` : `Up to ${nf(cap)}/day · `}
          {String(broadcast.send_window_start).slice(0, 5)}–{String(broadcast.send_window_end).slice(0, 5)} {broadcast.send_window_tz}
          {/* WACAPPED.1 — a frequency-cap park is folded into Remaining (the
              tick retries it), so name the share that is already waiting. */}
          {!fromCounters && figures.capped > 0 ? (
            <span data-testid="wa-drip-capped">
              {' · '}{nf(figures.capped)} of those parked by the frequency cap, retried later
            </span>
          ) : null}
        </p>
        {!editingDrip ? (
          <Button
            variant="secondary" size="sm" className={PHONE}
            onClick={() => { setCapInput(broadcast.daily_cap || 500); setTickInput(broadcast.per_tick_max || ''); setEditingDrip(true) }}
          >
            Adjust pacing
          </Button>
        ) : (
          <div className="max-w-xl space-y-4 rounded-xl border border-un1t-border bg-un1t-surface p-4 green:rounded-[16px] green:border-0">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="wa-drip-cap" label="Daily limit (/24h)">
                {(p) => <input {...p} type="number" min={1} max={100000} value={capInput} onChange={e => setCapInput(e.target.value)} className={`${INPUT} w-full`} />}
              </Field>
              <Field id="wa-drip-batch" label="Batch / run (blank = 100)">
                {(p) => <input {...p} type="number" min={1} max={5000} value={tickInput} onChange={e => setTickInput(e.target.value)} placeholder="100" className={`${INPUT} w-full`} />}
              </Field>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" className={PHONE} onClick={handleSaveDripSettings} disabled={savingDrip}>{savingDrip ? 'Saving…' : 'Save'}</Button>
              <Button variant="ghost" size="sm" className={PHONE} onClick={() => setEditingDrip(false)} disabled={savingDrip}>Cancel</Button>
              <span className="text-sm text-un1t-subtle">Applies on the next 15-min run.</span>
            </div>
          </div>
        )}
      </section>
      <FailedSends failedRecipients={failedRecipients} failedCount={failedCount} />
    </div>
  )
}
