'use client'

// MIAHATCH.4 (Task 14, spec 6.5.1) — "What Mia can sell" at a un1t.online
// studio (Hatch Street). Staff pick the products Mia may offer a customer in
// WhatsApp, drag them into the order she offers them, and give each a one-line
// blurb. Saves through its own endpoint (GET/PUT /api/locations/[id]/mia-offers),
// not the settings Save: the offer list is rows, not a settings key.
//
// A private product (members-only plan) can be listed and is marked Private
// so nobody offers it by accident. An offer whose product has since gone
// inactive is flagged and must be removed before the list saves (the server
// refuses an unsellable product, and silently dropping it would hide the
// change). The Suggested starter is a DRAFT: it fills the list with the
// starter titles that exist at this studio and saves nothing.
//
// Staff-facing copy: no em or en dashes in any label.

import { useState, useEffect, useMemo } from 'react'
import {
  DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, closestCenter,
} from '@dnd-kit/core'
import {
  arrayMove, SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy, useSortable,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { GripVertical } from 'lucide-react'
import NoteStrip from '@/components/NoteStrip'
import { Button, Loading, Tag } from '@/components/ui'
import { ON_CARD } from '@/components/staff-form/parts'
import { CARD, CARD_TITLE, FULL, HINT, NOT_KNOWN } from './components/look'
import { MIA_OFFER_BLURB_MAX } from '@/lib/agent/mia-offer-limits'

// Exact titles, in the order Mia offers them.
export const SUGGESTED_STARTER_TITLES = Object.freeze([
  '1 Class Credit', '5 Class Pack', '10 Class Pack', 'The Monthly Foundation Membership',
])

function euro(cents) {
  const n = Number(cents)
  if (!Number.isFinite(n)) return ''
  const v = n / 100
  return `€${Number.isInteger(v) ? v : v.toFixed(2)}`
}
const priceLine = (o) => `${euro(o.price_cents)}${o.interval ? ` a ${o.interval}` : ''}`

function PrivateChip() {
  return <Tag tone="apricot">Private</Tag>
}

// A draft row: what the editor holds. `inactive` rows came from the server.
const fromOffer = (o) => ({
  id: o.un1t_product_row_id, title: o.title || 'Unknown product', price_cents: o.price_cents,
  interval: o.interval ?? null, private: !!o.private, blurb: o.blurb || '', inactive: !!o.inactive,
})
const fromProduct = (p) => ({
  id: p.id, title: p.title, price_cents: p.price_cents, interval: p.interval ?? null,
  private: !!p.private, blurb: '', inactive: false,
})

function OfferRow({ row, canEdit, onBlurb, onRemove }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: row.id, disabled: !canEdit })
  const style = { transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.6 : 1 }
  return (
    <li ref={setNodeRef} style={style} data-testid="offer-row"
      className="rounded-lg border border-un1t-border bg-un1t-bg p-3">
      <div className="flex flex-wrap items-center gap-2">
        {canEdit && (
          <button type="button" {...attributes} {...listeners} aria-label={`Drag ${row.title}`} title="Drag to reorder"
            className="-ml-2 grid h-11 w-9 cursor-grab touch-none place-items-center rounded-lg text-un1t-subtle hover:text-un1t-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-un1t-accent active:cursor-grabbing">
            <GripVertical size={18} aria-hidden="true" />
          </button>
        )}
        <span data-testid="offer-title" className="text-sm font-semibold text-un1t-text">{row.title}</span>
        <span className={HINT}>{priceLine(row)}</span>
        {row.private && <PrivateChip />}
        {row.inactive && <Tag tone="rose">Inactive, Mia will not offer it</Tag>}
        {canEdit && (
          <Button type="button" variant="ghost" size="sm" onClick={onRemove} aria-label={`Remove ${row.title}`} className="ml-auto max-md:h-11">Remove</Button>
        )}
      </div>
      <div className="mt-2">
        {canEdit ? (
          <>
            <input aria-label={`Blurb for ${row.title}`} maxLength={MIA_OFFER_BLURB_MAX} value={row.blurb}
              onChange={(e) => onBlurb(e.target.value)}
              placeholder="One line Mia can use to pitch it (optional)"
              className={FULL} />
            <p className={`mt-1 text-right ${HINT}`}>{row.blurb.length}/{MIA_OFFER_BLURB_MAX}</p>
          </>
        ) : (
          row.blurb && <p className={HINT}>{row.blurb}</p>
        )}
      </div>
    </li>
  )
}

export default function MiaOffersSection({ locationId, canEdit = false }) {
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [rows, setRows] = useState([])
  const [products, setProducts] = useState([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [savedAt, setSavedAt] = useState(null)

  const url = `/api/locations/${locationId}/mia-offers`

  function apply(data) {
    setRows((data.offers || []).map(fromOffer))
    setProducts(data.products || [])
  }

  useEffect(() => {
    if (!locationId) return undefined
    let cancelled = false
    ;(async () => {
      try {
        const res = await fetch(url).then((r) => r.json())
        if (cancelled) return
        if (res?.success && res.data) { apply(res.data); setLoadFailed(false) } else setLoadFailed(true)
      } catch {
        if (!cancelled) setLoadFailed(true)
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [url, locationId])

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const ids = useMemo(() => rows.map((r) => r.id), [rows])
  const available = products.filter((p) => !ids.includes(p.id))
  const starterMatches = SUGGESTED_STARTER_TITLES
    .map((t) => available.find((p) => p.title === t))
    .filter(Boolean)
  const hasInactive = rows.some((r) => r.inactive)

  function touch() { setSavedAt(null); setError(null) }
  function add(p) { touch(); setRows((rs) => [...rs, fromProduct(p)]) }
  function remove(id) { touch(); setRows((rs) => rs.filter((r) => r.id !== id)) }
  function setBlurb(id, blurb) { touch(); setRows((rs) => rs.map((r) => (r.id === id ? { ...r, blurb } : r))) }
  function addStarter() { touch(); setRows((rs) => [...rs, ...starterMatches.map(fromProduct)]) }
  function onDragEnd({ active, over }) {
    if (!over || active.id === over.id) return
    touch()
    setRows((rs) => {
      const from = rs.findIndex((r) => r.id === active.id)
      const to = rs.findIndex((r) => r.id === over.id)
      return from === -1 || to === -1 ? rs : arrayMove(rs, from, to)
    })
  }

  async function save() {
    setSaving(true); setError(null)
    try {
      const res = await fetch(url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ offers: rows.map((r) => ({ un1t_product_row_id: r.id, blurb: r.blurb.trim() })) }),
      })
      const json = await res.json().catch(() => null)
      if (res.ok && json?.success && json.data) { apply(json.data); setSavedAt(Date.now()) }
      else if (json?.error === 'product_not_sellable') {
        setError('One of these products can no longer be sold (inactive, free or not at this studio). Remove it and save again.')
      } else {
        setError(json?.error || 'Could not save. Nothing was changed.')
      }
    } catch {
      setError(NOT_KNOWN)
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className={`mt-5 ${CARD}`} data-testid="mia-offers-section">
      <h3 className={CARD_TITLE}>What Mia can sell</h3>
      <p className={`mb-4 mt-1 max-w-prose ${HINT}`}>
        The products Mia can offer a customer who wants to buy, in the order she offers them. Mia sends a
        payment link for the one they pick. Private products are members-only plans: list one only if Mia should offer it.
      </p>

      {loading && <Loading />}
      {!loading && loadFailed && (
        <NoteStrip>
          Could not load the offer list just now, so nothing is shown and nothing can be changed here until it loads.
        </NoteStrip>
      )}

      {!loading && !loadFailed && (
        <div className="space-y-5">
          {rows.length === 0 && <p className={HINT}>No offers yet. Mia will not offer to sell anything.</p>}

          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext items={ids} strategy={verticalListSortingStrategy}>
              <ul className="space-y-2">
                {rows.map((r) => (
                  <OfferRow key={r.id} row={r} canEdit={canEdit}
                    onBlurb={(v) => setBlurb(r.id, v)} onRemove={() => remove(r.id)} />
                ))}
              </ul>
            </SortableContext>
          </DndContext>

          {canEdit && (
            <div data-testid="offer-picker">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-semibold text-un1t-text">Add a product</h4>
                <Button type="button" variant="ghost" size="sm" className="max-md:h-11" onClick={addStarter} disabled={starterMatches.length === 0}>Suggested starter</Button>
              </div>
              {available.length === 0 ? (
                <p className={HINT}>Every active product is already listed.</p>
              ) : (
                <ul className="mt-1 divide-y divide-un1t-border border-y border-un1t-border">
                  {available.map((p) => (
                    <li key={p.id} className="flex flex-wrap items-center gap-2 py-1.5 text-sm">
                      <span className="text-un1t-text">{p.title}</span>
                      <span className={HINT}>{priceLine(p)}</span>
                      {p.private && <PrivateChip />}
                      <Button type="button" variant="secondary" size="sm" className={`ml-auto ${ON_CARD}`} onClick={() => add(p)} aria-label={`Add ${p.title}`}>Add</Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {error && <NoteStrip>{error}</NoteStrip>}
          {hasInactive && canEdit && <p className={HINT}>Remove the inactive offers to save.</p>}
          {canEdit && (
            <div className="flex flex-wrap items-center gap-3">
              <Button type="button" onClick={save} loading={saving} disabled={hasInactive}>{saving ? 'Saving…' : 'Save'}</Button>
              {savedAt && <Tag tone="mint">Saved</Tag>}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
