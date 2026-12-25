'use client'

// TRIALPRODUCTS.2 — which products are TRIALS at this studio (Settings →
// Locations → <name> → Trials and leads). An owner
// ticks Glofox memberships (or single plans of one) or un1t.online products;
// the morning sales brief flags anyone who buys one while the trial lasts.
// Reads + writes via /api/locations/[id]/trial-products
// (locations.settings.trial_products). Read-only for anyone the route would
// refuse: the GET says who may edit (can_edit), as on ProgrammeBoardRulesCard.

import { useMemo, useState } from 'react'
import { Button, Field, Tag } from '@/components/ui'
import { trialProductKey, MAX_TRIAL_PRODUCTS, TRIAL_DAYS_MIN, TRIAL_DAYS_MAX } from '@/lib/trial-products-shape'
import { INPUT } from '../field-classes'
import { HINT, ON_CARD } from '../staff-form/parts'
import { Problem, SaveRow, SettingSection } from '../location-settings/parts'
import { sendSave, useSavedFlash, useStored } from '../location-settings/save'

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
  const [platform, setPlatform] = useState(null)
  const [options, setOptions] = useState([])
  const [canEdit, setCanEdit] = useState(false)
  const [entries, setEntries] = useState({})
  const [saved, setSaved] = useState('[]')
  const [saving, setSaving] = useState(false)
  const [savedFlash, flashSaved] = useSavedFlash()
  const [error, setError] = useState(null)

  function apply(data) {
    const next = toEntries(data.products)
    setPlatform(data.platform ?? null)
    setOptions(Array.isArray(data.options) ? data.options : [])
    setCanEdit(Boolean(data.can_edit))
    setEntries(next)
    setSaved(snapshot(next))
  }

  const [state, reload, reason] = useStored(`/api/locations/${locationId}/trial-products`, apply)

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
    const { data, error: problem } = await sendSave(`/api/locations/${locationId}/trial-products`, { products })
    setSaving(false)
    if (problem) { setError(problem); return }
    apply(data)
    flashSaved()
  }

  // One tick row; `covered` is a plan under a membership ticked as a whole.
  function renderRow(row, group, { indent = false, covered = false } = {}) {
    const entry = entries[row.key]
    const ticked = Boolean(entry)
    const boxId = `trial-product-${row.key}`
    const bad = ticked && !daysValid(entry.days)
    return (
      <li key={row.key} className={indent ? 'ml-7' : undefined}>
        <div className="flex items-start gap-3">
          <input
            id={boxId}
            type="checkbox"
            checked={ticked || covered}
            disabled={locked || covered}
            onChange={() => toggle(row, group)}
            className="mt-3 h-5 w-5 shrink-0 accent-un1t-accent disabled:opacity-60 md:mt-2"
          />
          <label htmlFor={boxId} className="flex min-h-[44px] min-w-0 flex-1 flex-wrap items-center gap-x-2 text-sm font-medium text-un1t-text md:min-h-[36px]">
            {row.name}
            {row.detail ? <span className="font-normal text-un1t-subtle">{row.detail}</span> : null}
          </label>
        </div>
        {ticked && !covered && (
          <div className="mb-3 ml-8 mt-1 max-w-sm">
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
                  className={`${INPUT} block w-28`}
                />
              )}
            </Field>
            {row.platform_days != null && (
              <p className={`mt-1 ${HINT}`}>Platform: {row.platform_days} days</p>
            )}
            {/* No length from the platform and none typed: the brief cannot read this trial's end. */}
            {row.platform_days == null && String(entry.days ?? '').trim() === '' && (
              <p className="mt-1 text-sm text-tone-apricot-ink">
                No length on the platform: type the days, or the end date will read unknown.
              </p>
            )}
          </div>
        )}
      </li>
    )
  }

  return (
    <SettingSection
      title="Trial products"
      hint="Tick the products that are trials at this studio. Anyone who buys one is flagged on the morning sales brief while the trial lasts, however it was sold."
      state={state} what="the trial products" onRetry={reload} reason={reason}
    >
      {platform === null && <p className={HINT}>This studio has no membership platform connected.</p>}
      {platform !== null && groups.length === 0 && <p className={HINT}>No products found for this studio yet.</p>}

      {groups.length > 0 && (
        <ul className="divide-y divide-un1t-border border-y border-un1t-border">
          {groups.map((group) => {
            const whole = Boolean(group.head && entries[group.head.key])
            return (
              <li key={group.product_id} className="py-1.5">
                <ul>
                  {group.head && renderRow(group.head, group)}
                  {group.plans.map((plan) => renderRow(plan, group, { indent: Boolean(group.head), covered: whole }))}
                </ul>
              </li>
            )
          })}
        </ul>
      )}

      {stale.length > 0 && (
        <ul className="divide-y divide-un1t-border">
          {stale.map(([key, entry]) => (
            <li key={key} className="flex flex-wrap items-center gap-3 py-2">
              <span className="min-w-0 break-all text-sm text-un1t-text">
                {entry.plan_code ? `${entry.product_id} (plan ${entry.plan_code})` : entry.product_id}
              </span>
              <Tag tone="apricot">No longer on the platform</Tag>
              {canEdit && (
                <Button type="button" variant="secondary" size="sm" className={ON_CARD} disabled={saving} onClick={() => remove(key)}>
                  Remove
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      {platform !== null && <p className={HINT}>Trials sold through a trial landing page count without being ticked.</p>}
      {tooMany && <Problem>At most {MAX_TRIAL_PRODUCTS} trial products.</Problem>}
      <SaveRow
        canEdit={canEdit} label="Save trial products" error={error} saving={saving} saved={savedFlash} savedText="Saved."
        disabled={!dirty || invalidDays || tooMany} onSave={save}
      />
    </SettingSection>
  )
}
