// src/lib/person-detect.js — detection runner for duplicate contact suggestions
// PERSON-LINK.2

import { detectCandidates, pairKey } from './person-match.js'
import { createGroup, addToGroup } from './person-links.js'

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const PAGE_SIZE = 1000
const HARD_LIMIT = 20_000

// ---------------------------------------------------------------------------
// planDetection (pure)
// ---------------------------------------------------------------------------

/**
 * planDetection({ contacts, existingSuggestions, primaryByGroup })
 *
 * Pure function — builds the candidate list from scratch given contacts and
 * any existing suggestion rows (dismissed or linked pairs are excluded).
 *
 * @param {Array}  contacts              - Full contact array for the organisation (PERSONORG.1)
 * @param {Array}  existingSuggestions   - Existing suggestion rows (for dismissed/linked exclusion)
 * @param {Map}    primaryByGroup        - groupId → primaryContactId (from person_groups)
 *
 * Returns { candidates, autoLink, review }:
 *   candidates  — full detectCandidates output
 *   autoLink    — high-confidence candidates only
 *   review      — medium + low confidence candidates
 */
export function planDetection({ contacts, existingSuggestions = [], primaryByGroup = new Map(), scopeLocationId = null }) {
  // Build dismissedPairKeys: skip pairs that are already decided
  const dismissedPairKeys = new Set(
    existingSuggestions
      .filter((s) => s.status === 'dismissed' || s.status === 'linked')
      .map((s) => pairKey(s.contact_id_a, s.contact_id_b))
  )

  // Build groupOf: contactId → groupId for contacts already in a group
  const groupOf = new Map()
  for (const c of contacts) {
    if (c.person_group_id) {
      groupOf.set(c.id, c.person_group_id)
    }
  }

  const found = detectCandidates(contacts, { dismissedPairKeys, groupOf, primaryByGroup })

  // PERSONORG.1 — the contacts are the whole organisation's, so a studio's run
  // keeps only the pairs that touch ITS contacts: its own duplicates as before,
  // plus a pair with one account here and one at a sibling studio. A pair wholly
  // at the sibling is that studio's run's to suggest and link.
  const homeOf = new Map(contacts.map((c) => [c.id, c.location_id]))
  const candidates = scopeLocationId
    ? found.filter((c) => homeOf.get(c.aId) === scopeLocationId || homeOf.get(c.bId) === scopeLocationId)
    : found

  const autoLink = candidates.filter((c) => c.confidence === 'high')
  const review = candidates.filter((c) => c.confidence !== 'high')

  return { candidates, autoLink, review }
}

// ---------------------------------------------------------------------------
// Paginated load helpers
// ---------------------------------------------------------------------------

// PERSONORG.1 — the studios a run reads: every studio of the scanned studio's
// organisation. A person who signs up at a second studio under a new email is a
// second contact homed THERE (one case, 3 Nov 2026: a Stillorgan member with two
// Hatch accounts), and a per-studio scan never put the two side by side, so the
// group that tells Hatch's boards "member at Stillorgan" was never made. Groups
// already follow the organisation (mig 767). A studio with no organisation is
// scanned alone; a failed read throws (never "no siblings").
async function loadOrgLocationIds(db, locationId) {
  const { data: studio, error: locErr } = await db
    .from('locations')
    .select('organization_id')
    .eq('id', locationId)
    .maybeSingle()
  if (locErr) throw locErr
  if (!studio?.organization_id) return [locationId]
  const { data: studios, error } = await db
    .from('locations')
    .select('id')
    .eq('organization_id', studio.organization_id)
  if (error) throw error
  const ids = (studios || []).map((l) => l.id).filter(Boolean)
  return ids.includes(locationId) ? ids : [locationId, ...ids]
}

async function loadContactsForLocations(db, locationIds) {
  const rows = []
  let pageStart = 0
  while (true) {
    const pageEnd = Math.min(pageStart + PAGE_SIZE - 1, HARD_LIMIT - 1)
    const { data: page, error } = await db
      .from('contacts')
      .select('id, location_id, name, first_name, last_name, phone, wa_phone, glofox_membership_status, person_group_id')
      .in('location_id', locationIds)
      .order('id', { ascending: true })
      .range(pageStart, pageEnd)
    if (error) throw error
    if (!Array.isArray(page) || page.length === 0) break
    rows.push(...page)
    if (page.length < PAGE_SIZE) break
    if (rows.length >= HARD_LIMIT) break
    pageStart += PAGE_SIZE
  }
  return rows
}

async function loadPrimaryByGroup(db, locationId) {
  const map = new Map()
  let pageStart = 0
  try {
    // Groups follow the organisation (mig 767; mig 769 dropped their
    // location_id): read the studio's organisation, then page its groups.
    const { data: studio, error: locErr } = await db.from('locations').select('organization_id').eq('id', locationId).maybeSingle()
    if (locErr) throw locErr
    if (!studio?.organization_id) throw new Error('studio has no organisation')
    while (true) {
      const pageEnd = Math.min(pageStart + PAGE_SIZE - 1, HARD_LIMIT - 1)
      const { data: page, error } = await db
        .from('person_groups')
        .select('id, primary_contact_id')
        .eq('organization_id', studio.organization_id)
        .order('id', { ascending: true })
        .range(pageStart, pageEnd)
      if (error) throw error
      if (!Array.isArray(page) || page.length === 0) break
      for (const g of page) {
        if (g.primary_contact_id) map.set(g.id, g.primary_contact_id)
      }
      if (page.length < PAGE_SIZE) break
      if (map.size >= HARD_LIMIT) break
      pageStart += PAGE_SIZE
    }
  } catch (e) {
    // Degrade safely: detection still runs without primaryByGroup
    console.error('[person-detect] loadPrimaryByGroup error:', e?.message || e)
  }
  return map
}

// PERSONORG.1 — the organisation's suggestions, so a cross-studio pair a
// sibling studio's staff dismissed is never re-suggested or auto-linked here.
async function loadSuggestionsForLocations(db, locationIds) {
  const rows = []
  let pageStart = 0
  while (true) {
    const pageEnd = Math.min(pageStart + PAGE_SIZE - 1, HARD_LIMIT - 1)
    const { data: page, error } = await db
      .from('person_link_suggestions')
      .select('id, contact_id_a, contact_id_b, status')
      .in('location_id', locationIds)
      .order('id', { ascending: true })
      .range(pageStart, pageEnd)
    if (error) throw error
    if (!Array.isArray(page) || page.length === 0) break
    rows.push(...page)
    if (page.length < PAGE_SIZE) break
    if (rows.length >= HARD_LIMIT) break
    pageStart += PAGE_SIZE
  }
  return rows
}

// ---------------------------------------------------------------------------
// runDetection (IO)
// ---------------------------------------------------------------------------

/**
 * runDetection(db, { locationId, commit = false, actorId })
 *
 * Dry-run (commit=false):
 *   Returns { dryRun:true, counts, autoLinkCount, totalCandidates, sample }
 *   without writing anything.
 *
 * Commit (commit=true):
 *   1. Upserts all candidates into person_link_suggestions (ignoreDuplicates).
 *   2. Links high-confidence pairs via createGroup / addToGroup.
 *   3. Updates linked suggestion rows to status='linked'.
 *   Returns { dryRun:false, counts, autoLinked, skipped, failures, totalCandidates }
 */
export async function runDetection(db, { locationId, commit = false, actorId }) {
  // 1. Load data — the whole organisation's (PERSONORG.1), scoped back to this
  //    studio's pairs in planDetection.
  const orgLocationIds = await loadOrgLocationIds(db, locationId)
  const [contacts, existingSuggestions] = await Promise.all([
    loadContactsForLocations(db, orgLocationIds),
    loadSuggestionsForLocations(db, orgLocationIds),
  ])

  // 1b. Build primaryByGroup via a location-scoped paginated load.
  // Avoids the giant .in(groupIds) URL-overflow that was silently returning
  // an empty map when there are ~895 groups (URL ~33 KB > Supabase limit).
  const primaryByGroup = await loadPrimaryByGroup(db, locationId)

  // 2. Plan
  const { candidates, autoLink, review } = planDetection({ contacts, existingSuggestions, primaryByGroup, scopeLocationId: locationId })

  const counts = {
    high: autoLink.length,
    medium: review.filter((c) => c.confidence === 'medium').length,
    low: review.filter((c) => c.confidence === 'low').length,
  }

  // 3. Dry-run — return without writing
  if (!commit) {
    return {
      dryRun: true,
      counts,
      autoLinkCount: autoLink.length,
      totalCandidates: candidates.length,
      sample: candidates.slice(0, 25),
    }
  }

  // 4. Commit path

  // 4a. Upsert ALL candidates into person_link_suggestions
  if (candidates.length > 0) {
    const suggestionRows = candidates.map((c) => ({
      location_id: locationId,
      contact_id_a: c.aId,
      contact_id_b: c.bId,
      match_method: c.method,
      confidence: c.confidence,
      reason: c.reason,
      status: 'pending',
    }))

    try {
      await db
        .from('person_link_suggestions')
        .upsert(suggestionRows, { onConflict: 'contact_id_a,contact_id_b', ignoreDuplicates: true })
    } catch (e) {
      // Non-fatal: suggestions are advisory; linking still proceeds
      console.error('[person-detect] suggestion upsert error:', e?.message || e)
    }
  }

  // 4b. Build a fast groupOf map from the loaded contacts
  const groupOfMap = new Map()
  for (const c of contacts) {
    if (c.person_group_id) {
      groupOfMap.set(c.id, c.person_group_id)
    }
  }

  // 4c. Link high-confidence pairs (best-effort per pair)
  let autoLinked = 0
  let skipped = 0
  let failures = 0

  for (const candidate of autoLink) {
    const { aId, bId, method, confidence } = candidate

    const gA = groupOfMap.get(aId)
    const gB = groupOfMap.get(bId)

    // Both already in the same group — already linked, skip
    if (gA !== undefined && gB !== undefined && gA === gB) {
      skipped++
      continue
    }

    // Both in DIFFERENT groups — do not auto-merge groups
    if (gA !== undefined && gB !== undefined && gA !== gB) {
      skipped++
      continue
    }

    try {
      if (gA === undefined && gB === undefined) {
        // Both ungrouped → create a new group
        const result = await createGroup(db, {
          contactIds: [aId, bId],
          method,
          confidence,
          actorId,
          locationId,
        })
        // Update our local groupOf map so subsequent pairs see the new group
        const newGroupId = result?.group?.id
        if (newGroupId) {
          groupOfMap.set(aId, newGroupId)
          groupOfMap.set(bId, newGroupId)
        } else {
          // createGroup succeeded (didn't throw) but returned no group id —
          // the pair cannot be tracked in-memory, so a later pair touching
          // either contact would wrongly call createGroup again. Treat this
          // as a failure so the caller can investigate.
          console.error(
            `[person-detect] createGroup returned no group id for pair ${aId}:${bId}; result:`,
            result
          )
          failures++
          continue
        }
      } else if (gA !== undefined) {
        // aId is grouped, bId is not
        await addToGroup(db, {
          groupId: gA,
          contactIds: [bId],
          method,
          confidence,
          actorId,
        })
        groupOfMap.set(bId, gA)
      } else {
        // bId is grouped, aId is not
        await addToGroup(db, {
          groupId: gB,
          contactIds: [aId],
          method,
          confidence,
          actorId,
        })
        groupOfMap.set(aId, gB)
      }

      // Mark the suggestion row as linked
      try {
        await db
          .from('person_link_suggestions')
          .update({
            status: 'linked',
            decided_by: actorId,
            decided_at: new Date().toISOString(),
          })
          .eq('contact_id_a', aId)
          .eq('contact_id_b', bId)
      } catch (e) {
        // Non-fatal: suggestion status update is advisory
        console.error('[person-detect] suggestion status update error:', e?.message || e)
      }

      autoLinked++
    } catch (e) {
      // Best-effort: one bad pair must not abort the whole commit
      console.error(`[person-detect] link error for pair ${aId}:${bId}:`, e?.message || e)
      failures++
    }
  }

  // 4d. Supersede redundant pending suggestions (both endpoints already in same group)
  const superseded = await supersedeRedundantPending(db, locationId)

  return {
    dryRun: false,
    counts,
    autoLinked,
    skipped,
    failures,
    totalCandidates: candidates.length,
    superseded,
  }
}

// ---------------------------------------------------------------------------
// supersedeRedundantPending (IO, commit-only)
// ---------------------------------------------------------------------------

/**
 * supersedeRedundantPending(db, locationId)
 *
 * Finds pending person_link_suggestions where BOTH contact endpoints already
 * share the same person_group_id (i.e. they've been auto-linked by this or
 * a previous run). Marks those suggestions status='linked' so they stop
 * cluttering the review queue.
 *
 * Best-effort: any error is caught and logged; never fails the caller.
 * Returns a count of rows superseded (0 on error or nothing to supersede).
 */
async function supersedeRedundantPending(db, locationId) {
  try {
    // Load all pending suggestions for this location
    const pendingRows = []
    let pageStart = 0
    while (true) {
      const pageEnd = Math.min(pageStart + PAGE_SIZE - 1, HARD_LIMIT - 1)
      const { data: page, error } = await db
        .from('person_link_suggestions')
        .select('id, contact_id_a, contact_id_b')
        .eq('location_id', locationId)
        .eq('status', 'pending')
        .order('id', { ascending: true })
        .range(pageStart, pageEnd)
      if (error) throw error
      if (!Array.isArray(page) || page.length === 0) break
      pendingRows.push(...page)
      if (page.length < PAGE_SIZE) break
      if (pendingRows.length >= HARD_LIMIT) break
      pageStart += PAGE_SIZE
    }

    if (pendingRows.length === 0) return 0

    // Collect distinct contact ids across all pending rows
    const contactIdSet = new Set()
    for (const row of pendingRows) {
      contactIdSet.add(row.contact_id_a)
      contactIdSet.add(row.contact_id_b)
    }
    const contactIds = [...contactIdSet]

    // Fetch current person_group_id for each contact — chunked to stay under URL limits
    const IN_CHUNK = 150
    const groupOfContact = new Map()
    for (let i = 0; i < contactIds.length; i += IN_CHUNK) {
      const chunk = contactIds.slice(i, i + IN_CHUNK)
      const { data: contactRows, error: cErr } = await db
        .from('contacts')
        .select('id, person_group_id')
        .in('id', chunk)
      if (cErr) throw cErr
      for (const c of contactRows || []) {
        if (c.person_group_id) groupOfContact.set(c.id, c.person_group_id)
      }
    }

    // Find pending suggestions where both endpoints share the same group
    const redundantIds = []
    for (const row of pendingRows) {
      const gA = groupOfContact.get(row.contact_id_a)
      const gB = groupOfContact.get(row.contact_id_b)
      if (gA && gB && gA === gB) {
        redundantIds.push(row.id)
      }
    }

    if (redundantIds.length === 0) return 0

    // Mark redundant rows as linked — chunked to stay under URL limits
    const decidedAt = new Date().toISOString()
    for (let i = 0; i < redundantIds.length; i += IN_CHUNK) {
      const chunk = redundantIds.slice(i, i + IN_CHUNK)
      const { error: uErr } = await db
        .from('person_link_suggestions')
        .update({ status: 'linked', decided_at: decidedAt })
        .in('id', chunk)
      if (uErr) throw uErr
    }

    return redundantIds.length
  } catch (e) {
    // Best-effort: cleanup failure must never fail the commit
    console.error('[person-detect] supersedeRedundantPending error:', e?.message || e)
    return 0
  }
}
