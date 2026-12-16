// INCPLAN.1 — made-up plan data for the component tests (public repo: no real names or figures).
export const STUDIOS = [
  { id: 'loc-a', name: 'Studio A' },
  { id: 'loc-b', name: 'Studio B' },
]

export const TERMS = {
  base: 1000,
  kpi_max: 600,
  tiers: [
    { tier: 1, supplement: 100, thresholds: { 'loc-a': 10, 'loc-b': 8 } },
    { tier: 2, supplement: 250, thresholds: { 'loc-a': 20, 'loc-b': 16 } },
    { tier: 3, supplement: 400, thresholds: { 'loc-a': 30, 'loc-b': 24 } },
  ],
  kpis: [
    { key: 'attendance', weight: 0.5, scope: 'per_studio_half', direction: 'higher_better', threshold: 40, target: 50, stretch: 60 },
    { key: 'coaching', weight: 0.5, scope: 'per_studio_half', direction: 'pass_fail' },
  ],
}
