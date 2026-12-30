// ONBOARD.4 — which contract a new person gets, worked out from how they are
// employed and paid. Pure, so the staff form can say it before saving.
//
// Nothing is stored for it: the contract is written from the person's record at
// the moment an organisation admin opens it, so a change of pay or start date
// before sending is always in it, and nobody is its issuer until they sign.

/** contract_templates.auto_for (mig 938): kind -> who that is. */
export const AUTO_FOR = Object.freeze({
  salary: 'employees on a salary',
  hourly: 'employees paid by the hour',
  contractor: 'contractors',
})

/** Which kinds a template of this employment type may be used for. */
export const autoForChoices = (employmentType) => Object.keys(AUTO_FOR)
  .filter((k) => employmentType === 'both' || (k === 'contractor') === (employmentType === 'contractor'))

/** Fewer contracted hours than this on a salary is part-time: a person picks. */
export const FULL_TIME_HOURS = 35

const list = (words) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`)
const over0 = (v) => Number(v) > 0

/**
 * @param {{ person: { role?: string, employment_type?: string }, role?: string,
 *   pay: { annual_salary?: any, hourly_rate?: any, contracted_hours_per_week?: any, employment_start_date?: any },
 *   templates: { id: string, name: string, auto_for: string|null }[] }} a  this organisation's active templates
 * @returns {{ kind: 'none'|'no_agreement'|'missing'|'choose'|'no_template'|'ready', words: string, template?: object }}
 */
export function contractPlan({ person, role, pay, templates }) {
  if (person?.role === 'master' || role === 'owner') return { kind: 'none', words: '' }
  const type = person?.employment_type
  const templateFor = (kind) => (templates || []).find((t) => t.auto_for === kind)
  const missing = (words) => ({ kind: 'missing', words: `Add their ${list(words)} first` })
  const start = pay?.employment_start_date ? [] : ['start date']

  if (type === 'contractor') {
    const template = templateFor('contractor')
    if (!template) return { kind: 'no_agreement', words: 'No contractor agreement to send yet. They can start without one' }
    const gaps = [...(over0(pay?.hourly_rate) ? [] : ['hourly rate']), ...start]
    return gaps.length ? missing(gaps) : { kind: 'ready', words: 'Ready to check', template }
  }
  if (type !== 'fte') return { kind: 'choose', words: 'Choose their contract by hand' }

  // A salary wins over a leftover rate, as everywhere else.
  const kind = over0(pay?.annual_salary) ? 'salary' : over0(pay?.hourly_rate) ? 'hourly' : null
  const gaps = [...(kind ? [] : ['pay']), ...(over0(pay?.contracted_hours_per_week) ? [] : ['contracted hours']), ...start]
  if (gaps.length) return missing(gaps)
  if (kind === 'salary' && Number(pay.contracted_hours_per_week) < FULL_TIME_HOURS) {
    return { kind: 'choose', words: 'Part-time on a salary. Choose their contract by hand' }
  }
  const template = templateFor(kind)
  return template ? { kind: 'ready', words: 'Ready to check', template } : { kind: 'no_template', words: `No contract is set for ${AUTO_FOR[kind]}` }
}

/** Where the next step for this plan is done: { href, label }, or null. */
export function planLink(plan, profileId) {
  if (plan.kind === 'ready') return { href: `/contracts/issue?for=${profileId}`, label: 'Check contract' }
  if (plan.kind === 'choose') return { href: `/contracts/issue?for=${profileId}`, label: 'Choose contract' }
  if (plan.kind === 'no_template') return { href: '/contracts/templates', label: 'Open templates' }
  if (plan.kind === 'missing') return { href: `/settings/staff/${profileId}`, label: 'Add details' }
  return null
}

/** What the staff form says under pay, before saving. '' = nothing to say. */
export function planBeforeSaving(plan) {
  if (plan.kind === 'none') return ''
  if (plan.kind === 'ready') return `Contract: ${plan.template.name}. It will be ready for an organisation admin to check, sign and send.`
  return `Contract: none yet. ${plan.words}.`
}

/**
 * The details a template asks for that the CRM already knows. A detail with a
 * default of its own keeps it. Pure.
 */
export function knownDetails({ template, start, today, employer, studio, signer }) {
  const known = {
    start_date: start, commencement_date: start, agreement_date: today, employer_name: employer,
    place_of_work: [studio?.name, studio?.address].filter(Boolean).join(', '), signatory_name: signer,
  }
  const own = new Set((template?.variables_schema || []).filter((v) => v.default != null && v.default !== '').map((v) => v.key))
  return Object.fromEntries(Object.entries(known).filter(([k, v]) => v && !own.has(k)
    && ((template?.variables_schema || []).some((d) => d.key === k) || new RegExp(`\\{\\{\\s*${k}\\s*\\}\\}`).test(template?.body_markdown || ''))))
}
