// INCPLAN.1 — the terms form's draft (strings, as typed) and the terms the route validates. The
// server's schema (incentivePlanTermsSchema) is the judge; this only shapes what was typed and never
// turns a blank into 0.

export const KPI_KEY_OPTIONS = [
  'churn', 'trial_conversion', 'attendance', 'arrears', 'events',
  'cost_control', 'communication', 'cleanliness', 'coaching',
]
const TIERS = [1, 2, 3]
const text = (v) => (v === undefined || v === null ? '' : String(v))

export function emptyKpi() {
  return { key: 'attendance', weight: '', scope: 'per_studio_half', direction: 'higher_better', threshold: '', target: '', stretch: '' }
}

/** A draft for the form from saved terms (or blank, for a new plan). Base rise and debt ride along untouched. */
export function termsToDraft(terms, locationIds) {
  const byTier = new Map((terms?.tiers || []).map((t) => [t.tier, t]))
  return {
    base: text(terms?.base),
    kpi_max: text(terms?.kpi_max),
    tiers: TIERS.map((n) => ({
      tier: n,
      supplement: text(byTier.get(n)?.supplement),
      thresholds: Object.fromEntries(locationIds.map((id) => [id, text(byTier.get(n)?.thresholds?.[id])])),
    })),
    kpis: (terms?.kpis || []).map((k) => ({
      key: k.key,
      weight: k.weight === undefined ? '' : String(Math.round(k.weight * 1000) / 10),
      scope: k.scope,
      direction: k.direction,
      threshold: text(k.threshold),
      target: text(k.target),
      stretch: text(k.stretch),
    })),
    extras: { base_rise: terms?.base_rise, debt: terms?.debt },
  }
}

const num = (v) => (String(v).trim() === '' ? undefined : Number(v))

/** The terms body for the route. A tier with no supplement and no thresholds typed is left out. */
export function draftToTerms(draft, locationIds) {
  const tiers = draft.tiers
    .filter((t) => String(t.supplement).trim() !== '' || locationIds.some((id) => String(t.thresholds[id] ?? '').trim() !== ''))
    .map((t) => ({
      tier: t.tier,
      supplement: num(t.supplement),
      thresholds: Object.fromEntries(locationIds.map((id) => [id, num(t.thresholds[id] ?? '')]).filter(([, v]) => v !== undefined)),
    }))
  const kpis = draft.kpis.map((k) => {
    const out = { key: k.key, weight: num(k.weight) === undefined ? undefined : Math.round(Number(k.weight) * 10) / 1000, scope: k.scope, direction: k.direction }
    for (const f of ['threshold', 'target', 'stretch']) {
      const v = num(k[f])
      if (v !== undefined && k.direction !== 'pass_fail') out[f] = v
    }
    return out
  })
  const terms = { base: num(draft.base), tiers, kpi_max: num(draft.kpi_max), kpis }
  if (draft.extras?.base_rise) terms.base_rise = draft.extras.base_rise
  if (draft.extras?.debt) terms.debt = draft.extras.debt
  return terms
}
