// scripts/fill-plan-purchase-contract-end.mjs
// RETAIN.1 one-time fill: the Glofox contract end date (mig 911) for the
// memberships whose events are still on glofox_webhook_events (purged after 90
// days). Reads each MEMBERSHIP_* event, takes what it says of the contract
// (contractEndFromWebhook), and writes it onto the ONE glofox_plan_purchases row
// of that membership instance whose contract_end_seen_at is still null.
//
// It never inserts, never goes through the record function (a replayed old
// event could move purchase dates or cancellation flags other features read),
// and writes only contract_end_at and contract_end_seen_at. The update is
// filtered on contract_end_seen_at is null, so a newer webhook that landed
// since the read is never overwritten. Apply mig 911 first.
//
// Counts only are printed: no ids, no names.
//   events read, said nothing, with an end date, with no end date,
//   no_row (no purchase row yet), ambiguous (two or more rows: nothing written),
//   already_seen (a row that already has an answer), to write, written.
//
// Dry run (default):  node scripts/fill-plan-purchase-contract-end.mjs
// Apply:              node scripts/fill-plan-purchase-contract-end.mjs --apply
import { createClient } from '@supabase/supabase-js'
import { contractEndFromWebhook } from '../src/lib/glofox-plan-purchases.js'

const apply = process.argv.includes('--apply')
const PAGE = 1000
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

const n = { events: 0, saidNothing: 0, withEnd: 0, noEnd: 0, no_row: 0, ambiguous: 0, already_seen: 0, toWrite: 0, written: 0, failed: 0 }
const toWrite = []

// Oldest first, so when one membership has several events the newest decides.
const latest = new Map()
for (let from = 0; ; from += PAGE) {
  const { data, error } = await db
    .from('glofox_webhook_events')
    .select('id, event_type, payload, received_at')
    .ilike('event_type', 'MEMBERSHIP%')
    .order('received_at', { ascending: true })
    .order('id', { ascending: true })
    .range(from, from + PAGE - 1)
  if (error) { console.error(`read of glofox_webhook_events failed: ${error.message}`); process.exit(1) }
  for (const ev of data || []) {
    n.events++
    const said = contractEndFromWebhook(ev.payload)
    if (!said) { n.saidNothing++; continue }
    if (said.contract_end_at) n.withEnd++; else n.noEnd++
    latest.set(said.user_membership_id, said.contract_end_at)
  }
  if (!data || data.length < PAGE) break
}

for (const [userMembershipId, contractEndAt] of latest) {
  const { data: rows, error } = await db
    .from('glofox_plan_purchases')
    .select('id, contract_end_seen_at')
    .eq('user_membership_id', userMembershipId)
    .order('id', { ascending: true })
    .range(0, 1)
  if (error) { console.error(`read of glofox_plan_purchases failed: ${error.message}`); process.exit(1) }
  if (!rows || rows.length === 0) { n.no_row++; continue }
  if (rows.length > 1) { n.ambiguous++; continue }
  if (rows[0].contract_end_seen_at != null) { n.already_seen++; continue }
  n.toWrite++
  toWrite.push({ id: rows[0].id, contractEndAt })
}

if (apply) {
  const seenAt = new Date().toISOString()
  for (const w of toWrite) {
    const { data, error } = await db
      .from('glofox_plan_purchases')
      .update({ contract_end_at: w.contractEndAt, contract_end_seen_at: seenAt })
      .eq('id', w.id)
      .is('contract_end_seen_at', null)
      .select('id')
    if (error) { n.failed++; console.error(`write failed: ${error.message}`); continue }
    n.written += (data || []).length
  }
}

console.log(`events read ${n.events}, said nothing ${n.saidNothing}, with an end date ${n.withEnd}, with no end date ${n.noEnd}`)
console.log(`memberships: no_row ${n.no_row}, ambiguous ${n.ambiguous}, already_seen ${n.already_seen}, to write ${n.toWrite}`)
if (!apply) { console.log('Dry run: re-run with --apply to write.'); process.exit(0) }
console.log(`written ${n.written}, failed ${n.failed}`)
process.exit(n.failed ? 1 : 0)
