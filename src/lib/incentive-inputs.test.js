import { describe, it, expect } from 'vitest'
import { latestInputs, liveMilestoneRows, periodMonths, inputKey, INPUT_KINDS, SHARED_KINDS, redactInputsForViewer } from './incentive-inputs'
import { incentiveInputSchema } from './schemas'

const LOC_1 = '00000000-0000-4000-8000-000000000011'
const LOC_2 = '00000000-0000-4000-8000-000000000012'
const row = (over) => ({
  id: '00000000-0000-4000-8000-000000000701', plan_id: 'p', kind: 'cleanliness', location_id: LOC_1,
  period: '2026-11', value: { score: 80 }, entered_at: '2026-12-01T10:00:00Z', ...over,
})

describe('latestInputs', () => {
  it('keeps the newer of two rows for one key', () => {
    const older = row({ value: { score: 70 }, entered_at: '2026-12-01T10:00:00Z' })
    const newer = row({ id: '00000000-0000-4000-8000-000000000700', value: { score: 90 }, entered_at: '2026-12-02T10:00:00Z' })
    const map = latestInputs([newer, older])
    expect(map.size).toBe(1)
    expect(map.get(inputKey('cleanliness', LOC_1, '2026-11')).value.score).toBe(90)
    expect(latestInputs([older, newer]).get(inputKey('cleanliness', LOC_1, '2026-11')).value.score).toBe(90)
  })

  it('breaks a tie on entered_at by the larger id', () => {
    const a = row({ id: '00000000-0000-4000-8000-000000000701', value: { score: 70 } })
    const b = row({ id: '00000000-0000-4000-8000-000000000702', value: { score: 90 } })
    expect(latestInputs([b, a]).get(inputKey('cleanliness', LOC_1, '2026-11')).value.score).toBe(90)
    expect(latestInputs([a, b]).get(inputKey('cleanliness', LOC_1, '2026-11')).value.score).toBe(90)
  })

  it('treats different studios as different keys', () => {
    const map = latestInputs([row({}), row({ location_id: LOC_2, value: { score: 60 } })])
    expect(map.size).toBe(2)
    expect(map.get(inputKey('cleanliness', LOC_2, '2026-11')).value.score).toBe(60)
    expect(map.get(inputKey('cleanliness', LOC_1, '2026-11')).value.score).toBe(80)
  })

  it('holds a month_figure per measure, so a cancellations entry never replaces a qualifying one', () => {
    const fig = (id, measure, value, at) => row({ id, kind: 'month_figure', value: { measure, value }, entered_at: at })
    const map = latestInputs([
      fig('00000000-0000-4000-8000-000000000711', 'qualifying', 100, '2026-12-01T10:00:00Z'),
      fig('00000000-0000-4000-8000-000000000712', 'cancellations', 3, '2026-12-02T10:00:00Z'),
      fig('00000000-0000-4000-8000-000000000713', 'qualifying', 120, '2026-12-03T10:00:00Z'),
    ])
    expect(map.size).toBe(2)
    expect(map.get(inputKey('month_figure', LOC_1, '2026-11', 'qualifying')).value.value).toBe(120)
    expect(map.get(inputKey('month_figure', LOC_1, '2026-11', 'cancellations')).value.value).toBe(3)
  })

  it('keys a row with no studio', () => {
    const map = latestInputs([row({ kind: 'profit_gate', location_id: null, period: '2026-Q3', value: { minimum: 100, result: 200 } })])
    expect(map.get(inputKey('profit_gate', null, '2026-Q3')).value.result).toBe(200)
  })
})

describe('periodMonths', () => {
  it('lists the months a period touches', () => {
    expect(periodMonths('2026-Q4')).toEqual(['2026-10-01', '2026-11-01', '2026-12-01'])
    expect(periodMonths('2026-03')).toEqual(['2026-03-01'])
    expect(periodMonths('2026-03-17')).toEqual(['2026-03-01'])
  })
  it('is empty for plan, milestone and event periods', () => {
    expect(periodMonths('plan')).toEqual([])
    expect(periodMonths('m2')).toEqual([])
    expect(periodMonths('event:00000000-0000-4000-8000-000000000901')).toEqual([])
  })
})

describe('INPUT_KINDS and SHARED_KINDS', () => {
  it('names every kind and the shared ones', () => {
    expect(Object.keys(INPUT_KINDS).sort()).toEqual([
      'base_rise', 'cleanliness', 'coaching', 'communication', 'cost_control', 'debt_balance',
      'debt_milestone', 'debt_opening', 'event_cost', 'month_figure', 'profit_gate',
    ])
    expect(INPUT_KINDS.month_figure).toEqual({ period: 'month', studio: 'required', feeds: 'month' })
    expect(SHARED_KINDS).not.toContain('month_figure')
    expect(SHARED_KINDS).toEqual(['cleanliness', 'event_cost', 'profit_gate'])
  })
})

describe('incentiveInputSchema', () => {
  const ok = (b) => incentiveInputSchema.safeParse(b).success
  it('takes each kind in its own shape', () => {
    expect(ok({ kind: 'coaching', period: '2026-Q3', value: { passed: true } })).toBe(true)
    expect(ok({ kind: 'cleanliness', location_id: LOC_1, period: '2026-11', value: { score: 80 } })).toBe(true)
    expect(ok({ kind: 'cost_control', period: '2026-Q3', value: { on_time_pct: 90, late_flagged: true, staff_costs_within_plan: true } })).toBe(true)
    expect(ok({ kind: 'event_cost', location_id: LOC_1, period: 'event:00000000-0000-4000-8000-000000000901', value: { cost: 300 } })).toBe(true)
    expect(ok({ kind: 'debt_milestone', period: 'm1', value: { accountant_confirmed: true, no_new_borrowing: true, cash_reserve_kept: true } })).toBe(true)
    expect(ok({ kind: 'base_rise', period: 'plan', value: { delivered_on: '2026-06-30' } })).toBe(true)
    expect(ok({ kind: 'debt_balance', period: '2026-06-30', value: { amount: 1000 } })).toBe(true)
    expect(ok({ kind: 'month_figure', location_id: LOC_1, period: '2026-11', value: { measure: 'qualifying', value: 120 }, reason: 'Example reason' })).toBe(true)
    // A loss is a negative profit result.
    expect(ok({ kind: 'profit_gate', period: '2026-Q3', value: { minimum: 0, result: -1000 } })).toBe(true)
  })
  it('refuses a wrong shape, period, extra key or range', () => {
    expect(ok({ kind: 'coaching', period: '2026-11', value: { passed: true } })).toBe(false)
    expect(ok({ kind: 'cleanliness', period: '2026-11', value: { score: 101 } })).toBe(false)
    expect(ok({ kind: 'cleanliness', period: '2026-11', value: { score: 80, extra: 1 } })).toBe(false)
    expect(ok({ kind: 'profit_gate', period: '2026-Q3', value: { minimum: -1, result: 2 } })).toBe(false)
    expect(ok({ kind: 'debt_milestone', period: 'm1', value: { accountant_confirmed: false, no_new_borrowing: true, cash_reserve_kept: true } })).toBe(false)
    expect(ok({ kind: 'debt_balance', period: '2026-02-30', value: { amount: 1 } })).toBe(false)
    expect(ok({ kind: 'nope', period: 'plan', value: {} })).toBe(false)
    expect(ok({ kind: 'month_figure', location_id: LOC_1, period: '2026-11', value: { measure: 'members', value: 1 } })).toBe(false)
    expect(ok({ kind: 'month_figure', location_id: LOC_1, period: '2026-11', value: { measure: 'churn', value: 1 } })).toBe(false)
    expect(ok({ kind: 'month_figure', location_id: LOC_1, period: '2026-11', value: { measure: 'behind', value: -1 } })).toBe(false)
    expect(ok({ kind: 'month_figure', location_id: LOC_1, period: '2026-11', value: { measure: 'active', value: 1.5 } })).toBe(false)
    expect(ok({ kind: 'month_figure', location_id: LOC_1, period: '2026-Q4', value: { measure: 'start_active', value: 1 } })).toBe(false)
    for (const measure of ['qualifying', 'active', 'behind', 'cancellations', 'start_active']) {
      expect(ok({ kind: 'month_figure', location_id: LOC_1, period: '2026-11', value: { measure, value: 0 }, reason: 'Example reason' })).toBe(true)
    }
    expect(ok({ kind: 'coaching', period: '2026-Q3', value: { passed: true }, reason: '' })).toBe(false)
  })
  it('takes a withdrawal of a base rise or a debt milestone only', () => {
    expect(ok({ kind: 'base_rise', period: 'plan', value: { withdrawn: true }, reason: 'Entered by mistake' })).toBe(true)
    expect(ok({ kind: 'debt_milestone', period: 'm1', value: { withdrawn: true }, reason: 'Entered by mistake' })).toBe(true)
    expect(ok({ kind: 'base_rise', period: 'plan', value: { withdrawn: false } })).toBe(false)
    expect(ok({ kind: 'base_rise', period: 'plan', value: { withdrawn: true, delivered_on: '2026-06-30' } })).toBe(false)
    expect(ok({ kind: 'cleanliness', location_id: LOC_1, period: '2026-11', value: { withdrawn: true } })).toBe(false)
    expect(ok({ kind: 'debt_balance', period: '2026-06-30', value: { withdrawn: true } })).toBe(false)
  })
})

describe('redactInputsForViewer', () => {
  const rows = [
    row({ reason: 'Recounted', entered_by: 'e' }),
    row({ kind: 'profit_gate', location_id: null, period: '2026-Q3', value: { minimum: 100, result: 50 }, reason: 'Late', entered_by: 'e' }),
  ]
  it('drops event costs for anyone but a full viewer (with the margin, a cost gives the sales away)', () => {
    const withCost = [...rows, row({ kind: 'event_cost', period: 'event:00000000-0000-4000-8000-000000000901', value: { cost: 300 } })]
    expect(redactInputsForViewer(withCost, { full: false }).some((r) => r.kind === 'event_cost')).toBe(false)
    expect(redactInputsForViewer(withCost, { full: true }).filter((r) => r.kind === 'event_cost')).toHaveLength(1)
  })

  it('keeps full rows for a full viewer', () => {
    expect(redactInputsForViewer(rows, { full: true })).toEqual(rows)
  })
  it('reduces the profit gate to passed and drops entered_by and reason otherwise', () => {
    const out = redactInputsForViewer(rows, { full: false })
    expect(out[1].value).toEqual({ passed: false })
    expect(out[0].value).toEqual({ score: 80 })
    expect(out.every((r) => !('entered_by' in r) && !('reason' in r))).toBe(true)
    expect(rows[0].reason).toBe('Recounted')
  })
})

describe('liveMilestoneRows', () => {
  const tick = { accountant_confirmed: true, no_new_borrowing: true, cash_reserve_kept: true }
  const m = (n, period, value, at) => row({ id: `00000000-0000-4000-8000-0000000007${n}`, kind: 'debt_milestone', location_id: null, period, value, entered_at: at })
  it('counts only the confirmations after a milestone\'s latest withdrawal', () => {
    const rows = [
      m(21, 'm1', tick, '2027-01-20T10:00:00Z'),
      m(22, 'm1', { withdrawn: true }, '2027-01-25T10:00:00Z'),
      m(23, 'm1', tick, '2027-03-05T10:00:00Z'),
      m(24, 'm2', tick, '2027-01-20T10:00:00Z'),
      m(25, 'm2', { withdrawn: true }, '2027-01-21T10:00:00Z'),
      m(26, 'm3', tick, '2027-01-20T10:00:00Z'),
      m(27, 'm3', tick, '2027-02-20T10:00:00Z'),
    ]
    expect(liveMilestoneRows(rows).map((r) => r.id.slice(-2))).toEqual(['23', '26', '27'])
  })
})
