'use client'

// ResendSettings — "resend to people who don't open" for a marketing email
// (CAMPAIGN-RESEND), shared by the quick composer and the full campaign editor
// (EDITORRESEND.1). Controlled: `value` is
// { enabled, waitHours, subject }, waitHours null = 11:00 the next day, and
// every change comes back through onChange with the whole value.
import { AlertTriangle } from 'lucide-react'
import { INPUT, chipClasses } from '@/components/field-classes'
import { RESEND_TIME } from '@/lib/campaign-resend-time'

/** Valid when resend is off, at 11:00 the next day (waitHours null), or after 1 to 168 hours. */
export function resendWaitValid({ enabled, waitHours }) {
  return !enabled || waitHours === null || (Number(waitHours) >= 1 && Number(waitHours) <= 168)
}

export default function ResendSettings({ value, onChange, originalSubject = '' }) {
  const { enabled, waitHours, subject } = value
  const set = (patch) => onChange({ ...value, ...patch })
  return (
    <div>
      <label className="flex cursor-pointer select-none items-start gap-2 max-md:min-h-[44px]">
        <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-un1t-accent"
          checked={enabled} onChange={(e) => set({ enabled: e.target.checked })} />
        <span className="text-sm text-un1t-text">
          Resend to people who don&apos;t open
          <span className="block text-sm text-un1t-subtle mt-0.5">Unsubscribes, bounces and suppressions between the two sends are respected automatically.</span>
        </span>
      </label>
      {enabled && (
        <div className="mt-3 space-y-3">
          <div>
            <span className="block text-sm font-medium text-un1t-text mb-1">When to resend</span>
            <div className="flex flex-wrap items-center gap-2">
              {[null, 24, 48, 72].map((h) => {
                const on = h === null ? waitHours === null : Number(waitHours) === h
                return (
                  <button key={h ?? 'next-day'} type="button" aria-pressed={on} onClick={() => set({ waitHours: h })} className={chipClasses(on)}>{h === null ? `${RESEND_TIME} the next day` : `${h}h`}</button>
                )
              })}
              <input type="number" min={1} max={168} aria-label="Hours to wait before resending" className={`${INPUT} w-24`}
                value={waitHours ?? ''} onChange={(e) => set({ waitHours: e.target.value })} />
              <span className="text-sm text-un1t-subtle">hours</span>
            </div>
            <p className="mt-1 text-sm text-un1t-subtle">Nobody gets it within 24 hours of their last marketing message: it waits, then sends.</p>
            {Number(waitHours) >= 1 && Number(waitHours) < 24 && (
              <p className="mt-1 text-sm text-tone-apricot-ink flex items-start gap-1.5">
                <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                Opens are still arriving — resending this early reaches people who just haven&apos;t got to it yet.
              </p>
            )}
            {!resendWaitValid(value) && (
              <p className="mt-1 text-sm text-un1t-danger">Pick a wait between 1 and 168 hours.</p>
            )}
          </div>
          <label className="block">
            <span className="block text-sm font-medium text-un1t-text mb-1">New subject <span className="font-normal">(optional)</span></span>
            <input className={`${INPUT} w-full`} value={subject} maxLength={500}
              onChange={(e) => set({ subject: e.target.value })} placeholder={originalSubject || 'Reuses the original subject if left blank'} />
            <span className="block text-sm text-un1t-subtle mt-1">The subject the resend goes out with. Leave blank to reuse the original.</span>
          </label>
          <p className="text-sm text-un1t-subtle">People whose mail app opens every email for them (mostly Apple Mail) are left out, because we can&apos;t tell whether they read it.</p>
        </div>
      )}
    </div>
  )
}
