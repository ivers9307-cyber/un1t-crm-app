// ONBOARD.5 — who has agreed to which policy (policy_agreements, mig 939).
// Service role: every caller names the organisation and the people itself.
import { selectAllByKeys } from '@/lib/select-all'

/**
 * The words somebody agrees to, stored with the agreement. A privacy notice
 * tells people what we do with their data; it is read, never consented to.
 */
export function agreementWords(policy) {
  return /privacy/i.test(`${policy.slug} ${policy.title}`)
    ? { statement: 'I have read this notice.', button: 'I have read this' }
    : { statement: 'I have read this policy and agree to follow it.', button: 'I agree' }
}

/** Active policies with a published version: { [organization_id]: [{ id, slug, title, version_id, version_number }] }. */
export async function loadCurrentPolicies(db, organizationIds) {
  const rows = await selectAllByKeys(organizationIds, (keys, from, to) => db.from('policies')
    .select('id, slug, title, display_order, organization_id, policy_versions(id, version_number, is_current)')
    .in('organization_id', keys).eq('active', true).order('id').range(from, to))
  const out = Object.fromEntries(organizationIds.map((id) => [id, []]))
  for (const p of rows) {
    const v = (p.policy_versions || []).find((x) => x.is_current)
    if (v) out[p.organization_id].push({ id: p.id, slug: p.slug, title: p.title, order: p.display_order ?? 0, version_id: v.id, version_number: v.version_number })
  }
  for (const list of Object.values(out)) list.sort((a, b) => a.order - b.order || a.title.localeCompare(b.title))
  return out
}

/** Each person's agreements: Map(profile_id → Map(policy_version_id → agreed_at)). */
export async function loadAgreements(db, profileIds) {
  const rows = await selectAllByKeys(profileIds, (keys, from, to) => db.from('policy_agreements')
    .select('id, profile_id, policy_version_id, agreed_at').in('profile_id', keys).order('id').range(from, to))
  const out = new Map(profileIds.map((id) => [id, new Map()]))
  for (const r of rows) out.get(r.profile_id).set(r.policy_version_id, r.agreed_at)
  return out
}
