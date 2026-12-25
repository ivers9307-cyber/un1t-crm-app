'use client'

// PAGES.1 — the studio half of each offer type, as StudioOfferRow edits it:
// one small field group per block type over a flat `fields` map (every value
// a string while it is edited; offerFromFields turns it into the row's
// `offer`). The Glofox plan list and the un1t.online products are loaded per
// studio from the studio's own endpoints (glofox-memberships, un1t-online),
// and since WAYSIN.4 the corp promos too (corp-promos?live=1: the studio's
// own rows of public.corp_promos, never the code seed).

import { useEffect, useState } from 'react'
import { STUDIO_OFFER_KEYS } from '@/lib/landing-page-offers'
import { buildTrialOptions } from '@/lib/glofox-trial-options'
import { centsToEuros, eurosToCents } from '@/lib/price-format'
import { DEFAULT_MIN_NOTICE_HOURS } from '@/lib/manual-timetable'
import { INPUT } from '@/components/field-classes'
import { Field, HINT, Input, Select, Textarea, TICK } from '@/components/landing-pages/fields'
import { TimetableReadBack } from '@/components/landing-pages/timetable-read-back'

const NUMBER_KEYS = new Set(['price_cents', 'duration_days', 'min_notice_hours'])
const RAW_TEXT_KEYS = new Set(['timetable', 'class_keywords'])
// SALEPAGE.1 — a list held as comma-joined ids while it is edited.
const LIST_KEYS = new Set(['offer_ids'])

/** A row's stored offer as editable strings (price shown in euros). */
export function fieldsFromOffer(blockType, offer) {
  const out = {}
  for (const key of STUDIO_OFFER_KEYS[blockType] || []) {
    const v = offer?.[key]
    if (v === undefined || v === null) continue
    out[key] = LIST_KEYS.has(key) ? (Array.isArray(v) ? v.join(',') : '') : key === 'price_cents' ? centsToEuros(v) || String(v) : String(v)
  }
  return out
}

/**
 * The `offer` a save sends: the type's studio keys that hold a value (a blank
 * is no value), numbers as numbers. A number field that does not read as one
 * goes as typed, so the API's validation names it.
 */
export function offerFromFields(blockType, fields) {
  const out = {}
  for (const key of STUDIO_OFFER_KEYS[blockType] || []) {
    const raw = fields?.[key]
    if (typeof raw !== 'string' || raw.trim() === '') continue
    if (LIST_KEYS.has(key)) {
      out[key] = raw.split(',').map((x) => x.trim()).filter(Boolean)
      continue
    }
    if (NUMBER_KEYS.has(key)) {
      const n = Number(raw.trim())
      out[key] = !Number.isFinite(n) ? raw : key === 'price_cents' ? eurosToCents(raw) : n
    } else {
      out[key] = RAW_TEXT_KEYS.has(key) ? raw : raw.trim()
    }
  }
  return out
}

function useCatalogue(url, pick) {
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(false)
  // A failed read is said, never shown as an empty list.
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!url) return
    let alive = true
    setLoading(true)
    setFailed(false)
    fetch(url, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!alive) return
        if (j && j.success !== false) setItems(pick(j))
        else setFailed(true)
      })
      .catch(() => { if (alive) setFailed(true) })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [url]) // eslint-disable-line react-hooks/exhaustive-deps
  return { items, loading, failed }
}

const pickMemberships = (j) => j.memberships || j.data || []
const pickProducts = (j) => (Array.isArray(j.data?.paid_products) ? j.data.paid_products : [])

// The Glofox plan picker: one `${membershipId}:${planCode}` value written to
// two keys. The saved pair stays selectable before the list loads.
function TrialPlanPicker({ row, load, fields, set, idKey, codeKey, hint, emptyLabel }) {
  const url = load && row.membership_source !== 'un1t_online' ? `/api/locations/${row.location_id}/glofox-memberships` : null
  const { items, loading, failed } = useCatalogue(url, pickMemberships)
  const value = fields[idKey] && fields[codeKey] ? `${fields[idKey]}:${fields[codeKey]}` : ''
  const options = buildTrialOptions(items, value)
  const onChange = (v) => {
    const [mid, pc] = v ? v.split(':') : ['', '']
    set({ [idKey]: mid || '', [codeKey]: pc || '' })
  }
  if (row.membership_source === 'un1t_online') {
    return <p className={HINT}>This studio books through un1t.online; Glofox plans do not apply.</p>
  }
  return (
    <Field label="Glofox trial plan" hint={loading ? 'Loading Glofox products…' : failed ? `We couldn’t load this studio’s Glofox plans, so only the saved one is listed. ${hint}` : hint}>
      <Select aria-label="Glofox trial plan" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{emptyLabel}</option>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </Select>
    </Field>
  )
}

function Text({ label, k, fields, set, hint, maxLength = 200, placeholder }) {
  return (
    <Field label={label} hint={hint}>
      <Input ariaLabel={label} value={fields[k] || ''} onChange={(v) => set({ [k]: v })} maxLength={maxLength} placeholder={placeholder} />
    </Field>
  )
}

function PaidTrialFields({ row, load, fields, set }) {
  const un1t = row.membership_source === 'un1t_online'
  const url = load && un1t ? `/api/locations/${row.location_id}/un1t-online` : null
  const { items: products, loading, failed } = useCatalogue(url, pickProducts)
  const productId = fields.un1t_product_id || ''
  return (
    <>
      {un1t ? (
        <Field label="un1t.online product" hint={loading ? 'Loading un1t.online products…' : failed ? 'We couldn’t load this studio’s un1t.online products, so only the saved one is listed.' : "The price buyers see is the product's live price."}>
          <Select aria-label="un1t.online product" value={productId} onChange={(e) => set({ un1t_product_id: e.target.value })}>
            <option value="">Not set (sells nothing here)</option>
            {productId && !products.some((p) => p.un1t_id === productId) && <option value={productId}>{productId}</option>}
            {products.map((p) => <option key={p.un1t_id} value={p.un1t_id}>{`${p.title} · €${centsToEuros(p.price_cents)}`}</option>)}
          </Select>
        </Field>
      ) : (
        <>
          <TrialPlanPicker row={row} load={load} fields={fields} set={set} idKey="membership_id" codeKey="plan_code" emptyLabel="Not set (sells nothing here)"
            hint="REQUIRED. A €0 plan in Glofox for this trial (the money is taken here, not by Glofox)." />
          <Text label="Price (€)" k="price_cents" fields={fields} set={set} maxLength={10} placeholder="39" hint="What the buyer pays, taken by the studio's payment rail." />
          <Text label="Trial length (days)" k="duration_days" fields={fields} set={set} maxLength={3} placeholder="14" />
        </>
      )}
      <Text label="Product name" k="product_name" fields={fields} set={set} maxLength={80} hint="On the checkout line, the receipt and the confirmation email." />
      <Text label="Studio label on the picker" k="studio_label" fields={fields} set={set} maxLength={60} hint="The name on this studio's choice card. Blank shows the studio's own name." />
    </>
  )
}

// The typed-in timetable, with its hints and its read-back.
function TimetableFields({ fields, set }) {
  const text = fields.timetable || ''
  return (
    <div className="space-y-4 border-t border-un1t-border pt-4">
      <p className={HINT}>
        Typed-in timetable: only used when this studio has no Glofox connection. Visitors pick one of these times and leave their details; each request appears in Approvals for staff to book by hand. A studio on un1t.online ignores the timetable and the first bookable date, but the minimum notice still applies.
      </p>
      <Field label="Weekly timetable" hint="One line per class: day, time, class name. Several days or times can share a line, e.g. “Mon-Fri 06:15, 07:15 Strength” or “Sat 9am Conditioning”.">
        <Textarea ariaLabel="Weekly timetable" value={text} onChange={(v) => set({ timetable: v })} maxLength={4000} rows={5} placeholder={'Mon-Fri 06:15 Strength\nSat 09:00 Strength'} />
        <TimetableReadBack text={text} />
      </Field>
      <Field label="First bookable date" hint="Optional. No class before this date is offered, e.g. the studio's opening day.">
        <input type="date" aria-label="First bookable date" value={fields.timetable_start_date || ''} onChange={(e) => set({ timetable_start_date: e.target.value })} className={`${INPUT} w-full`} />
      </Field>
      <Text label="Minimum notice (hours)" k="min_notice_hours" fields={fields} set={set} maxLength={3} placeholder={String(DEFAULT_MIN_NOTICE_HOURS)}
        hint={`A class starting sooner than this is not offered, so staff have time to book it by hand. Blank = ${DEFAULT_MIN_NOTICE_HOURS} hours.`} />
    </div>
  )
}

function ClassFunnelFields({ row, load, fields, set }) {
  return (
    <>
      <TrialPlanPicker row={row} load={load} fields={fields} set={set} idKey="trial_membership_id" codeKey="trial_plan_code" emptyLabel="Use the studio default"
        hint="Which Glofox membership and plan a new member gets on booking. Leave on the studio default unless this page grants a different intro offer." />
      <Text label="Price (€)" k="price_cents" fields={fields} set={set} maxLength={10} placeholder="e.g. 29" hint="Blank for a free trial. If set, the funnel charges this; the studio's payment rail must be set up." />
      <Text label="Free-consult upsell" k="consult_slug" fields={fields} set={set} placeholder="free-un1t-consultation" hint="Optional. The booking type offered after a class is booked, by its slug. Blank for no upsell." />
      <TimetableFields fields={fields} set={set} />
    </>
  )
}

function CampaignFunnelFields({ row, load, fields, set }) {
  return (
    <>
      <TrialPlanPicker row={row} load={load} fields={fields} set={set} idKey="trial_membership_id" codeKey="trial_plan_code" emptyLabel="Not set (takes no bookings here)"
        hint="REQUIRED. The plan put on a new person's account before their booking. It never falls back to the studio's default trial." />
      <Field label="Classes offered (keywords)" hint="One per line. A class is offered only when its name contains any of them (case does not matter). Empty offers nothing.">
        <Textarea ariaLabel="Classes offered (keywords)" value={fields.class_keywords || ''} onChange={(v) => set({ class_keywords: v })} maxLength={200} rows={2} placeholder="50+" />
      </Field>
    </>
  )
}

/**
 * The studio's live promos (GET /api/locations/<id>/corp-promos?live=1).
 * `load` false fetches nothing (a read-only row). A failed read is an error,
 * never an empty list that would read as "this studio has no promos".
 * @returns {{ promos: object[] | null, loading: boolean, error: string | null }}
 */
export function useStudioCorpPromos(locationId, load) {
  const url = load && locationId ? `/api/locations/${locationId}/corp-promos?live=1` : null
  const [state, setState] = useState({ promos: null, loading: Boolean(url), error: null })
  useEffect(() => {
    if (!url) { setState({ promos: null, loading: false, error: null }); return undefined }
    let alive = true
    setState({ promos: null, loading: true, error: null })
    fetch(url, { cache: 'no-store' })
      .then(async (r) => ({ r, j: await r.json().catch(() => null) }))
      .then(({ r, j }) => {
        if (!alive) return
        if (!r.ok || !j || j.success === false || !Array.isArray(j.data?.promos)) {
          setState({ promos: null, loading: false, error: "Could not load this studio's promos." })
          return
        }
        setState({ promos: j.data.promos, loading: false, error: null })
      })
      .catch(() => { if (alive) setState({ promos: null, loading: false, error: "Could not load this studio's promos." }) })
    return () => { alive = false }
  }, [url])
  return state
}

function CorpPromoFields({ row, load, fields, set, corpPromos }) {
  // The page studio's own live promos. StudioOfferRow loads them once (its
  // readiness hint needs them too) and passes them down; on its own this
  // group loads them itself.
  const own = useStudioCorpPromos(row?.location_id, corpPromos ? false : load)
  const { promos, loading, error } = corpPromos || own
  const key = fields.promo_key || ''
  const list = Array.isArray(promos) ? promos : []
  const hint = loading ? 'Loading…' : error || 'The credits and their expiry are set per promo in Settings → Promos.'
  return (
    <Field label="Promo" hint={hint}>
      <Select aria-label="Promo" value={key} onChange={(e) => set({ promo_key: e.target.value })} disabled={loading}>
        {loading ? <option value={key}>Loading…</option> : <option value="">Not set</option>}
        {!loading && key && !list.some((p) => p.key === key) && <option value={key}>{key}</option>}
        {!loading && list.map((p) => <option key={p.key} value={p.key}>{`${p.name || p.key} · ${p.credits} credits`}</option>)}
      </Select>
    </Field>
  )
}

// SALEPAGE.1 — which of the studio's offers (Settings > Offers) the sale page
// lists, in the studio's own order. An offer that could not be sold (switched
// off, or not set up for its payment) cannot be picked.
const pickOffers = (j) => (Array.isArray(j.data?.offers) ? j.data.offers : [])
function SaleOffersFields({ row, load, fields, set }) {
  const url = load ? `/api/locations/${row.location_id}/offers` : null
  const { items, loading, failed } = useCatalogue(url, pickOffers)
  const chosen = (fields.offer_ids || '').split(',').filter(Boolean)
  const toggle = (id, on) => {
    const next = on ? [...chosen, id] : chosen.filter((x) => x !== id)
    // Keep the studio's own order (Settings > Offers), whatever order they were ticked in.
    const order = new Map(items.map((o, i) => [o.id, i]))
    next.sort((a, b) => (order.get(a) ?? 1e9) - (order.get(b) ?? 1e9))
    set({ offer_ids: next.join(',') })
  }
  const hint = loading ? 'Loading…' : failed ? 'We couldn’t load this studio’s offers, so they can’t be changed here. What is saved stays as it is. Reload the page to try again.' : items.length === 0 ? 'No offers at this studio yet: add them in Settings → Offers.' : 'Edit the offers themselves in Settings → Offers.'
  return (
    <Field label="Offers to show" hint={hint}>
      <div>
        {items.map((o) => {
          const sellable = o.active && !(o.problems || []).length
          const on = chosen.includes(o.id)
          return (
            <label key={o.id} className={`flex min-h-[44px] flex-wrap items-center gap-2.5 text-sm md:min-h-[32px] ${sellable || on ? 'text-un1t-text' : 'text-un1t-subtle'}`}>
              <input type="checkbox" className={TICK} checked={on} disabled={!sellable && !on} onChange={(e) => toggle(o.id, e.target.checked)} />
              <span>{o.name}</span>
              {!o.active && <span className="text-un1t-subtle">(off)</span>}
              {o.active && (o.problems || []).length > 0 && <span className="text-tone-apricot-ink">(cannot be sold yet)</span>}
            </label>
          )
        })}
      </div>
    </Field>
  )
}

const FIELD_GROUPS = {
  paid_trial: PaidTrialFields,
  class_funnel: ClassFunnelFields,
  campaign_funnel: CampaignFunnelFields,
  corp_promo: CorpPromoFields,
  sale_offers: SaleOffersFields,
}

/** The block type's studio field group; `load` false fetches no catalogue. */
export function StudioOfferFields({ blockType, row, load, fields, set, corpPromos }) {
  const Group = FIELD_GROUPS[blockType]
  return Group ? <Group row={row} load={load} fields={fields} set={set} corpPromos={corpPromos} /> : null
}
