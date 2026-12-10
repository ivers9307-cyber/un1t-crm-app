// AUDCHECK.1 — who is in this email audience? One read that answers the
// question a person asks before approving a send ("are any of these members?
// did any of them just buy? did they get yesterday's email?") without a
// query per question.
//
// It takes the ELIGIBLE audience (the send path's own builder, so the people
// counted are the people a send would reach) and counts how many of them each
// fact is true for, using the same loaders the audience filters use
// (src/lib/audience-fact-loaders.js): one definition of "member" and "recent
// buyer" for the filter and for the check of it.
//
// Counts only. No name, address or id leaves this module.
import { resolveVirtualIdSets } from '@/lib/audience-filter'
import { buildEligibleAudienceQuery } from '@/lib/audience-eligibility'
import { currentMemberIds, classPackHolderIds, buyerIds, campaignSentIds, PURCHASE_DAYS } from '@/lib/audience-fact-loaders'

const PAGE = 1000
/** An audience larger than this is not broken down (the count still works). */
export const BREAKDOWN_MAX_PEOPLE = 50_000
/** How many sent campaigns one check can compare against. */
export const BREAKDOWN_MAX_CAMPAIGNS = 5
/** The default look-back for the recent-purchase counts, in days. */
export const BREAKDOWN_DEFAULT_DAYS = '21'

const countIn = (ids, set) => {
  let n = 0
  for (const id of ids) if (set.has(id)) n += 1
  return n
}

/**
 * @param {object} db  service-role client
 * @param {{ filter: object, locationId: string, days?: string, sentCampaignIds?: string[] }} args
 * @returns {Promise<{ eligible: number, members: { here: number, anywhere: number }, pack_holders: { here: number, anywhere: number },
 *   bought: { days: number, membership: number, class_pack: number, anything: number },
 *   stages: Array<{ stage: string|null, count: number }>, sent: Array<{ campaign_id: string, count: number }> }>}
 * @throws on any failed read: a count that could not be read is never a zero
 */
export async function emailAudienceBreakdown(db, { filter, locationId, days = BREAKDOWN_DEFAULT_DAYS, sentCampaignIds = [] }) {
  const window = String(days)
  if (!PURCHASE_DAYS.includes(window)) throw new Error('days must be one of 7, 14, 21, 30, 60 or 90')
  const campaigns = [...new Set(sentCampaignIds || [])]
  if (campaigns.length > BREAKDOWN_MAX_CAMPAIGNS) throw new Error(`at most ${BREAKDOWN_MAX_CAMPAIGNS} campaigns can be compared at once`)

  // The eligible audience: id and the stage at this studio, every page cut
  // from one resolution of the filter's virtual fields (AUDONCE.1).
  const virtualSets = await resolveVirtualIdSets({ db, filter, locationId })
  const ids = []
  const stageCounts = new Map()
  for (let from = 0; ; from += PAGE) {
    const { query } = await buildEligibleAudienceQuery({
      db, channel: 'email', filter, locationId, columns: 'id, studio_stage_slug', virtualSets,
    })
    const { data, error } = await query.order('id', { ascending: true }).range(from, from + PAGE - 1)
    if (error) throw new Error(`audience read failed: ${error.message}`)
    for (const row of data || []) {
      ids.push(row.id)
      const stage = row.studio_stage_slug ?? null
      stageCounts.set(stage, (stageCounts.get(stage) || 0) + 1)
    }
    if (!data || data.length < PAGE) break
    if (ids.length >= BREAKDOWN_MAX_PEOPLE) throw new Error(`this audience is over ${BREAKDOWN_MAX_PEOPLE} people, too large to break down`)
  }

  const [here, anywhere, packHere, packAnywhere, membership, classPack, anything, ...sent] = await Promise.all([
    currentMemberIds(db, locationId, 'here'),
    currentMemberIds(db, locationId, 'anywhere'),
    classPackHolderIds(db, locationId, 'here', { offerPagePacks: true }),
    classPackHolderIds(db, locationId, 'anywhere', { offerPagePacks: true }),
    buyerIds(db, locationId, 'membership', window),
    buyerIds(db, locationId, 'class_pack', window),
    buyerIds(db, locationId, 'anything', window),
    ...campaigns.map((id) => campaignSentIds(db, id, locationId)),
  ])
  const n = (list) => countIn(ids, new Set(list))
  return {
    eligible: ids.length,
    members: { here: n(here), anywhere: n(anywhere) },
    // PACKHOLD.1 — people with unused paid class-pack credits and no membership.
    pack_holders: { here: n(packHere), anywhere: n(packAnywhere) },
    bought: { days: Number(window), membership: n(membership), class_pack: n(classPack), anything: n(anything) },
    stages: [...stageCounts.entries()].map(([stage, count]) => ({ stage, count })).sort((a, b) => b.count - a.count),
    sent: campaigns.map((campaign_id, i) => ({ campaign_id, count: n(sent[i]) })),
  }
}
