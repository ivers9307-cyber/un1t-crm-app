'use client'

import Link from 'next/link'
import { TEXT_LINK, chipClasses } from '@/components/field-classes'
import { PILES } from './review-status'

export function ForwardingAddresses({ locations }) {
  if (!locations.length) return null
  return (
    <div className="space-y-2">
      <h2 className="text-base font-bold text-un1t-text">Forward an invoice by email</h2>
      <ul className="divide-y divide-un1t-border text-sm">
        {locations.map((l) => (
          <li key={l.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 py-2">
            <span className="font-medium text-un1t-text">{l.name}</span>
            {l.invoices_inbound_slug ? (
              <span className="select-all break-all text-un1t-subtle">{l.invoices_inbound_slug}-invoices@mail.un1tdublin.com</span>
            ) : (
              <Link href={`/settings/locations/${l.id}`} className={`${TEXT_LINK} inline-flex min-h-[44px] items-center md:min-h-0`}>Set up an address</Link>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

// ONESCREEN.1 — the piles, in the toolbar. `counts` is null when the list
// could not be read: no number, rather than 0.
export function PileTabs({ active, counts, onChoose }) {
  return (
    <div role="group" aria-label="Which invoices to show" className="flex flex-wrap items-center gap-2">
      {PILES.map((p) => (
        <button key={p.key} type="button" aria-pressed={active === p.key} onClick={() => onChoose(p.key)} className={chipClasses(active === p.key)}>
          {p.label}{counts && <> <span className="tabular-nums">{counts[p.key]}</span></>}
        </button>
      ))}
    </div>
  )
}
