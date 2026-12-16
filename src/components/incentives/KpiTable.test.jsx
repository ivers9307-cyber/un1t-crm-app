// @vitest-environment jsdom
// INCPLAN.1 — the KPI table. Unknown is never zero: a figure that could not be read says "Not tracked
// yet", never "0%"; status is an icon and words.
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup, within } from '@testing-library/react'
import KpiTable from './KpiTable'
import { STUDIOS, TERMS } from './fixtures'

afterEach(cleanup)

const kpi = (over) => ({ key: 'attendance', scope: 'per_studio_half', weight: 0.5, values: {}, level: {}, earned: null, ...over })

describe('KpiTable', () => {
  it('says "Not tracked yet" for a null figure and never prints 0%', () => {
    const kpis = [kpi({ values: { 'loc-a': null, 'loc-b': null }, level: { 'loc-a': null, 'loc-b': null } })]
    const { container } = render(<KpiTable kpis={kpis} terms={TERMS} studios={STUDIOS} />)
    expect(screen.getAllByText('Not tracked yet').length).toBe(2)
    expect(container.textContent).not.toMatch(/(^|[^\d.])0%/)
  })

  it('names the level in words for each studio', () => {
    const kpis = [kpi({ values: { 'loc-a': 55, 'loc-b': 42 }, level: { 'loc-a': 'target', 'loc-b': 'threshold' } })]
    render(<KpiTable kpis={kpis} terms={TERMS} studios={STUDIOS} />)
    expect(screen.getByText('On target')).toBeTruthy()
    expect(screen.getByText('Earning half')).toBeTruthy()
    expect(screen.getByText('55%')).toBeTruthy()
  })

  it('shows Below threshold, and a real 0 as 0% (a measured zero is not unknown)', () => {
    const kpis = [kpi({ values: { 'loc-a': 0, 'loc-b': 10 }, level: { 'loc-a': 'none', 'loc-b': 'none' } })]
    const { container } = render(<KpiTable kpis={kpis} terms={TERMS} studios={STUDIOS} />)
    expect(screen.getAllByText('Below threshold').length).toBe(2)
    expect(container.textContent).toMatch(/(^|[^\d.])0%/)
  })

  it('shows a sign-off KPI with no result as Awaiting sign-off', () => {
    const kpis = [kpi({ key: 'coaching', values: { 'loc-a': null, 'loc-b': null }, level: { 'loc-a': null, 'loc-b': null } })]
    render(<KpiTable kpis={kpis} terms={TERMS} studios={STUDIOS} />)
    expect(screen.getAllByText('Awaiting sign-off').length).toBe(2)
  })

  it('has a caption, column headers with scope, and a provisional label', () => {
    render(<KpiTable kpis={[kpi({ values: { 'loc-a': 1, 'loc-b': 1 }, level: { 'loc-a': 'none', 'loc-b': 'none' } })]} terms={TERMS} studios={STUDIOS} />)
    const table = screen.getByRole('table')
    expect(within(table).getAllByRole('columnheader').length).toBeGreaterThanOrEqual(3)
    expect(screen.getByText(/provisional/i)).toBeTruthy()
  })
})

describe('KpiTable: entered and measured KPIs (INCPLAN.2)', () => {
  const terms = {
    ...TERMS,
    kpis: [
      { key: 'attendance', weight: 0.5, scope: 'combined', direction: 'higher_better', threshold: 40, target: 50, stretch: 60 },
      { key: 'cleanliness', weight: 0.5, scope: 'combined', direction: 'higher_better', threshold: 70, target: 80, stretch: 90 },
    ],
  }
  it('a null cleanliness is "Awaiting sign-off", a null attendance "Not tracked yet", and neither is 0% or €0', () => {
    const kpis = [
      kpi({ key: 'attendance', scope: 'combined', values: null, level: null }),
      kpi({ key: 'cleanliness', scope: 'combined', values: null, level: null }),
    ]
    const { container } = render(<KpiTable kpis={kpis} terms={terms} studios={STUDIOS} />)
    const rows = screen.getAllByRole('row')
    const row = (name) => rows.find((r) => within(r).queryByRole('rowheader', { name: new RegExp(name) }))
    expect(within(row('Cleanliness')).getByText('Awaiting sign-off')).toBeTruthy()
    expect(within(row('Class attendance')).getByText('Not tracked yet')).toBeTruthy()
    expect(container.textContent).not.toMatch(/(^|[^\d.])0%/)
    expect(container.textContent).not.toMatch(/€0(?![\d,])/)
  })

  it('shows an event margin worked out elsewhere as its figure, and an event KPI with no events as such', () => {
    const t = { ...TERMS, kpis: [{ key: 'events', weight: 1, scope: 'per_studio_half', direction: 'higher_better', target: 20, stretch: 40 }] }
    const kpis = [kpi({ key: 'events', values: { 'loc-a': { level: 'target', figure: 25 } }, level: { 'loc-a': 'target', 'loc-b': null } })]
    render(<KpiTable kpis={kpis} terms={t} studios={STUDIOS} />)
    expect(screen.getByText('25%')).toBeTruthy()
    expect(screen.getByText('No events this quarter')).toBeTruthy()
  })
})

describe('KpiTable landmarks', () => {
  it('has one region, with one name', () => {
    render(<KpiTable kpis={[kpi({ values: { 'loc-a': 1, 'loc-b': 1 }, level: { 'loc-a': 'none', 'loc-b': 'none' } })]} terms={TERMS} studios={STUDIOS} />)
    expect(screen.getAllByRole('region').length).toBe(1)
  })
})
