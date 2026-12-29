// ONBOARD.4 — the new people whose contract is still to be sent, and what an
// organisation admin starts from when they open one. Service role: every caller
// judges the organisation first (contract-gates.js). Throws on a failed read,
// so "nothing to check" is never shown for a list that did not load.
import { selectAllByKeys } from '@/lib/select-all'
import { getCompensationForProfiles } from '@/lib/profile-compensation'
import { loadActiveLinks } from '@/lib/staff-start-leave'
import { issuingLocationLink, locationVariables } from '@/lib/contracts'
import { contractPlan, knownDetails, planLink } from '@/lib/contract-rules'
import { canManageContractsInOrg } from '@/lib/contract-gates'
import { getContractingEntity } from '@/lib/contracting-entity'
import { getLocationBranding } from '@/lib/location-branding'
import { dayStrIn, zoneOfLocation } from '@/lib/location-time'
import { sendEmail } from '@/lib/postmark'
import { getAppUrl } from '@/lib/app-url'
import { logError } from '@/lib/log'

/** The templates the rules use: { [organization_id]: [{ id, name, auto_for }] }. */
export async function loadContractRules(db, organizationIds) {
  const rows = await selectAllByKeys(organizationIds, (keys, from, to) => db.from('contract_templates')
    .select('id, name, auto_for, organization_id').in('organization_id', keys).eq('active', true).not('auto_for', 'is', null).order('id').range(from, to))
  return Object.fromEntries(organizationIds.map((id) => [id, rows.filter((r) => r.organization_id === id)]))
}

/** Contracts of these people, newest first, none that were withdrawn. */
export async function loadLiveContracts(db, ids) {
  const rows = await selectAllByKeys(ids, (keys, from, to) => db.from('contracts')
    .select('id, profile_id, organization_id, status, created_at').in('profile_id', keys).neq('status', 'revoked').order('id').range(from, to))
  return rows.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
}

/** People being set up in this organisation with no contract yet, ready ones first. */
export async function loadContractsToCheck({ db, organizationId }) {
  const studios = await selectAllByKeys([organizationId], (keys, from, to) => db.from('locations')
    .select('id, name, organization_id').in('organization_id', keys).eq('active', true).order('id').range(from, to))
  if (studios.length === 0) return []
  const links = await loadActiveLinks(db, 'location_id', studios.map((s) => s.id), ', is_default')
  const everyone = [...new Set(links.map((l) => l.profile_id))]
  if (everyone.length === 0) return []
  const setups = await selectAllByKeys(everyone, (keys, from, to) => db.from('staff_setups')
    .select('profile_id, paper_contract_org_ids').in('profile_id', keys).order('profile_id').range(from, to))
  // ONBOARD.8 — signed on paper before the CRM had contracts: nothing to send.
  const ids = setups.filter((s) => !s.paper_contract_org_ids?.includes(organizationId)).map((s) => s.profile_id)
  if (ids.length === 0) return []
  const [pay, contracts, rules] = await Promise.all([
    getCompensationForProfiles(db, ids), loadLiveContracts(db, ids), loadContractRules(db, [organizationId]),
  ])
  const has = new Set(contracts.filter((c) => c.organization_id === organizationId).map((c) => c.profile_id))
  return ids.filter((id) => !has.has(id)).flatMap((id) => {
    const theirs = links.filter((l) => l.profile_id === id)
    const link = theirs.find((l) => l.is_default) || theirs[0]
    const plan = contractPlan({ person: link.profiles, role: link.role, pay: pay.get(id), templates: rules[organizationId] })
    if (plan.kind === 'none' || plan.kind === 'no_agreement') return []
    return [{
      profile_id: id, full_name: link.profiles.full_name, location_name: studios.find((s) => s.id === link.location_id)?.name || '',
      ready: plan.kind === 'ready', words: plan.kind === 'ready' ? plan.template.name : plan.words, link: planLink(plan, id),
    }]
  }).sort((a, b) => Number(b.ready) - Number(a.ready) || String(a.full_name).localeCompare(String(b.full_name)))
}

/**
 * What the issue wizard opens with for one person. null = not somebody this
 * caller may send a contract to. `contractId` = they already have one.
 */
export async function loadContractStart({ db, user, profileId, nowMs = Date.now() }) {
  const links = (await loadActiveLinks(db, 'profile_id', [profileId], ', is_default, location:locations!location_id(id, name, address, phone, email, timezone, organization_id)'))
    .filter((l) => canManageContractsInOrg(user, l.location?.organization_id || null))
  const link = issuingLocationLink({ profile_locations: links }, null)
  if (!link) return null
  const studio = link.location
  const [pay, contracts, rules] = await Promise.all([
    getCompensationForProfiles(db, [profileId]), loadLiveContracts(db, [profileId]), loadContractRules(db, [studio.organization_id]),
  ])
  const current = contracts.find((c) => c.organization_id === studio.organization_id && c.status !== 'declined')
  if (current) return { contractId: current.id }
  const theirPay = pay.get(profileId)
  const plan = contractPlan({ person: link.profiles, role: link.role, pay: theirPay, templates: rules[studio.organization_id] })
  const start = { profileId, name: link.profiles.full_name, templateId: plan.template?.id || null, vars: {}, words: plan.kind === 'ready' ? '' : plan.words }
  if (!plan.template) return start
  const branding = await getLocationBranding(db, studio.id)
  const [{ data: template, error }, entity] = await Promise.all([
    db.from('contract_templates').select('id, body_markdown, variables_schema').eq('id', plan.template.id).maybeSingle(),
    getContractingEntity(db, { organizationId: studio.organization_id, locationId: studio.id, branding }),
  ])
  if (error || !template) throw new Error('the template could not be read')
  start.vars = knownDetails({
    template, start: theirPay?.employment_start_date, today: dayStrIn(nowMs, zoneOfLocation(studio)),
    employer: entity?.entityName, studio, signer: user.full_name,
  })
  // What POST /api/contracts fills in itself, so the preview is the real text.
  start.locationVars = locationVariables({ location: studio, branding, entity })
  return start
}

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/**
 * Tell the organisation's admins a new person's contract is ready to check.
 * Only when whoever added them cannot check it themselves: an admin has just
 * seen it. No pay in the email. Never throws; the Contracts page holds the list.
 */
export async function tellAdminsContractReady({ db, user, person, link, pay }) {
  try {
    const { data: studio, error } = await db.from('locations').select('id, name, organization_id').eq('id', link.location_id).maybeSingle()
    if (error) throw new Error(error.message)
    if (!studio?.organization_id || canManageContractsInOrg(user, studio.organization_id)) return { told: 0 }
    const rules = await loadContractRules(db, [studio.organization_id])
    if (contractPlan({ person, role: link.role, pay, templates: rules[studio.organization_id] }).kind !== 'ready') return { told: 0 }
    const grants = await selectAllByKeys([studio.organization_id], (keys, from, to) => db.from('profile_organizations').select('profile_id')
      .in('organization_id', keys).eq('role', 'org_admin').order('profile_id').range(from, to))
    const admins = await selectAllByKeys([...new Set(grants.map((g) => g.profile_id))], (keys, from, to) => db.from('profiles')
      .select('id, email, active, deleted_at').in('id', keys).order('id').range(from, to))
    const url = `${getAppUrl()}/contracts/issue?for=${person.id}`
    const line = `${person.full_name} has been added at ${studio.name}. Their contract is ready for you to check, sign and send. Nothing goes to them until you do.`
    let told = 0
    for (const admin of admins.filter((a) => a.active && !a.deleted_at && a.email)) {
      try {
        await sendEmail({
          to: admin.email, subject: `Contract ready to check: ${person.full_name}`, stream: 'outbound', tag: 'contract-ready',
          htmlBody: `<p>${esc(line)}</p><p><a href="${esc(url)}">Check the contract</a></p>`, textBody: `${line}\n\n${url}`,
        })
        told++
      } catch (err) {
        // The name only: the provider's own words can quote the address.
        logError('contracts', 'contract-ready email failed', { profileId: admin.id, err: err?.name || null })
      }
    }
    return { told }
  } catch (err) {
    logError('contracts', 'admins were not told a contract is ready', { profileId: person.id, err: err?.message })
    return { told: 0 }
  }
}
