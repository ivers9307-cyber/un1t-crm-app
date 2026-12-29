// ONBOARD.4 — which contract a new person gets. Invented figures.
import { describe, expect, it } from 'vitest'
import { autoForChoices, contractPlan, knownDetails, planBeforeSaving, planLink } from './contract-rules.js'

const templates = [{ id: 's', name: 'Salaried', auto_for: 'salary' }, { id: 'h', name: 'Hourly', auto_for: 'hourly' }]
const full = { annual_salary: 1000, hourly_rate: null, contracted_hours_per_week: 40, employment_start_date: '2027-03-01' }
const plan = (over = {}, type = 'fte', role = 'staff', t = templates, person = {}) =>
  contractPlan({ person: { role: 'staff', employment_type: type, ...person }, role, pay: { ...full, ...over }, templates: t })

describe('contractPlan', () => {
  it.each([
    ['a salary', {}, 's'],
    ['a salary over a leftover rate', { hourly_rate: 5 }, 's'],
    ['by the hour, any hours', { annual_salary: null, hourly_rate: 5, contracted_hours_per_week: 12 }, 'h'],
    ['a salary at exactly full time', { contracted_hours_per_week: 35 }, 's'],
  ])('an employee on %s', (_n, pay, id) => expect(plan(pay)).toMatchObject({ kind: 'ready', template: { id } }))

  it('part-time on a salary is a person\'s choice', () => expect(plan({ contracted_hours_per_week: 20 }).kind).toBe('choose'))
  it('names everything missing, and never makes a contract with a gap', () => {
    expect(contractPlan({ person: { employment_type: 'fte' }, role: 'staff', pay: undefined, templates }).words).toBe('Add their pay, contracted hours and start date first')
    expect(plan({ annual_salary: 0 })).toMatchObject({ kind: 'missing', words: 'Add their pay first' })
    expect(plan({ employment_start_date: null })).toMatchObject({ kind: 'missing', words: 'Add their start date first' })
  })
  it('no template chosen for the kind says so', () => {
    expect(plan({}, 'fte', 'staff', [])).toMatchObject({ kind: 'no_template', words: 'No contract is set for employees on a salary' })
  })
  it('a contractor goes through without an agreement until there is one', () => {
    expect(plan({}, 'contractor').kind).toBe('no_agreement')
    const withOne = [...templates, { id: 'c', name: 'Agreement', auto_for: 'contractor' }]
    expect(plan({ hourly_rate: 5 }, 'contractor', 'staff', withOne)).toMatchObject({ kind: 'ready', template: { id: 'c' } })
    expect(plan({}, 'contractor', 'staff', withOne).words).toBe('Add their hourly rate first')
  })
  it('owners and masters have none; casual is by hand', () => {
    expect(plan({}, 'fte', 'owner').kind).toBe('none')
    expect(plan({}, 'fte', 'staff', templates, { role: 'master' }).kind).toBe('none')
    expect(plan({}, 'casual').kind).toBe('choose')
  })
})

it('each plan leads to where it is dealt with', () => {
  expect(planLink({ kind: 'ready' }, 'p').href).toBe('/contracts/issue?for=p')
  expect(planLink({ kind: 'missing' }, 'p').href).toBe('/settings/staff/p')
  expect(planLink({ kind: 'no_template' }, 'p').href).toBe('/contracts/templates')
  expect(planLink({ kind: 'no_agreement' }, 'p')).toBeNull()
})
it('the form says what will happen, and nothing for an owner', () => {
  expect(planBeforeSaving(plan())).toBe('Contract: Salaried. It will be ready for an organisation admin to check, sign and send.')
  expect(planBeforeSaving(plan({ employment_start_date: '' }))).toBe('Contract: none yet. Add their start date first.')
  expect(planBeforeSaving(plan({}, 'fte', 'owner'))).toBe('')
})
it('a template is offered only for people its employment type fits', () => {
  expect(autoForChoices('fte')).toEqual(['salary', 'hourly'])
  expect(autoForChoices('contractor')).toEqual(['contractor'])
  expect(autoForChoices('both')).toHaveLength(3)
})
it('fills in only what the template asks for, and leaves its own defaults alone', () => {
  const template = {
    body_markdown: 'From {{ start_date }} at {{place_of_work}}',
    variables_schema: [{ key: 'commencement_date', type: 'date' }, { key: 'signatory_name', default: 'The Director' }, { key: 'agreement_date' }],
  }
  expect(knownDetails({ template, start: '2027-03-01', today: '2027-02-20', employer: 'Example Ltd', signer: 'Sam Lee', studio: { name: 'North', address: null } }))
    .toEqual({ start_date: '2027-03-01', commencement_date: '2027-03-01', agreement_date: '2027-02-20', place_of_work: 'North' })
})
