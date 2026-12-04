'use client'

// TRIALPRODUCTS.2 — which products are TRIALS at this studio (Settings →
// Locations → <name> → Details, below the Programmes board rules). An owner
// ticks Glofox memberships (or single plans of one) or un1t.online products;
// the morning sales brief flags anyone who buys one while the trial lasts.
// Reads + writes via /api/locations/[id]/trial-products
// (locations.settings.trial_products). Read-only for anyone the route would
// refuse: the GET says who may edit (can_edit), as on ProgrammeBoardRulesCard.

import { useEffect, useMemo, useState } from 'react'
import { Check, AlertTriangle } from 'lucide-react'
import { Button, Card, Field, Loading } from '@/components/ui'
import { trialProductKey, MAX_TRIAL_PRODUCTS, TRIAL_DAYS_MIN, TRIAL_DAYS_MAX } from '@/lib/trial-products-shape'

const LOAD_FAILED = 'Could not load the trial products'
const SAVE_FAILED = 'Could not save'

// The Days box holds text; empty means "use the platform's own expiry".
const daysText = (days) => (days == null ? '' : String(days))
const daysValid = (value) => {
  const t = String(value ?? '').trim()
  if (t === '') return true
  if (!/^\d+$/.test(t)) return false
  const n = Number(t)
  return n >= TRIAL_DAYS_MIN && n <= TRIAL_DAYS_MAX
}
const daysValue = (value) => {
  const t = String(value ?? '').trim()
  return t === '' ? null : Number(t)
}

// Saved list → { key: { platform, product_id, plan_code, days: text } }.
function toEntries(products) {
  const out = {}
  for (const p of Array.isArray(products) ? products : []) {
    out[trialProductKey(p)] = { platform: p.platform, product_id: p.product_id, plan_code: p.plan_code ?? null, days: daysText(p.days) }
  }
  return out
}

// Options → one group per product: the product's own row, then its plans.
function toGroups(options, platform) {
  const groups = new Map()
  for (const o of Array.isArray(options) ? options : []) {
    const row = { ...o, plan_code: o.plan_code ?? null, platform, key: trialProductKey({ ...o, platform }) }
    if (!groups.has(o.product_id)) groups.set(o.product_id, { product_id: o.product_id, head: null, plans: [] })
    const group = groups.get(o.product_id)
    if (row.plan_code === null) group.head = row
    else group.plans.push(row)
  }
  return [...groups.values()]
}

// What is sent: a plan of a membership ticked as a whole is already covered.
function toProducts(entries) {
  const list = Object.values(entries)
  const whole = new Set(list.filter((e) => e.plan_code === null).map((e) => `${e.platform}:${e.product_id}`))
  return list
    .filter((e) => e.plan_code === null || !whole.has(`${e.platform}:${e.product_id}`))
    .map((e) => ({ platform: e.platform, product_id: e.product_id, plan_code: e.plan_code, days: daysValue(e.days) }))
}

const snapshot = (entries) => JSON.stringify(
  toProducts(entries).map((p) => [trialProductKey(p), p.days]).sort((a, b) => a[0].localeCompare(b[0])),
)

export default function TrialProductsCard({ locationId }) {
  const [loading, setLoading] = useState(true)
  const [platform, setPlatform] = useState(null)
  const [options, setOptions] = useState([])
  const [canEdit, setCanEdit] = useState(false)
  const [entries, setEntries] = useState({})
  const [saved, setSaved] = useState('[]')
  const [saving, setSaving] = useState(false)
  const [savedFlash, setSavedFlash] = useState(false)
  const [error, setError] = useState(null)

  function apply(data) {
    const next = toEntries(data.products)
    setPlatform(data.platform ?? null)
    setOptions(Array.isArray(data.options) ? data.options : [])
    setCanEdit(Boolean(data.can_edit))
    setEntries(next)
    setSaved(snapshot(next))
  }

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    fetch(`/api/locations/${locationId}/trial-products`)
      .then((r) => r.json())
      .then((j) => {
        if (cancelled) return
        if (!j?.success) { setError(j?.error || LOAD_FAILED); return }
        apply(j.data)
      })
      .catch((e) => { if (!cancelled) setError(e?.message || LOAD_FAILED) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [locationId])

  const groups = useMemo(() => toGroups(options, platform), [options, platform])
  const optionKeys = useMemo(() => new Set(groups.flatMap((g) => [g.head, ...g.plans]).filter(Boolean).map((r) => r.key)), [groups])
  // Saved entries that match nothing the platform still has.
  const stale = Object.entries(entries).filter(([key]) => !optionKeys.has(key))

  const products = toProducts(entries)
  const invalidDays = Object.values(entries).some((e) => !daysValid(e.days))
  const tooMany = products.length > MAX_TRIAL_PRODUCTS
  const dirty = snapshot(entries) !== saved
  const locked = !canEdit || saving

  function toggle(row, group) {
    setEntries((current) => {
      const next = { ...current }
      if (next[row.key]) { delete next[row.key]; return next }
      next[row.key] = { platform: row.platform, product_id: row.product_id, plan_code: row.plan_code, days: '' }
      // The whole membership covers its plans: their own ticks go.
      if (row.plan_code === null && group) for (const plan of group.plans) delete next[plan.key]
      return next
    })
  }
  const setDays = (key, value) => setEntries((current) => (current[key] ? { ...current, [key]: { ...current[key], days: value } } : current))
  const remove = (key) => setEntries((current) => {
    const next = { ...current }
    delete next[key]
    return next
  })

  async function save() {
    if (invalidDays || tooMany) return
    setSaving(true); setError(null)
    try {
      const res = await fetch(`/api/locations/${locationId}/trial-products`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ products }),
      })
      const j = await res.json()
      if (!j?.success) { setError(j?.error || SAVE_FAILED); return }
      apply(j.data)
      setSavedFlash(true)
      setTimeout(() => setSavedFlash(false), 2000)
    } catch (e) {
      setError(e?.message || SAVE_FAILED)
    } finally {
      setSaving(false)
    }
  }

  // One tick row; `covered` is a plan under a membership ticked as a whole.
  function renderRow(row, group, { indent = false, covered = false } = {}) {
    const entry = entries[row.key]
    const ticked = Boolean(entry)
    const boxId = `trial-product-${row.key}`
    const bad = ticked && !daysValid(entry.days)
    return (
      <li key={row.key} className={indent ? 'ml-7' : undefined}>
        <div className="flex items-start gap-2">
          <input
            id={boxId}
            type="checkbox"
            checked={ticked || covered}
            disabled={locked || covered}
            onChange={() => toggle(row, group)}
            className="mt-1 h-4 w-4 rounded border-un1t-border text-un1t-accent disabled:opacity-60"
          />
          <label htmlFor={boxId} className="min-w-0 text-sm text-un1t-text">
            {row.name}
            {row.detail ? <span className="ml-2 text-xs text-un1t-subtle">{row.detail}</span> : null}
          </label>
        </div>
        {ticked && !covered && (
          <div className="ml-6 mt-2 max-w-xs">
            <Field
              id={`trial-days-${row.key}`}
              label="Days"
              hint="Leave empty to use the platform's own expiry"
              error={bad ? `A whole number from ${TRIAL_DAYS_MIN} to ${TRIAL_DAYS_MAX}.` : undefined}
            >
              {(control) => (
                <input
                  {...control}
                  type="number"
                  inputMode="numeric"
                  min={TRIAL_DAYS_MIN}
                  max={TRIAL_DAYS_MAX}
                  step={1}
                  value={entry.days}
                  disabled={locked}
                  onChange={(e) => setDays(row.key, e.target.value)}
                  className="block w-28 rounded-lg border border-un1t-border bg-un1t-bg px-3 py-2 text-sm text-un1t-text disabled:opacity-60"
                />
              )}
            </Field>
            {row.platform_days != null && (
              <p className="mt-1 text-xs text-un1t-subtle">Platform: {row.platform_days} days</p>
            )}
            {/* No length from the platform and none typed: the brief cannot read this trial's end. */}
            {row.platform_days == null && String(entry.days ?? '').trim() === '' && (
              <p className="mt-1 text-xs text-amber-700">
                No length on the platform: type the days, or the end date will read unknown.
              </p>
            )}
          </div>
        )}
      </li>
    )
  }

  return (
    <Card title="Trial products">
      <p className="text-sm text-un1t-subtle">
        Tick the products that are trials at this studio. Anyone who buys one is flagged on the morning sales brief while the trial lasts, however it was sold.
      </p>

      {loading ? (
        <Loading inline size="sm" className="mt-4 text-un1t-subtle" />
      ) : (
        <div className="mt-4 space-y-4">
          {platform === null && !error && (
            <p className="text-sm text-un1t-subtle">This studio has no membership platform connected.</p>
          )}
          {platform !== null && groups.length === 0 && (
            <p className="text-sm text-un1t-subtle">No products found for this studio yet.</p>
          )}

          {groups.length > 0 && (
            <ul className="space-y-3">
              {groups.map((group) => {
                const whole = Boolean(group.head && entries[group.head.key])
                return (
                  <li key={group.product_id}>
                    <ul className="space-y-2">
                      {group.head && renderRow(group.head, group)}
                      {group.plans.map((plan) => renderRow(plan, group, { indent: Boolean(group.head), covered: whole }))}
                    </ul>
                  </li>
                )
              })}
            </ul>
          )}

          {stale.length > 0 && (
            <ul className="space-y-2">
              {stale.map(([key, entry]) => (
                <li key={key} className="flex flex-wrap items-center gap-3 rounded-lg border border-un1t-border bg-un1t-bg px-3 py-2">
                  <span className="min-w-0 break-all text-sm text-un1t-text">
                    {entry.plan_code ? `${entry.product_id} (plan ${entry.plan_code})` : entry.product_id}
                  </span>
                  <span className="rounded bg-amber-500/10 px-2 py-0.5 text-xs text-amber-700">No longer on the platform</span>
                  {canEdit && (
                    <Button type="button" variant="secondary" size="sm" disabled={saving} onClick={() => remove(key)}>
                      Remove
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}

          {platform !== null && (
            <p className="text-xs text-un1t-subtle">Trials sold through a trial landing page count without being ticked.</p>
          )}

          {(canEdit || savedFlash) && (
            <div className="flex items-center gap-3">
              {canEdit && (
                <Button type="button" onClick={save} loading={saving} disabled={!dirty || invalidDays || tooMany}>
                  Save trial products
                </Button>
              )}
              {savedFlash && (
                <span className="flex items-center gap-1 text-sm text-green-700" role="status">
                  <Check className="h-4 w-4" aria-hidden="true" /> Saved.
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {tooMany && <p className="mt-2 text-sm text-red-700">At most {MAX_TRIAL_PRODUCTS} trial products.</p>}
      {error && (
        <p className="mt-2 flex items-center gap-1 text-sm text-red-700" role="alert">
          <AlertTriangle className="h-4 w-4" aria-hidden="true" /> {error}
        </p>
      )}
    </Card>
  )
}
