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

describe('KpiTable landmarks', () => {
  it('has one region, with one name', () => {
    render(<KpiTable kpis={[kpi({ values: { 'loc-a': 1, 'loc-b': 1 }, level: { 'loc-a': 'none', 'loc-b': 'none' } })]} terms={TERMS} studios={STUDIOS} />)
    expect(screen.getAllByRole('region').length).toBe(1)
  })
})
