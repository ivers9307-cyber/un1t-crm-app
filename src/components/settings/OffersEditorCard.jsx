'use client'

// OFFERSEDIT.1 — the studio's sale offers: list, create and edit. Reads and
// writes /api/locations/[id]/offers. Owners and masters edit (the API says
// so in can_edit); everyone else who sees Offer sales reads. An offer that
// could not be sold shows why, and the API refuses to make it active.
import { useCallback, useEffect, useState } from 'react'
import { Plus, Pencil, AlertTriangle } from 'lucide-react'
import { Button, EmptyState, Field, Loading, Modal, PageHeader, Tag } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import NoteStrip from '@/components/NoteStrip'
import LoadProblem from '@/components/maintenance/LoadProblem'
import { LIST } from '@/components/requests/row-styles'
import { isoToLocalDatetime, localDatetimeToIso } from '@/lib/datetime-local'

const CATEGORY_LABELS = { membership: 'Membership', class_pack: 'Class pack', gift_card: 'Gift card' }
const input = `${INPUT} w-full`
const euro = (c) => (Number.isFinite(c) ? `€${(c / 100).toFixed(2)}` : '')

const EMPTY = {
  name: '', category: 'class_pack', bonus_headline: '', description: '', fine_print: '',
  price: '', active: false, starts_at: '', ends_at: '', sort: '0', stock_limit: '', un1t_product_id: '',
}

function toForm(o) {
  return {
    name: o.name, category: o.category, bonus_headline: o.bonus_headline, description: o.description || '',
    fine_print: o.fine_print || '', price: (o.price_cents / 100).toFixed(2), active: o.active,
    starts_at: o.starts_at ? isoToLocalDatetime(o.starts_at) : '', ends_at: o.ends_at ? isoToLocalDatetime(o.ends_at) : '',
    sort: String(o.sort ?? 0), stock_limit: o.stock_limit == null ? '' : String(o.stock_limit), un1t_product_id: o.un1t_product_id || '',
  }
}

/** The body the API takes, from the form. Exported for tests. */
export function bodyFromForm(f) {
  return {
    name: f.name.trim(), category: f.category, bonus_headline: f.bonus_headline.trim(),
    description: f.description, fine_print: f.fine_print,
    price_cents: Math.round(Number(f.price) * 100),
    active: !!f.active,
    ...(f.starts_at ? { starts_at: localDatetimeToIso(f.starts_at) } : {}),
    ends_at: f.ends_at ? localDatetimeToIso(f.ends_at) : null,
    sort: Number(f.sort) || 0,
    stock_limit: f.stock_limit === '' ? null : Number(f.stock_limit),
    un1t_product_id: f.un1t_product_id || null,
  }
}

export default function OffersEditorCard({ locationId }) {
  const [state, setState] = useState({ loading: true, error: null, data: null })
  const [editing, setEditing] = useState(null) // null | 'new' | offer

  const load = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: null }))
    try {
      const r = await fetch(`/api/locations/${locationId}/offers`)
      const j = await r.json()
      if (!r.ok || j.success === false) setState({ loading: false, error: j.error || `Could not load offers (${r.status})`, data: null })
      else setState({ loading: false, error: null, data: j.data })
    } catch (e) {
      setState({ loading: false, error: e.message || 'Network error', data: null })
    }
  }, [locationId])
  useEffect(() => { load() }, [load])

  const { loading, error, data } = state
  const canEdit = !!data?.can_edit
  const header = (
    <PageHeader
      title="Offers"
      context="What the studio sells on its offers page: packs, memberships and gift cards, with their price, dates and stock."
      action={canEdit && !error ? <Button type="button" icon={Plus} onClick={() => setEditing('new')} className="max-md:h-11">New offer</Button> : null}
    />
  )
  if (loading && !data) return <>{header}<Loading label="Loading offers…" /></>
  if (error) return <>{header}<LoadProblem what="The offers could not be loaded." detail={error} onRetry={load} /></>

  return (
    <div>
      {header}
      {!canEdit && <p className="mb-4 text-sm text-un1t-subtle">Only owners and masters can change offers.</p>}
      {data.offers.length === 0 ? (
        <EmptyState title="No offers yet" description="What you add here goes on sale on the offers page once it is active." />
      ) : (
        <ul className={LIST}>
          {data.offers.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3.5">
              <div className="min-w-0 flex-[1_1_240px]">
                <div className="flex flex-wrap items-center gap-2 font-semibold text-un1t-text">
                  {o.name}
                  <Tag tone={o.active ? 'mint' : 'neutral'}>{o.active ? 'Active' : 'Off'}</Tag>
                </div>
                <div className="mt-0.5 break-words text-sm tabular-nums text-un1t-subtle">
                  {CATEGORY_LABELS[o.category] || o.category} · {euro(o.price_cents)} · /{o.slug}
                </div>
                {o.problems?.map((p) => (
                  <p key={p.code} className="mt-1.5 flex items-start gap-1.5 text-sm text-tone-apricot-ink">
                    <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" /> {p.message}
                  </p>
                ))}
              </div>
              {canEdit && (
                <Button type="button" variant="secondary" size="sm" icon={Pencil} onClick={() => setEditing(o)} aria-label={`Edit ${o.name}`} className="max-md:h-11">Edit</Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <OfferForm
          locationId={locationId}
          offer={editing === 'new' ? null : editing}
          products={data.products}
          un1tStudio={data.platform === 'un1t_online'}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); load() }}
        />
      )}
    </div>
  )
}

function OfferForm({ locationId, offer, products, un1tStudio, onClose, onSaved }) {
  const [f, setF] = useState(offer ? toForm(offer) : EMPTY)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }))

  const product = products.find((p) => p.un1t_id === f.un1t_product_id) || null
  const priceCents = Math.round(Number(f.price) * 100)
  const mismatch = product && Number.isFinite(priceCents) && product.price_cents !== priceCents
  const needsProduct = un1tStudio && f.category !== 'gift_card'

  async function save(e) {
    e.preventDefault()
    setBusy(true); setError(null)
    try {
      const url = offer ? `/api/locations/${locationId}/offers/${offer.id}` : `/api/locations/${locationId}/offers`
      const r = await fetch(url, { method: offer ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(bodyFromForm(f)) })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setError(j.issues?.[0]?.message || j.error || `Could not save (${r.status})`)
        setBusy(false)
        return
      }
      onSaved()
    } catch (err) {
      setError(err.message || 'Network error'); setBusy(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={offer ? `Edit ${offer.name}` : 'New offer'}
      size="lg"
      footer={(
        <>
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" form="offer-form" loading={busy}>{offer ? 'Save' : 'Create offer'}</Button>
        </>
      )}
    >
      <form id="offer-form" onSubmit={save} className="space-y-4">
        <Field id="offer-name" label="Name" required>{(p) => <input {...p} className={input} value={f.name} onChange={set('name')} />}</Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="offer-category" label="Kind">
            {(p) => (
              <select {...p} className={input} value={f.category} onChange={set('category')}>
                {Object.entries(CATEGORY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            )}
          </Field>
          <Field id="offer-price" label="Price (€)" required>{(p) => <input {...p} type="number" min="0.01" step="0.01" className={input} value={f.price} onChange={set('price')} />}</Field>
        </div>
        <Field id="offer-bonus" label="Bonus headline" required hint="The line buyers see first, e.g. “10 classes free”.">{(p) => <input {...p} className={input} value={f.bonus_headline} onChange={set('bonus_headline')} />}</Field>
        <Field id="offer-description" label="Description">{(p) => <textarea {...p} rows={3} className={input} value={f.description} onChange={set('description')} />}</Field>
        <Field id="offer-fine-print" label="Fine print">{(p) => <textarea {...p} rows={2} className={input} value={f.fine_print} onChange={set('fine_print')} />}</Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="offer-starts" label="On sale from" hint="Your device's time. Blank = now.">{(p) => <input {...p} type="datetime-local" className={input} value={f.starts_at} onChange={set('starts_at')} />}</Field>
          <Field id="offer-ends" label="On sale until" hint="Blank = no end date.">{(p) => <input {...p} type="datetime-local" className={input} value={f.ends_at} onChange={set('ends_at')} />}</Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="offer-stock" label="Stock limit" hint="Blank = unlimited.">{(p) => <input {...p} type="number" min="1" className={input} value={f.stock_limit} onChange={set('stock_limit')} />}</Field>
          <Field id="offer-sort" label="Order on the page">{(p) => <input {...p} type="number" min="0" className={input} value={f.sort} onChange={set('sort')} />}</Field>
        </div>
        {(needsProduct || f.un1t_product_id) && (
          <Field id="offer-product" label="un1t.online product" hint={needsProduct ? 'Memberships and class packs here are sold through un1t.online.' : 'Only a membership or class pack can carry a product.'}>
            {(p) => (
              <select {...p} className={input} value={f.un1t_product_id} onChange={set('un1t_product_id')}>
                <option value="">None</option>
                {products.map((pr) => <option key={pr.un1t_id} value={pr.un1t_id}>{pr.title || pr.un1t_id} · {euro(pr.price_cents)}</option>)}
              </select>
            )}
          </Field>
        )}
        {mismatch && (
          <NoteStrip tone="apricot">The un1t.online product costs {euro(product.price_cents)}; buyers are turned away until the prices agree.</NoteStrip>
        )}
        <label className="flex min-h-[44px] items-center gap-2.5 text-sm text-un1t-text">
          <input type="checkbox" className="h-4 w-4 accent-un1t-accent" checked={f.active} onChange={set('active')} /> Active (on the offers page)
        </label>
        {error && <NoteStrip>{error}</NoteStrip>}
      </form>
    </Modal>
  )
}
