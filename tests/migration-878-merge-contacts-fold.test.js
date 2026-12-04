// MERGEFOLD.1 — shape guard for migration 878 (public.merge_contacts folds
// contact_studios).
//
// Migration 533's function re-points every column that references contacts(id).
// contact_studios (mig 764) refuses a change of contact_id, so every merge of a
// contact holding a deal rolled back from 20 Oct 2026 until this migration.
// Like tests/migration-533-merge-contacts.test.js, this repo cannot execute the
// function before it reaches production, so these assertions pin the properties
// that make the fold safe, against the statements (comments stripped).

import { describe, it, expect } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { sqlCode } from './helpers/sql-code.js'

const FILE = path.resolve(
  import.meta.dirname,
  '../supabase/migrations/878_merge_contacts_folds_contact_studios.sql',
)
const OLD = path.resolve(
  import.meta.dirname,
  '../supabase/migrations/533_merge_contacts_transaction.sql',
)

const sql = existsSync(FILE) ? sqlCode(readFileSync(FILE, 'utf8')).toLowerCase() : ''
const old = existsSync(OLD) ? sqlCode(readFileSync(OLD, 'utf8')).toLowerCase() : ''

// The statements between two markers, so an assertion can speak about one pass.
function between(start, end) {
  const a = sql.indexOf(start)
  const b = sql.indexOf(end, a + 1)
  return a === -1 || b === -1 ? '' : sql.slice(a, b)
}

describe('migration 878 — same function, same door', () => {
  it('replaces the function under the signature the JS wrapper calls', () => {
    expect(sql).toMatch(/create or replace function public\.merge_contacts\(/)
    expect(sql).toMatch(/p_survivor_id\s+uuid/)
    expect(sql).toMatch(/p_loser_id\s+uuid/)
    expect(sql).toMatch(/p_merged_fields\s+jsonb/)
    expect(sql).toMatch(/p_merged_tags\s+text\[\]/)
    // A drop would lose the grants for a moment and is not needed: the
    // signature has not changed.
    expect(sql).not.toMatch(/drop function/)
  })

  it('stays SECURITY INVOKER, service_role only', () => {
    expect(sql).toMatch(/security invoker/)
    expect(sql).not.toMatch(/security definer/)
    expect(sql).toMatch(/set search_path = public/)
    expect(sql).toMatch(/revoke execute on function public\.merge_contacts\(uuid, uuid, jsonb, text\[\]\)\s*from public, anon, authenticated/)
    expect(sql).toMatch(/grant execute on function public\.merge_contacts\(uuid, uuid, jsonb, text\[\]\)\s*to service_role/)
  })

  it('never reaches into schema private (service_role has no USAGE there)', () => {
    expect(sql).not.toMatch(/private\./)
  })

  it('stamps the same columns migration 533 did', () => {
    const list = s => (s.match(/c_stampable constant text\[\] := array\[([^\]]+)\]/) || [])[1]?.replace(/\s+/g, '')
    expect(list(sql)).toBeTruthy()
    expect(list(sql)).toBe(list(old))
  })
})

describe('migration 878 — contact_studios is folded, never re-pointed', () => {
  it('names contact_studios as the one folded table', () => {
    expect(sql).toMatch(/c_folded constant text\[\] := array\['contact_studios'\]/)
  })

  it('leaves the folded tables out of the dedupe and out of the re-point', () => {
    const dedupe = between('join pg_index ix', "'delete from public.%i")
    const repoint = between('select cl.relname as tbl, att.attname as col', "execute format('update public.%i set %i = $1 where %i = $2'")
    expect(dedupe).toMatch(/cl\.relname <> all \(c_folded\)/)
    expect(repoint).toMatch(/cl\.relname <> all \(c_folded\)/)
  })

  it('folds before the re-point, so the freeze trigger is never reached', () => {
    const fold = sql.indexOf('insert into public.contact_studios')
    const repoint = sql.indexOf("execute format('update public.%i set %i = $1 where %i = $2'")
    expect(fold).toBeGreaterThan(-1)
    expect(repoint).toBeGreaterThan(fold)
  })

  it('gives the survivor a row for a studio only the loser was at, by INSERT', () => {
    const insert = between('insert into public.contact_studios', 'get diagnostics v_count = row_count')
    expect(insert).toMatch(/select p_survivor_id, l\.location_id/)
    expect(insert).toMatch(/where l\.contact_id = p_loser_id/)
    expect(insert).toMatch(/not exists \(select 1 from public\.contact_studios s\s+where s\.contact_id = p_survivor_id and s\.location_id = l\.location_id\)/)
    // The sync-owned membership facts (mig 770) are never derived, so they
    // must be carried or they are lost with the loser.
    for (const col of ['membership_plan', 'membership_status', 'membership_since', 'membership_ended_at']) {
      expect(insert, col).toMatch(new RegExp(`l\\.${col}`))
    }
  })

  it('widens the survivor row where both were at a studio, and never sets a key', () => {
    const update = between('update public.contact_studios s', 'get diagnostics v_count = row_count;\n  v_studios := v_studios + v_count')
    expect(update).toBeTruthy()
    // The freeze trigger raises on either key: the fold must not name them in SET.
    const set = update.slice(0, update.indexOf('from public.contact_studios l'))
    expect(set).not.toMatch(/\bcontact_id\s*=/)
    expect(set).not.toMatch(/\blocation_id\s*=/)
    expect(update).toMatch(/where s\.contact_id = p_survivor_id\s+and l\.contact_id = p_loser_id\s+and l\.location_id = s\.location_id/)
    expect(set).toMatch(/first_seen_at = least\(s\.first_seen_at, l\.first_seen_at\)/)
    expect(set).toMatch(/last_seen_at\s+= greatest\(s\.last_seen_at, l\.last_seen_at\)/)
  })

  it('keeps both CHECKs true: ended_at follows status, the four membership facts move together', () => {
    const update = between('update public.contact_studios s', 'from public.contact_studios l\n   where s.contact_id')
    expect(update).toMatch(/ended_at = case when 'active' in \(s\.status, l\.status\) then null else s\.ended_at end/)
    for (const col of ['membership_plan', 'membership_since', 'membership_ended_at']) {
      expect(update, col).toMatch(new RegExp(`${col}\\s+= case when s\\.membership_status is null then l\\.${col}\\s+else s\\.${col}\\s+end`))
    }
    expect(update).toMatch(/membership_status\s+= coalesce\(s\.membership_status, l\.membership_status\)/)
  })

  it('reports the fold in the folded counts the UI reads', () => {
    expect(sql).toMatch(/jsonb_build_object\('contact_studios\.contact_id', v_studios\)/)
  })

  it('still deletes the loser last, after the stamp', () => {
    const stamp = sql.indexOf('update public.contacts c')
    const del = sql.indexOf('delete from public.contacts where id = p_loser_id')
    expect(stamp).toBeGreaterThan(sql.indexOf('insert into public.contact_studios'))
    expect(del).toBeGreaterThan(stamp)
  })

  it('checks itself after applying', () => {
    expect(sql).toMatch(/mig 878: merge_contacts does not fold contact_studios/)
  })
})
