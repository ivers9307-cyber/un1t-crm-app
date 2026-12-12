// scripts/fill-plan-purchase-contract-end.mjs
// RETAIN.1 one-time fill: the Glofox contract end date (mig 911) for the
// memberships whose events are still on glofox_webhook_events (purged after 90
// days). Reads each MEMBERSHIP_* event, takes what it says of the contract
// (contractEndFromWebhook), and writes it onto the ONE glofox_plan_purchases row
// of that membership at the event's OWN studio whose contract_end_seen_at is
// still null.
//
// Studio scope: an event's branch_id is resolved to its studio from the
// connection registry (channel_connections: platform 'glofox',
// external_account_id = branch_id, is_active, exactly one row; each distinct
// branch is looked up once). An event with no branch_id, or a branch with no
// row or more than one, is skipped and counted no_studio. Memberships are keyed
// by (location_id, user_membership_id), the table's unique key, and every read
// and write of glofox_plan_purchases filters location_id, so an event stored
// under one studio can never write to another studio's row.
//
// glofox_webhook_events holds one row per membership instance (the webhook
// upserts on event_id, the entity id) with its LATEST payload, so there is
// nothing to order for "the newest event decides"; the .order() below only
// keeps paging stable.
//
// It never inserts, never goes through the record function (a replayed old
// event could move purchase dates or cancellation flags other features read),
// and writes only contract_end_at and contract_end_seen_at. The update is
// filtered on contract_end_seen_at is null, so a newer webhook that landed
// since the read is never overwritten. Apply mig 911 first.
//
// Counts only are printed: no ids, no names.
//   events:      read, no_studio, said nothing, with an end date, with no end date
//   memberships: no_row (no purchase row at that studio), already_seen, to write
//   under --apply: written, failed
//
// Dry run (default):  node scripts/fill-plan-purchase-contract-end.mjs
// Apply:              node scripts/fill-plan-purchase-contract-end.mjs --apply
import { createClient } from '@supabase/supabase-js'
import { contractEndFromWebhook } from '../src/lib/glofox-plan-purchases.js'

const apply = process.argv.includes('--apply')
const PAGE = 1000
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

const n = { events: 0, no_studio: 0, saidNothing: 0, withEnd: 0, noEnd: 0, no_row: 0, already_seen: 0, toWrite: 0, written: 0, failed: 0 }

// branch_id -> location_id, or null when the branch names no single studio.
const studioOfBranch = new Map()
async function resolveStudio(branchId) {
  if (typeof branchId !== 'string' || !branchId.trim()) return null
  if (studioOfBranch.has(branchId)) return studioOfBranch.get(branchId)
  const { data, error } = await db
    .from('channel_connections')
    .select('location_id')
    .eq('platform', 'glofox')
    .eq('external_account_id', branchId)
    .eq('is_active', true)
    .limit(2)
  if (error) { console.error(`read of channel_connections failed: ${error.message}`); process.exit(1) }
  const id = data && data.length === 1 && data[0].location_id ? data[0].location_id : null
  studioOfBranch.set(branchId, id)
  return id
}

// `${location_id}|${user_membership_id}` -> { locationId, userMembershipId, contractEndAt }
const said = new Map()
for (let from = 0; ; from += PAGE) {
  const { data, error } = await db
    .from('glofox_webhook_events')
    .select('id, event_type, branch_id, payload')
    .in('event_type', ['MEMBERSHIP_CREATED', 'MEMBERSHIP_UPDATED', 'MEMBERSHIP_DELETED'])
    .order('id', { ascending: true })
    .range(from, from + PAGE - 1)
  if (error) { console.error(`read of glofox_webhook_events failed: ${error.message}`); process.exit(1) }
  for (const ev of data || []) {
    n.events++
    const locationId = await resolveStudio(ev.branch_id)
    if (!locationId) { n.no_studio++; continue }
    const c = contractEndFromWebhook(ev.payload)
    if (!c) { n.saidNothing++; continue }
    if (c.contract_end_at) n.withEnd++; else n.noEnd++
    said.set(`${locationId}|${c.user_membership_id}`, { locationId, userMembershipId: c.user_membership_id, contractEndAt: c.contract_end_at })
  }
  if (!data || data.length < PAGE) break
}

const toWrite = []
for (const s of said.values()) {
  // (location_id, user_membership_id) is unique: zero or one row.
  const { data: row, error } = await db
    .from('glofox_plan_purchases')
    .select('id, contract_end_seen_at')
    .eq('location_id', s.locationId)
    .eq('user_membership_id', s.userMembershipId)
    .maybeSingle()
  if (error) { console.error(`read of glofox_plan_purchases failed: ${error.message}`); process.exit(1) }
  if (!row) { n.no_row++; continue }
  if (row.contract_end_seen_at != null) { n.already_seen++; continue }
  n.toWrite++
  toWrite.push({ id: row.id, locationId: s.locationId, contractEndAt: s.contractEndAt })
}

if (apply) {
  const seenAt = new Date().toISOString()
  for (const w of toWrite) {
    const { data, error } = await db
      .from('glofox_plan_purchases')
      .update({ contract_end_at: w.contractEndAt, contract_end_seen_at: seenAt })
      .eq('id', w.id)
      .eq('location_id', w.locationId)
      .is('contract_end_seen_at', null)
      .select('id')
    if (error) { n.failed++; console.error(`write failed: ${error.message}`); continue }
    n.written += (data || []).length
  }
}

console.log(`events: read ${n.events}, no_studio ${n.no_studio}, said nothing ${n.saidNothing}, with an end date ${n.withEnd}, with no end date ${n.noEnd}`)
console.log(`memberships: no_row ${n.no_row}, already_seen ${n.already_seen}, to write ${n.toWrite}`)
if (!apply) { console.log('Dry run: re-run with --apply to write.'); process.exit(0) }
console.log(`written ${n.written}, failed ${n.failed}`)
process.exit(n.failed ? 1 : 0)
