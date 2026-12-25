// HOSTSETUP.1 — the "Get set up" list on the host portal home. Renders what
// hostSetupChecklist (src/lib/host-setup-checklist.js) worked out; decides
// nothing itself. No hooks: the home page (a server component) renders it,
// and only the Stripe button inside is a client component.

import Link from 'next/link'
import { Check, Circle, Info } from 'lucide-react'
import HostStripeSetupButton from '@/components/host/HostStripeSetupButton'
import { HOST_BTN_SM, HOST_EYEBROW, HOST_HINT, HOST_LIST, HOST_META } from '@/components/host/host-ui'

function Mark({ item }) {
  if (item.info) return <Info size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-host-hint" />
  return item.done
    ? <Check size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-host-ok" />
    : <Circle size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-host-hint" />
}

export default function HostSetupChecklist({ checklist, viewOnly = false }) {
  if (!checklist?.show) return null
  return (
    <section className="mt-8" aria-labelledby="host-setup-heading">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 id="host-setup-heading" className={HOST_EYEBROW}>Get set up</h2>
        <p className={HOST_META}>{checklist.done} of {checklist.total} done</p>
      </div>
      <ul className={HOST_LIST}>
        {checklist.items.map((item) => (
          <li key={item.key} id={`setup-${item.key}`} className="flex gap-3 px-4 py-3">
            <Mark item={item} />
            <div className="min-w-0 flex-1">
              <p className={`text-sm font-medium ${item.done ? 'text-host-hint' : 'text-host-text'}`}>
                {item.title}
                <span className="sr-only">{item.info ? '' : item.done ? ' (done)' : ' (to do)'}</span>
              </p>
              {item.detail ? <p className={`${HOST_HINT} mt-0.5 break-words`}>{item.detail}</p> : null}
              {item.reasons?.length > 0 && (
                <ul className={`${HOST_HINT} mt-1 list-disc space-y-0.5 pl-5`}>
                  {item.reasons.map((r, i) => <li key={`${r.code}-${i}`}>{r.message}</li>)}
                </ul>
              )}
              {!item.done && item.action === 'stripe' && (
                <div className="mt-2"><HostStripeSetupButton label={item.actionLabel} viewOnly={viewOnly} /></div>
              )}
              {!item.done && item.href && (
                <div className="mt-2"><Link href={item.href} className={HOST_BTN_SM}>{item.hrefLabel || 'Open'}</Link></div>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
