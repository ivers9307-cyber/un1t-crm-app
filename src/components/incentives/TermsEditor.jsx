'use client'
// INCPLAN.1 — the terms of a plan as a form: base, tiers (supplement and members needed per studio),
// the KPI bonus maximum and the KPI rows. The route's schema is the judge; this only shapes the input.
import { Button, Field } from '@/components/ui'
import { KPI_KEY_OPTIONS, emptyKpi } from './terms-draft'
import { kpiLabel } from './format'

const input = 'w-full rounded-lg border border-un1t-border bg-white px-3 py-2 text-sm text-un1t-text'

/**
 * @param {object} props
 * @param {object} props.draft  termsToDraft()'s shape
 * @param {(draft: object) => void} props.onChange
 * @param {Array<{id:string,name:string}>} props.studios  the studios the plan covers
 * @param {string} props.idPrefix
 */
export default function TermsEditor({ draft, onChange, studios, idPrefix }) {
  const set = (patch) => onChange({ ...draft, ...patch })
  const setTier = (i, patch) => set({ tiers: draft.tiers.map((t, j) => (j === i ? { ...t, ...patch } : t)) })
  const setKpi = (i, patch) => set({ kpis: draft.kpis.map((k, j) => (j === i ? { ...k, ...patch } : k)) })
  const weightTotal = draft.kpis.reduce((a, k) => a + (Number(k.weight) || 0), 0)

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id={`${idPrefix}-base`} label="Monthly base pay (€)" required>
          {(p) => <input {...p} type="number" min="0" step="0.01" className={input} value={draft.base} onChange={(e) => set({ base: e.target.value })} />}
        </Field>
        <Field id={`${idPrefix}-kpimax`} label="KPI bonus maximum for a year (€)" required>
          {(p) => <input {...p} type="number" min="0" step="0.01" className={input} value={draft.kpi_max} onChange={(e) => set({ kpi_max: e.target.value })} />}
        </Field>
      </div>

      <fieldset className="space-y-3">
        <legend className="text-sm font-semibold text-un1t-text">Tiers</legend>
        <p className="text-xs text-un1t-subtle">Leave a tier blank to leave it out. Every tier you use needs a member count for every studio.</p>
        {draft.tiers.map((t, i) => (
          <div key={t.tier} className="rounded-lg border border-un1t-border p-3">
            <p className="mb-2 text-sm font-medium text-un1t-text">Tier {t.tier}</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field id={`${idPrefix}-t${t.tier}-sup`} label="Supplement a month (€)">
                {(p) => <input {...p} type="number" min="0" step="0.01" className={input} value={t.supplement} onChange={(e) => setTier(i, { supplement: e.target.value })} />}
              </Field>
              {studios.map((s) => (
                <Field key={s.id} id={`${idPrefix}-t${t.tier}-${s.id}`} label={`Members needed, ${s.name}`}>
                  {(p) => (
                    <input {...p} type="number" min="0" step="1" className={input} value={t.thresholds[s.id] ?? ''}
                      onChange={(e) => setTier(i, { thresholds: { ...t.thresholds, [s.id]: e.target.value } })} />
                  )}
                </Field>
              ))}
            </div>
          </div>
        ))}
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="text-sm font-semibold text-un1t-text">Base rise (optional)</legend>
        <p className="text-xs text-un1t-subtle">Leave both blank for no base rise.</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field id={`${idPrefix}-br-amount`} label="Rise (€ a month)">
            {(p) => <input {...p} type="number" min="0" step="0.01" className={input} value={draft.base_rise.amount} onChange={(e) => set({ base_rise: { ...draft.base_rise, amount: e.target.value } })} />}
          </Field>
          <Field id={`${idPrefix}-br-cond`} label="Condition" className="sm:col-span-2">
            {(p) => <input {...p} maxLength={500} className={input} value={draft.base_rise.condition} onChange={(e) => set({ base_rise: { ...draft.base_rise, condition: e.target.value } })} />}
          </Field>
        </div>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="text-sm font-semibold text-un1t-text">Debt milestones (optional)</legend>
        <p className="text-xs text-un1t-subtle">Leave both blank for no debt target.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id={`${idPrefix}-debt-per`} label="Paid per milestone (€)">
            {(p) => <input {...p} type="number" min="0" step="0.01" className={input} value={draft.debt.per_milestone} onChange={(e) => set({ debt: { ...draft.debt, per_milestone: e.target.value } })} />}
          </Field>
          <Field id={`${idPrefix}-debt-n`} label="Number of milestones">
            {(p) => <input {...p} type="number" min="1" max="100" step="1" className={input} value={draft.debt.milestones} onChange={(e) => set({ debt: { ...draft.debt, milestones: e.target.value } })} />}
          </Field>
        </div>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="text-sm font-semibold text-un1t-text">KPIs</legend>
        <p className="text-xs text-un1t-subtle">
          Weights must add up to 100%. Now {Math.round(weightTotal * 10) / 10}%. Pass or fail KPIs have no bars.
        </p>
        {draft.kpis.map((k, i) => (
          <div key={i} className="rounded-lg border border-un1t-border p-3">
            <div className="grid gap-3 sm:grid-cols-4">
              <Field id={`${idPrefix}-k${i}-key`} label="KPI">
                {(p) => (
                  <select {...p} className={input} value={k.key} onChange={(e) => setKpi(i, { key: e.target.value })}>
                    {KPI_KEY_OPTIONS.map((key) => <option key={key} value={key}>{kpiLabel(key)}</option>)}
                  </select>
                )}
              </Field>
              <Field id={`${idPrefix}-k${i}-weight`} label="Weight (%)">
                {(p) => <input {...p} type="number" min="0" max="100" step="0.1" className={input} value={k.weight} onChange={(e) => setKpi(i, { weight: e.target.value })} />}
              </Field>
              <Field id={`${idPrefix}-k${i}-scope`} label="Scored">
                {(p) => (
                  <select {...p} className={input} value={k.scope} onChange={(e) => setKpi(i, { scope: e.target.value })}>
                    <option value="per_studio_half">Each studio, half each</option>
                    <option value="combined">Both studios combined</option>
                  </select>
                )}
              </Field>
              <Field id={`${idPrefix}-k${i}-dir`} label="Better when">
                {(p) => (
                  <select {...p} className={input} value={k.direction} onChange={(e) => setKpi(i, { direction: e.target.value })}>
                    <option value="higher_better">Higher</option>
                    <option value="lower_better">Lower</option>
                    <option value="pass_fail">Pass or fail</option>
                  </select>
                )}
              </Field>
            </div>
            {k.direction !== 'pass_fail' && (
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                {[['threshold', 'Threshold (earns half)'], ['target', 'Target (earns all)'], ['stretch', 'Stretch (earns 120%)']].map(([f, label]) => (
                  <Field key={f} id={`${idPrefix}-k${i}-${f}`} label={label}>
                    {(p) => <input {...p} type="number" step="any" className={input} value={k[f]} onChange={(e) => setKpi(i, { [f]: e.target.value })} />}
                  </Field>
                ))}
              </div>
            )}
            <div className="mt-2 text-right">
              <Button type="button" variant="ghost" size="sm" onClick={() => set({ kpis: draft.kpis.filter((_, j) => j !== i) })}>
                Remove this KPI
              </Button>
            </div>
          </div>
        ))}
        <Button type="button" variant="secondary" size="sm" onClick={() => set({ kpis: [...draft.kpis, emptyKpi()] })}>Add a KPI</Button>
      </fieldset>
    </div>
  )
}
