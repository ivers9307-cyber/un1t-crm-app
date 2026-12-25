'use client'
// RAFFLE.1 — the raffle page for a charity event, built for a tablet at the
// till: Sell (find the buyer, pick tickets, cash or card), Sales (totals and
// void) and Draw (prize by prize, with a full-screen view for the TV).
//
// Every action goes through /api/events/[id]/raffle/*. Nothing here creates or
// changes a contact: a buyer who isn't in the CRM is a guest on the sale.

import { useCallback, useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import { Search, UserPlus, Trophy, Maximize2, X, Minus, Plus, Settings, Trash2 } from 'lucide-react'
import { Button, ConfirmDialog, EmptyState, Field, Loading, Stat, Tag } from '@/components/ui'
import FormSection from '../FormSection'
import { INPUT, TEXT_LINK, chipClasses } from '../field-classes'
import { formatTicketNumber, formatTicketRange, formatTicketList, formatEuros, optionLabel, priceForQuantity } from '@/lib/raffle-format'

const FULL = `${INPUT} min-h-[44px] w-full`
const HINT = 'text-sm text-un1t-subtle'
const ERROR = 'rounded-lg bg-tone-rose px-3 py-2 text-sm text-tone-rose-ink'
const WARN = 'rounded-lg bg-tone-apricot px-3 py-2 text-sm text-tone-apricot-ink'
const BTN = 'max-md:min-h-[44px]'
const LIST = 'divide-y divide-un1t-border border-y border-un1t-border'
// A big till button that is either chosen or not.
const pick = (on) => clsx(
  'min-h-[50px] rounded-lg border px-3 text-base font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-un1t-accent',
  on ? 'border-un1t-accent bg-un1t-accent text-white' : 'border-un1t-border bg-un1t-bg text-un1t-text hover:border-un1t-muted',
)
const STEP = 'flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-un1t-border bg-un1t-bg text-un1t-text hover:border-un1t-muted'
const TABS = [
  { key: 'sell', label: 'Sell' },
  { key: 'sales', label: 'Sales' },
  { key: 'draw', label: 'Draw' },
]

async function api(url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    headers: { 'content-type': 'application/json', ...(opts.headers || {}) },
  })
  let body = null
  try { body = await res.json() } catch { body = null }
  if (!res.ok || !body?.success) {
    const err = new Error(body?.error || `Something went wrong (${res.status}). Try again.`)
    err.status = res.status
    throw err
  }
  return body.data
}

const newRequestId = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random()}`)

const EMAIL_LABEL = { sent: 'Email sent', suppressed: 'Email blocked (bounced)', failed: 'Email failed', skipped: 'No email' }

export default function RafflePanel({ raceId }) {
  const [state, setState] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [tab, setTab] = useState('sell')
  const [editing, setEditing] = useState(false)

  const reload = useCallback(async () => {
    try {
      setState(await api(`/api/events/${raceId}/raffle`))
      setLoadError('')
    } catch (e) {
      setLoadError(e.message)
    }
  }, [raceId])

  useEffect(() => { reload() }, [reload])

  if (loadError && !state) return <p role="alert" className={ERROR}>Could not load the raffle. {loadError}</p>
  if (!state) return <Loading label="Loading the raffle…" />

  if (!state.raffle) {
    return state.can_manage
      ? <RaffleSetup raceId={raceId} eventName={state.event?.name} onSaved={reload} />
      : <EmptyState title="No raffle on this event yet" description="Ask a manager to set one up." />
  }

  const { raffle, totals } = state
  if (editing) {
    return (
      <RaffleSetup
        raceId={raceId} raffle={raffle} onlineAvailable={!!state.online_available}
        onSaved={async () => { await reload(); setEditing(false) }}
        onCancel={() => setEditing(false)}
      />
    )
  }
  const optionsLine = (raffle.ticket_options || []).map((o) => optionLabel(o.tickets, o.price_cents)).join(' · ')
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-un1t-text">{raffle.name}</h2>
          <p className={HINT}>
            {formatEuros(raffle.ticket_price_cents, raffle.currency)} a ticket{optionsLine ? ` · ${optionsLine}` : ''} · {totals.tickets} sold · {formatEuros(totals.cents, raffle.currency)} raised
          </p>
        </div>
        {state.can_manage && (
          <Button variant="secondary" size="sm" className={BTN} icon={Settings} onClick={() => setEditing(true)}>Settings</Button>
        )}
      </div>
      <div className="mb-5 flex gap-2" role="tablist" aria-label="Raffle">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={clsx(chipClasses(tab === t.key), 'px-5 md:min-h-[44px]')}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'sell' && <SellPanel raceId={raceId} raffle={raffle} onSold={reload} />}
      {tab === 'sales' && <SalesPanel raceId={raceId} state={state} onChanged={reload} />}
      {tab === 'draw' && <DrawPanel raceId={raceId} state={state} onChanged={reload} />}
    </div>
  )
}

function RaffleSetup({ raceId, eventName, raffle = null, onlineAvailable = false, onSaved, onCancel }) {
  const [name, setName] = useState(raffle?.name || (eventName ? `${eventName} Raffle` : 'Raffle'))
  const [price, setPrice] = useState(raffle ? String(raffle.ticket_price_cents / 100) : '5')
  const [options, setOptions] = useState(
    (raffle?.ticket_options || []).map((o) => ({ tickets: String(o.tickets), price: String(o.price_cents / 100) })),
  )
  const [online, setOnline] = useState(!!raffle?.online_enabled)
  const [closesDate, setClosesDate] = useState(raffle?.online_closes_local?.date || '')
  const [closesTime, setClosesTime] = useState(raffle?.online_closes_local?.time || '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const setOption = (i, patch) => setOptions((list) => list.map((o, j) => (j === i ? { ...o, ...patch } : o)))

  async function save(e) {
    e.preventDefault()
    const cents = Math.round(Number(price) * 100)
    if (!Number.isFinite(cents) || cents < 1) { setError('Enter a ticket price.'); return }
    const ticketOptions = []
    for (const o of options) {
      if (!o.tickets && !o.price) continue
      const tickets = parseInt(o.tickets, 10)
      const priceCents = Math.round(Number(o.price) * 100)
      if (!Number.isInteger(tickets) || tickets < 2) { setError('Each option needs 2 or more tickets.'); return }
      if (!Number.isFinite(priceCents) || priceCents < 1) { setError(`Enter a price for the ${tickets}-ticket option.`); return }
      ticketOptions.push({ tickets, price_cents: priceCents })
    }
    if (new Set(ticketOptions.map((o) => o.tickets)).size !== ticketOptions.length) {
      setError('Each option needs a different number of tickets.'); return
    }
    if (online && (!closesDate || !closesTime)) { setError('Set when online sales close.'); return }
    setBusy(true)
    setError('')
    try {
      await api(`/api/events/${raceId}/raffle`, {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(), ticket_price_cents: cents, ticket_options: ticketOptions,
          ...(raffle && onlineAvailable ? {
            online_enabled: online,
            online_closes_date: closesDate || null,
            online_closes_time: closesTime || null,
          } : {}),
        }),
      })
      await onSaved()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={save} className="max-w-xl">
      <FormSection title={raffle ? 'Raffle settings' : 'Set up the raffle'}>
        <Field id="raffle-name" label="Raffle name">
          {(p) => <input {...p} type="text" className={FULL} value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />}
        </Field>
        <Field id="raffle-price" label="Price for one ticket (€)">
          {(p) => <input {...p} className={`${FULL} sm:w-44`} type="number" inputMode="decimal" min="0.01" step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} required aria-label="Price for one ticket" />}
        </Field>
        <div>
          <div className="mb-1 text-sm font-medium text-un1t-text green:text-[15px] green:font-semibold">Ticket options</div>
          <div className="space-y-2">
            {options.map((o, i) => (
              <div key={i} className="flex items-center gap-2">
                <input className={`${INPUT} min-h-[44px] w-24`} type="number" inputMode="numeric" min="2" max="500" placeholder="Tickets" aria-label={`Option ${i + 1} tickets`} value={o.tickets} onChange={(e) => setOption(i, { tickets: e.target.value })} />
                <span className={`shrink-0 ${HINT}`}>tickets for €</span>
                <input className={`${INPUT} min-h-[44px] w-24`} type="number" inputMode="decimal" min="0.01" step="0.01" placeholder="Price" aria-label={`Option ${i + 1} price`} value={o.price} onChange={(e) => setOption(i, { price: e.target.value })} />
                <Button variant="ghost" size="icon" className="max-md:h-11 max-md:w-11" icon={Trash2} aria-label={`Remove option ${i + 1}`} onClick={() => setOptions((list) => list.filter((_, j) => j !== i))} />
              </div>
            ))}
            <Button variant="secondary" size="sm" className={BTN} icon={Plus} onClick={() => setOptions((list) => [...list, { tickets: '', price: '' }])}>Add an option</Button>
          </div>
          <p className={`mt-2 ${HINT}`}>Any number of tickets is charged at the cheapest mix of these deals and single tickets (20 tickets with “10 for €20” is €40). Changes apply to new sales only.</p>
        </div>
        {raffle && onlineAvailable && (
          <div className="space-y-3 border-t border-un1t-border pt-4">
            <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 text-sm text-un1t-text md:min-h-0">
              <input type="checkbox" className="h-5 w-5 shrink-0 accent-un1t-accent" checked={online} onChange={(e) => setOnline(e.target.checked)} aria-label="Sell tickets online" />
              Sell tickets online on the event page
            </label>
            {online && (
              <div>
                <div className="mb-1 text-sm font-medium text-un1t-text green:text-[15px] green:font-semibold">Online sales close</div>
                <div className="flex flex-wrap gap-2">
                  <input className={`${INPUT} min-h-[44px] w-44`} type="date" aria-label="Online sales close date" value={closesDate} onChange={(e) => setClosesDate(e.target.value)} />
                  <input className={`${INPUT} min-h-[44px] w-32`} type="time" aria-label="Online sales close time" value={closesTime} onChange={(e) => setClosesTime(e.target.value)} />
                </div>
                <p className={`mt-1 ${HINT}`}>Online buyers pay by card on the event page and get their numbers by email. Online sales are up to 50 tickets each.</p>
              </div>
            )}
          </div>
        )}
        {error && <p className={ERROR} role="alert">{error}</p>}
        <div className="flex gap-2">
          <Button type="submit" className={BTN} loading={busy}>{raffle ? 'Save' : 'Create raffle'}</Button>
          {onCancel && <Button variant="ghost" className={BTN} onClick={onCancel}>Cancel</Button>}
        </div>
      </FormSection>
    </form>
  )
}

function SellPanel({ raceId, raffle, onSold }) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState([])
  const [searching, setSearching] = useState(false)
  const [searchFailed, setSearchFailed] = useState(false)
  const [buyer, setBuyer] = useState(null) // { contact_id?, name, email }
  const [guest, setGuest] = useState(null) // { name, email } while adding a guest
  const [quantity, setQuantity] = useState(1)
  const [method, setMethod] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(null)
  const requestId = useRef(newRequestId())

  useEffect(() => {
    const q = query.trim()
    if (q.length < 2 || buyer) { setResults([]); return }
    let live = true
    setSearching(true)
    setSearchFailed(false)
    const t = setTimeout(async () => {
      try {
        const data = await api(`/api/events/${raceId}/raffle/contacts?q=${encodeURIComponent(q)}`)
        if (live) setResults(data.contacts || [])
      } catch {
        if (live) { setResults([]); setSearchFailed(true) }
      } finally {
        if (live) setSearching(false)
      }
    }, 250)
    return () => { live = false; clearTimeout(t) }
  }, [query, raceId, buyer])

  function reset() {
    setQuery(''); setResults([]); setBuyer(null); setGuest(null)
    setQuantity(1); setMethod(null); setError('')
    requestId.current = newRequestId()
  }

  function pickContact(c) {
    setBuyer({ contact_id: c.id, name: c.name || '', email: c.email || '', needsEmail: !c.email })
    setResults([]); setGuest(null); setDone(null)
  }

  function confirmGuest() {
    if (!guest?.name?.trim() || !guest?.email?.trim()) { setError('A guest needs a name and an email.'); return }
    setBuyer({ contact_id: null, name: guest.name.trim(), email: guest.email.trim() })
    setGuest(null); setError('')
  }

  async function sell(e) {
    e.preventDefault()
    if (!buyer) { setError('Choose who is buying first.'); return }
    if (!buyer.email?.trim()) { setError('Enter an email for the tickets.'); return }
    if (!method) { setError('Choose cash or card.'); return }
    setBusy(true); setError('')
    try {
      const data = await api(`/api/events/${raceId}/raffle/sales`, {
        method: 'POST',
        body: JSON.stringify({
          request_id: requestId.current,
          contact_id: buyer.contact_id || null,
          buyer_name: buyer.name,
          buyer_email: buyer.email.trim(),
          quantity,
          payment_method: method,
        }),
      })
      setDone({ ...data.sale, buyer_name: buyer.name })
      reset()
      onSold()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const price = priceForQuantity(raffle, quantity)
  const total = price.cents
  const options = raffle.ticket_options || []

  return (
    <form onSubmit={sell} className="grid items-start gap-4 md:grid-cols-2">
      <FormSection title="1. Who is buying?">
        {buyer ? (
          <div className="rounded-lg bg-un1t-control p-3">
            <div className="break-words font-semibold text-un1t-text">{buyer.name}{buyer.contact_id ? '' : ' (guest)'}</div>
            {buyer.needsEmail ? (
              <input
                className={`${FULL} mt-2`} type="email" placeholder="Email for the tickets" aria-label="Email for the tickets"
                value={buyer.email} onChange={(e) => setBuyer({ ...buyer, email: e.target.value })}
              />
            ) : (
              <div className={`break-words ${HINT}`}>{buyer.email}</div>
            )}
            <Button variant="secondary" size="sm" className={`mt-2 ${BTN}`} onClick={() => setBuyer(null)}>Change</Button>
          </div>
        ) : guest ? (
          <div className="space-y-2">
            <input className={FULL} placeholder="Name" aria-label="Name" value={guest.name} onChange={(e) => setGuest({ ...guest, name: e.target.value })} autoFocus />
            <input className={FULL} type="email" placeholder="Email" aria-label="Email" value={guest.email} onChange={(e) => setGuest({ ...guest, email: e.target.value })} />
            <div className="flex gap-2">
              <Button variant="secondary" className={BTN} onClick={confirmGuest}>Use this guest</Button>
              <Button variant="ghost" className={BTN} onClick={() => setGuest(null)}>Cancel</Button>
            </div>
          </div>
        ) : (
          <>
            <div className="relative">
              <Search className="absolute left-3 top-3.5 h-4 w-4 text-un1t-subtle" aria-hidden="true" />
              <input
                className={`${FULL} pl-9`} placeholder="Search name, email or phone"
                value={query} onChange={(e) => { setQuery(e.target.value); setDone(null) }}
                aria-label="Search name, email or phone"
              />
            </div>
            {searching && <div className={HINT}>Searching…</div>}
            {results.length > 0 && (
              <ul className={LIST}>
                {results.map((c) => (
                  <li key={c.id}>
                    <button type="button" onClick={() => pickContact(c)} className="min-h-[44px] w-full rounded px-2 py-2.5 text-left hover:bg-un1t-control focus-visible:outline focus-visible:outline-2 focus-visible:outline-un1t-accent">
                      <span className="block font-semibold text-un1t-text">{c.name || '(no name)'}</span>
                      <span className={`block break-words ${HINT}`}>{[c.phone, c.email].filter(Boolean).join(' · ') || 'No phone or email'}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {query.trim().length >= 2 && !searching && results.length === 0 && (searchFailed
              ? <div role="alert" className={ERROR}>The search did not work. Try again, or add them as a guest.</div>
              : <div className={HINT}>No one found.</div>)}
            <Button variant="secondary" className={BTN} icon={UserPlus} onClick={() => setGuest({ name: query.includes('@') ? '' : query.trim(), email: query.includes('@') ? query.trim() : '' })}>
              Add as guest
            </Button>
          </>
        )}
      </FormSection>

      <FormSection title="2. Tickets and payment">
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-3">
          {[{ tickets: 1, price_cents: raffle.ticket_price_cents }, ...options].map((o) => (
            <button key={o.tickets} type="button" aria-pressed={quantity === o.tickets} onClick={() => setQuantity(o.tickets)} className={pick(quantity === o.tickets)}>
              {o.tickets === 1 ? `1 for ${formatEuros(o.price_cents, raffle.currency)}` : optionLabel(o.tickets, o.price_cents)}
            </button>
          ))}
        </div>
        <div>
          <div className={`mb-1 ${HINT}`}>Or any number:</div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" aria-label="One fewer" onClick={() => setQuantity((q) => Math.max(1, q - 1))} className={STEP}><Minus className="h-5 w-5" aria-hidden="true" /></button>
            <input
              className={`${INPUT} h-12 w-20 px-1 text-center text-xl font-bold`}
              type="number" inputMode="numeric" min="1" max="500" aria-label="Number of tickets"
              value={quantity} onChange={(e) => setQuantity(Math.min(500, Math.max(1, parseInt(e.target.value, 10) || 1)))}
            />
            <button type="button" aria-label="One more" onClick={() => setQuantity((q) => Math.min(500, q + 1))} className={STEP}><Plus className="h-5 w-5" aria-hidden="true" /></button>
            <div className="ml-auto text-right">
              <div className={HINT}>Total</div>
              <div className="text-2xl font-bold tabular-nums text-un1t-text">{formatEuros(total, raffle.currency)}</div>
              {price.label && <div className={HINT}>{price.label}</div>}
            </div>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {['cash', 'card'].map((m) => (
            <button key={m} type="button" aria-pressed={method === m} onClick={() => setMethod(m)} className={`capitalize ${pick(method === m)}`}>
              {m}
            </button>
          ))}
        </div>
        {!raffle.sales_open && <p className={WARN}>Sales are closed for this raffle.</p>}
        {error && <p className={ERROR} role="alert">{error}</p>}
        <Button type="submit" size="lg" className="w-full" loading={busy} disabled={!raffle.sales_open}>
          Sell {quantity} ticket{quantity === 1 ? '' : 's'} · {formatEuros(total, raffle.currency)}
        </Button>
        {done && (
          <div className={`rounded-lg p-3 text-sm ${done.email_status === 'sent' ? 'bg-tone-mint text-tone-mint-ink' : 'bg-tone-apricot text-tone-apricot-ink'}`} role="status">
            <div className="text-base font-bold">{formatTicketList(done.first_ticket, done.last_ticket)}</div>
            <div>{done.buyer_name} · {EMAIL_LABEL[done.email_status] || 'Email pending'}{done.email_status === 'sent' ? '' : ': tell them their numbers.'}</div>
          </div>
        )}
      </FormSection>
    </form>
  )
}

function SalesPanel({ raceId, state, onChanged }) {
  const { raffle, sales, totals, can_manage: canManage } = state
  const [filter, setFilter] = useState('')
  const [busyId, setBusyId] = useState(null)
  const [error, setError] = useState('')
  const [voiding, setVoiding] = useState(null) // the sale the dialog asks about
  const [reason, setReason] = useState('')
  const [voidError, setVoidError] = useState('')

  async function voidSale() {
    if (busyId) return
    const sale = voiding
    if (!reason.trim()) { setVoidError('Give a reason first.'); return }
    setBusyId(sale.id); setError('')
    try {
      await api(`/api/events/${raceId}/raffle/sales/${sale.id}/void`, { method: 'POST', body: JSON.stringify({ reason: reason.trim() }) })
      await onChanged()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusyId(null)
      setVoiding(null)
    }
  }

  const f = filter.trim().toLowerCase()
  const shown = f
    ? sales.filter((s) => `${s.buyer_name} ${s.buyer_email}`.toLowerCase().includes(f)
      || (Number(f.replace('#', '')) >= s.first_ticket && Number(f.replace('#', '')) <= s.last_ticket))
    : sales

  return (
    <>
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-4">
        <Stat label="Raised" value={formatEuros(totals.cents, raffle.currency)} />
        <Stat label="Tickets" value={totals.tickets} hint={`${totals.sales} sales`} />
        <Stat label="Cash" value={formatEuros(totals.cashCents, raffle.currency)} />
        <Stat label="Card" value={formatEuros(totals.cardCents, raffle.currency)} />
      </div>
      <input className={FULL} placeholder="Find a name, email or ticket number" aria-label="Find a name, email or ticket number" value={filter} onChange={(e) => setFilter(e.target.value)} />
      {error && <p role="alert" className={ERROR}>{error}</p>}
      {shown.length === 0 ? (
        <p className={`py-6 text-center ${HINT}`}>{sales.length === 0 ? 'No sales yet.' : 'No sale matches that search.'}</p>
      ) : (
        <ul className={LIST}>
          {shown.map((s) => (
            <li key={s.id} className="flex flex-col gap-2 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className={clsx('font-semibold tabular-nums', s.voided_at ? 'text-un1t-subtle line-through' : 'text-un1t-text')}>{formatTicketRange(s.first_ticket, s.last_ticket)}</span>
                  <span className="break-words text-un1t-text">{s.buyer_name}{s.contact_id ? '' : ' (guest)'}</span>
                  {s.channel === 'online' && <Tag tone="plum">Online</Tag>}
                  {s.voided_at
                    ? <Tag tone="rose">Voided{s.void_reason ? `: ${s.void_reason}` : ''}</Tag>
                    : <Tag tone={s.email_status === 'sent' ? 'mint' : 'apricot'}>{EMAIL_LABEL[s.email_status] || 'Email pending'}</Tag>}
                </p>
                <p className={`mt-0.5 break-words ${HINT}`}>
                  <span className="capitalize">{s.payment_method}</span> · {formatEuros(s.total_cents, raffle.currency)}{s.option_label ? ` (${s.option_label})` : ''}
                  {' · '}{new Date(s.created_at).toLocaleTimeString('en-IE', { hour: '2-digit', minute: '2-digit' })}
                  {s.buyer_email ? ` · ${s.buyer_email}` : ''}
                </p>
              </div>
              {canManage && !s.voided_at && (
                <Button variant="ghost" size="sm" className={`self-start sm:self-auto ${BTN}`} loading={busyId === s.id} onClick={() => { setReason(''); setVoidError(''); setVoiding(s) }}>Void</Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
      <ConfirmDialog
        open={!!voiding}
        title={voiding ? `Void ${formatTicketRange(voiding.first_ticket, voiding.last_ticket)} for ${voiding.buyer_name}?` : ''}
        confirmLabel="Void sale"
        danger
        busy={!!voiding && busyId === voiding.id}
        error={voidError}
        onConfirm={voidSale}
        onClose={() => setVoiding(null)}
      >
        <Field id="raffle-void-reason" label="Reason">
          {(p) => <input {...p} type="text" className={FULL} value={reason} onChange={(e) => { setReason(e.target.value); setVoidError('') }} onKeyDown={(e) => { if (e.key === 'Enter') voidSale() }} />}
        </Field>
      </ConfirmDialog>
    </>
  )
}

function DrawPanel({ raceId, state, onChanged }) {
  const { draws, can_manage: canManage, raffle } = state
  const [prize, setPrize] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [latest, setLatest] = useState(null)
  const [full, setFull] = useState(false)
  const [asking, setAsking] = useState(null) // the draw the dialog asks about
  const [note, setNote] = useState('')
  const [marking, setMarking] = useState(false)

  async function draw(e) {
    e?.preventDefault?.()
    if (!prize.trim()) { setError('Name the prize first.'); return }
    setBusy(true); setError('')
    try {
      const data = await api(`/api/events/${raceId}/raffle/draws`, { method: 'POST', body: JSON.stringify({ prize_name: prize.trim() }) })
      setLatest(data.draw)
      await onChanged()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function unclaimed() {
    if (marking) return
    const d = asking
    setMarking(true)
    try {
      await api(`/api/events/${raceId}/raffle/draws/${d.id}/unclaimed`, { method: 'POST', body: JSON.stringify(note.trim() ? { note: note.trim() } : {}) })
      setPrize(d.prize_name)
      await onChanged()
    } catch (err) {
      setError(err.message)
    } finally {
      setMarking(false)
      setAsking(null)
    }
  }

  return (
    <>
    <div className="space-y-4">
      <form onSubmit={draw} className="space-y-3">
        <div className="flex flex-wrap items-end gap-2">
          <Field id="raffle-prize" label="Prize" className="min-w-[12rem] flex-1">
            {(p) => <input {...p} type="text" className={FULL} placeholder="e.g. Hamper" value={prize} onChange={(e) => setPrize(e.target.value)} />}
          </Field>
          <Button type="submit" size="lg" icon={Trophy} loading={busy}>Draw</Button>
          <Button variant="secondary" size="lg" icon={Maximize2} onClick={() => setFull(true)}>Full screen</Button>
        </div>
        {error && <p className={ERROR} role="alert">{error}</p>}
      </form>

      {latest && <WinnerCard draw={latest} />}

      <section aria-labelledby="raffle-winners">
        <h3 id="raffle-winners" className="mb-2 text-base font-semibold text-un1t-text">Winners</h3>
        {draws.length === 0 ? (
          <p className={`py-6 text-center ${HINT}`}>No draws yet. Name a prize and press Draw.</p>
        ) : (
          <ol className={LIST}>
            {draws.map((d, i) => (
              <li key={d.id} className="flex flex-col gap-2 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
                <div className="flex min-w-0 gap-3">
                  <span className={`w-6 shrink-0 text-base ${HINT}`}>{i + 1}.</span>
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="break-words font-semibold text-un1t-text">{d.prize_name}</span>
                      {d.unclaimed_at && <Tag tone="apricot">Not claimed{d.unclaimed_note ? `: ${d.unclaimed_note}` : ''}</Tag>}
                    </p>
                    <p className={`mt-0.5 break-words ${HINT}`}>
                      <span className="font-semibold tabular-nums text-un1t-text">{formatTicketNumber(d.ticket_number)}</span> · {d.buyer_name}
                      {d.channel === 'online' && d.buyer_email ? <> · <a className={TEXT_LINK} href={`mailto:${d.buyer_email}`}>{d.buyer_email}</a></> : null}
                    </p>
                  </div>
                </div>
                {!d.unclaimed_at && canManage && (
                  <Button variant="ghost" size="sm" className={`self-start sm:self-auto ${BTN}`} onClick={() => { setNote(''); setAsking(d) }}>Not claimed</Button>
                )}
              </li>
            ))}
          </ol>
        )}
      </section>

    </div>
      <ConfirmDialog
        open={!!asking}
        title={asking ? `Mark ${formatTicketNumber(asking.ticket_number)} (${asking.prize_name}) as not claimed?` : ''}
        confirmLabel="Mark as not claimed"
        busy={marking}
        onConfirm={unclaimed}
        onClose={() => setAsking(null)}
      >
        <Field id="raffle-unclaimed-note" label="Note (optional)">
          {(p) => <input {...p} type="text" className={FULL} value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') unclaimed() }} />}
        </Field>
      </ConfirmDialog>

      {full && (
        <div className="fixed inset-0 z-50 flex flex-col bg-un1t-text text-un1t-bg">
          <div className="flex items-center justify-between p-6">
            <div className="text-2xl font-semibold opacity-80">{raffle.name}</div>
            <button type="button" onClick={() => setFull(false)} aria-label="Close full screen" className="h-12 w-12 flex items-center justify-center rounded-full bg-un1t-bg/10"><X className="h-6 w-6" /></button>
          </div>
          <div className="flex-1 flex flex-col items-center justify-center text-center px-6">
            {latest ? (
              <>
                <div className="text-3xl md:text-5xl opacity-80 mb-6">{latest.prize_name}</div>
                <div className="text-[22vw] md:text-[16vw] leading-none font-bold tabular-nums">{formatTicketNumber(latest.ticket_number)}</div>
                <div className="text-4xl md:text-6xl mt-6 font-semibold">{latest.winner_display}</div>
              </>
            ) : (
              <div className="text-4xl opacity-60">Ready to draw</div>
            )}
          </div>
          <form onSubmit={draw} className="flex flex-wrap gap-3 p-6 justify-center">
            <input className="h-14 w-80 max-w-full rounded-lg bg-un1t-bg/10 px-4 text-xl text-un1t-bg placeholder:text-un1t-bg/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-un1t-bg" placeholder="Prize" value={prize} onChange={(e) => setPrize(e.target.value)} aria-label="Prize" />
            <button type="submit" disabled={busy} className="h-14 px-10 rounded-lg bg-un1t-bg text-un1t-text text-xl font-semibold disabled:opacity-50">{busy ? 'Drawing…' : 'Draw'}</button>
            {error && <p role="alert" className={`w-full text-center ${ERROR}`}>{error}</p>}
          </form>
        </div>
      )}
    </>
  )
}

function WinnerCard({ draw }) {
  return (
    <div className="rounded-xl border-2 border-un1t-accent bg-un1t-surface p-6 text-center">
      <div className={HINT}>{draw.prize_name}</div>
      <div className="my-2 text-6xl font-bold tabular-nums text-un1t-text">{formatTicketNumber(draw.ticket_number)}</div>
      <div className="text-xl text-un1t-text">{draw.buyer_name}</div>
    </div>
  )
}
