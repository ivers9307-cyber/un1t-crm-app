// AUDLISTS.1 — saved lists of people (contact_lists / contact_list_members,
// mig 882). The ONE module that reads and writes them, for the session routes
// (/api/contacts/lists) and the staff MCP tools alike.
//
// A list is a named SNAPSHOT of people at one studio: made once, from an
// audience filter or from chosen people, then included or excluded by any
// audience filter through the `contact_list` field (audience-fact-loaders.js).
// It replaces the pasted `id in [...]` filter row, which had no name, could
// not be excluded and did not fit a request URL above ~205 people.
//
// A list carries NO consent and is not a send list: an email or a broadcast to
// a list still passes the audience view's consent and deliverability gates.
//
// Every read is scoped to the list's studio; another studio's list is "not
// found", never refused. Tables are service-role only (no client reads them).
import { selectAll } from '@/lib/select-all'
import { buildEligibleAudienceQuery } from '@/lib/audience-eligibility'
import { resolveVirtualIdSets } from '@/lib/audience-filter'

/** The most people one list can hold. */
export const LIST_MAX_PEOPLE = 20_000
/** The most lists a studio can keep. */
export const LISTS_MAX_PER_STUDIO = 200
export const LIST_NAME_MAX = 120
const INSERT_CHUNK = 500
const ID_CHUNK = 150
const PAGE = 1000

export const LIST_COLS = 'id, location_id, name, description, source, created_via, created_by, created_at'

/** A refusal a route or tool turns into its own answer: { code, message }. */
export class ContactListError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'ContactListError'
    this.code = code
  }
}

const chunks = (list, size) => {
  const out = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

async function memberCount(db, listId) {
  const { count, error } = await db
    .from('contact_list_members')
    .select('contact_id', { count: 'exact', head: true })
    .eq('list_id', listId)
  if (error) throw new Error(`list size read failed: ${error.message}`)
  return count ?? 0
}

/** This studio's lists, by name, each with its size. */
export async function listContactLists(db, locationId) {
  const { data, error } = await db
    .from('contact_lists')
    .select(LIST_COLS)
    .eq('location_id', locationId)
    .order('name', { ascending: true })
    .limit(LISTS_MAX_PER_STUDIO)
  if (error) throw new Error(`list read failed: ${error.message}`)
  const lists = data || []
  const sizes = await Promise.all(lists.map((l) => memberCount(db, l.id)))
  return lists.map((l, i) => ({ ...l, people: sizes[i] }))
}

/** One list at this studio, or null (another studio's list is null too). */
export async function loadContactList(db, locationId, listId) {
  const { data, error } = await db
    .from('contact_lists')
    .select(LIST_COLS)
    .eq('id', listId)
    .eq('location_id', locationId)
    .maybeSingle()
  if (error) throw new Error(`list read failed: ${error.message}`)
  return data || null
}

/**
 * Everyone an audience filter MATCHES at the studio (public.studio_contacts,
 * no consent or deliverability gate: a list is who the people are, and the
 * send applies its own gates). Paged; the filter's virtual fields resolve once.
 */
export async function audienceContactIds(db, { filter, locationId }) {
  const virtualSets = await resolveVirtualIdSets({ db, filter, locationId })
  const ids = []
  for (let from = 0; ; from += PAGE) {
    const { query } = await buildEligibleAudienceQuery({ db, channel: null, filter, locationId, columns: 'id', virtualSets })
    const { data, error } = await query.order('id', { ascending: true }).range(from, from + PAGE - 1)
    if (error) throw new Error(`audience read failed: ${error.message}`)
    for (const row of data || []) ids.push(row.id)
    if (!data || data.length < PAGE) break
    if (ids.length > LIST_MAX_PEOPLE) break
  }
  return ids
}

/** The subset of `contactIds` that are people at this studio (studio_contacts). */
export async function contactIdsAtStudio(db, locationId, contactIds) {
  const wanted = [...new Set((contactIds || []).filter(Boolean))]
  const found = new Set()
  for (const part of chunks(wanted, ID_CHUNK)) {
    const { data, error } = await db
      .from('studio_contacts')
      .select('id')
      .eq('studio_location_id', locationId)
      .in('id', part)
    if (error) throw new Error(`contact read failed: ${error.message}`)
    for (const row of data || []) found.add(row.id)
  }
  return wanted.filter((id) => found.has(id))
}

/**
 * Make a list at a studio from `contactIds` (already known to be people at
 * this studio: audienceContactIds or contactIdsAtStudio).
 * @returns {Promise<{ id, name, people }>}
 * @throws ContactListError 'empty' | 'too_large' | 'conflict' | 'too_many_lists'
 */
export async function createContactList(db, { locationId, name, description = null, source, createdVia, createdBy, contactIds }) {
  const ids = [...new Set((contactIds || []).filter(Boolean))]
  if (ids.length === 0) throw new ContactListError('empty', 'Nobody matches, so there is no list to save.')
  if (ids.length > LIST_MAX_PEOPLE) {
    throw new ContactListError('too_large', `A list can hold at most ${LIST_MAX_PEOPLE.toLocaleString('en-IE')} people; this one would hold more. Narrow it first.`)
  }
  const { count: existing, error: countErr } = await db
    .from('contact_lists')
    .select('id', { count: 'exact', head: true })
    .eq('location_id', locationId)
  if (countErr) throw new Error(`list count failed: ${countErr.message}`)
  if ((existing ?? 0) >= LISTS_MAX_PER_STUDIO) {
    throw new ContactListError('too_many_lists', `This studio already has ${LISTS_MAX_PER_STUDIO} saved lists. Delete one it no longer uses first.`)
  }

  const { data: list, error } = await db
    .from('contact_lists')
    .insert({ location_id: locationId, name: String(name).trim(), description, source, created_via: createdVia, created_by: createdBy })
    .select('id, name')
    .single()
  if (error) {
    if (error.code === '23505' || /duplicate key|unique constraint/i.test(error.message || '')) {
      throw new ContactListError('conflict', 'A list with this name already exists at this studio.')
    }
    throw new Error(`list insert failed: ${error.message}`)
  }
  if (!list) throw new Error('list insert failed: no row returned')

  // The members, in chunks. A failed chunk removes the list again (its members
  // cascade), so a half-written list is never left behind looking complete.
  for (const part of chunks(ids, INSERT_CHUNK)) {
    const { error: memberErr } = await db
      .from('contact_list_members')
      .insert(part.map((contact_id) => ({ list_id: list.id, contact_id })))
    if (memberErr) {
      const { error: undoErr } = await db.from('contact_lists').delete().eq('id', list.id).eq('location_id', locationId)
      throw new Error(`list members insert failed: ${memberErr.message}${undoErr ? ` (and the empty list could not be removed: ${undoErr.message})` : ''}`)
    }
  }
  return { id: list.id, name: list.name, people: ids.length }
}

/** Contact ids on a list. The caller has already checked the list's studio. */
export async function contactListMemberIds(db, listId) {
  const rows = await selectAll((from, to) => db
    .from('contact_list_members')
    .select('contact_id')
    .eq('list_id', listId)
    .order('contact_id', { ascending: true })
    .range(from, to))
  return [...new Set(rows.map((r) => r?.contact_id).filter(Boolean))]
}

const names = (filter, listId) => JSON.stringify(filter ?? null).includes(listId)

/**
 * What at this studio still names the list in an audience filter and has not
 * finished: a campaign or broadcast not yet sent, a saved segment, a sequence.
 * Deleting a list under one of those would make its send fail. A failed read
 * throws: "could not check" is never "nothing uses it".
 * @returns {Promise<string[]>} human labels, e.g. 'the email "Sale" (draft)'
 */
export async function contactListUses(db, locationId, listId) {
  const read = async (table, cols, refine) => {
    const rows = await selectAll((from, to) => refine(db.from(table).select(cols).eq('location_id', locationId))
      .order('id', { ascending: true }).range(from, to))
    return rows
  }
  const [campaigns, broadcasts, segments, sequences] = await Promise.all([
    read('campaigns', 'id, name, status, audience_filter', (q) => q.in('status', ['draft', 'scheduled', 'queued', 'sending'])),
    read('whatsapp_broadcasts', 'id, name, status, audience_filter', (q) => q.in('status', ['draft', 'scheduled', 'sending', 'paused'])),
    read('contact_segments', 'id, name, filter', (q) => q),
    read('email_sequences', 'id, name, status, audience_filter', (q) => q),
  ])
  return [
    ...campaigns.filter((r) => names(r.audience_filter, listId)).map((r) => `the email "${r.name}" (${r.status})`),
    ...broadcasts.filter((r) => names(r.audience_filter, listId)).map((r) => `the WhatsApp broadcast "${r.name}" (${r.status})`),
    ...segments.filter((r) => names(r.filter, listId)).map((r) => `the segment "${r.name}"`),
    ...sequences.filter((r) => names(r.audience_filter, listId)).map((r) => `the sequence "${r.name}"`),
  ]
}

/**
 * Delete a list at this studio. Refused while something unfinished names it.
 * @throws ContactListError 'not_found' | 'in_use'
 */
export async function deleteContactList(db, locationId, listId) {
  const list = await loadContactList(db, locationId, listId)
  if (!list) throw new ContactListError('not_found', 'List not found.')
  const uses = await contactListUses(db, locationId, listId)
  if (uses.length) {
    throw new ContactListError('in_use', `This list is still used by ${uses.slice(0, 3).join(', ')}${uses.length > 3 ? ` and ${uses.length - 3} more` : ''}. Remove it from there first.`)
  }
  const { error } = await db.from('contact_lists').delete().eq('id', listId).eq('location_id', locationId)
  if (error) throw new Error(`list delete failed: ${error.message}`)
  return { id: list.id, name: list.name }
}
