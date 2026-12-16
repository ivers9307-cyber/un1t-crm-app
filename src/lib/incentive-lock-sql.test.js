import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const sql = fs.readFileSync(path.join(process.cwd(), 'supabase/migrations/918_incentive_locks.sql'), 'utf8')

describe('mig 918 incentive locks', () => {
  it('closes the quarter table to every client session', () => {
    expect(sql).toMatch(/ALTER TABLE public\.incentive_quarter_results ENABLE ROW LEVEL SECURITY/)
    expect(sql).toMatch(/REVOKE ALL ON public\.incentive_quarter_results FROM anon, authenticated, PUBLIC/)
    expect(sql).not.toMatch(/CREATE POLICY/i)
  })

  it('audits the quarter table like the month table', () => {
    expect(sql).toMatch(/CREATE TRIGGER audit_mutation\s+AFTER INSERT OR UPDATE OR DELETE ON public\.incentive_quarter_results\s+FOR EACH ROW EXECUTE FUNCTION private\.log_mutation\('id', 'updated_by'\)/)
  })

  it('adds the pay column to month results', () => {
    expect(sql).toMatch(/ALTER TABLE public\.incentive_month_results\s+ADD COLUMN IF NOT EXISTS pay jsonb/)
  })

  for (const fn of ['lock_incentive_period(text, text, jsonb, uuid, timestamptz)', 'reopen_incentive_period(text, text, uuid[], text, uuid)']) {
    it(`${fn} is service_role only, invoker, empty search_path`, () => {
      const name = fn.split('(')[0]
      expect(sql).toMatch(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\(`))
      expect(sql).toMatch(new RegExp(`REVOKE EXECUTE ON FUNCTION public\\.${name.replace(/\(/g, '')}\\([^)]*\\)\\s+FROM PUBLIC, anon, authenticated`))
      expect(sql).toMatch(new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${name}\\([^)]*\\)\\s+TO service_role`))
    })
  }

  it('both functions are SECURITY INVOKER with search_path empty', () => {
    expect((sql.match(/SECURITY INVOKER/g) || []).length).toBe(2)
    expect((sql.match(/SET search_path = ''/g) || []).length).toBe(2)
    expect(sql).not.toMatch(/SECURITY DEFINER/)
  })

  it('locks rows first, refuses a locked row and a bad kind', () => {
    expect(sql).toMatch(/FOR UPDATE/)
    expect(sql).toMatch(/already locked/)
    expect(sql).toMatch(/p_kind NOT IN \('month', 'quarter'\)/)
    expect(sql).toMatch(/reason is required/)
  })

  it('guards the upsert against a concurrent first lock', () => {
    expect(sql).toMatch(/WHERE public\.incentive_month_results\.status <> 'locked'/)
    expect(sql).toMatch(/WHERE public\.incentive_quarter_results\.status <> 'locked'/)
    expect(sql).toMatch(/GET DIAGNOSTICS v_n = ROW_COUNT;\s+IF v_n <> v_count THEN\s+RAISE EXCEPTION 'already locked'/)
    expect(sql).not.toMatch(/two concurrent locks cannot both write/)
  })

  it('records the actor of every write in updated_by and audits on it', () => {
    expect(sql.match(/updated_by uuid REFERENCES public\.profiles\(id\)/g).length).toBe(2)
    expect(sql).toMatch(/updated_at = now\(\), updated_by = EXCLUDED\.updated_by/)
    expect((sql.match(/updated_by = p_by/g) || []).length).toBe(2)
    expect(sql).toMatch(/p_by, now\(\), NULL, now\(\), p_by/)
    for (const t of ['incentive_quarter_results', 'incentive_month_results']) {
      expect(sql).toMatch(new RegExp(`ON public\\.${t}\\s+FOR EACH ROW EXECUTE FUNCTION private\\.log_mutation\\('id', 'updated_by'\\)`))
    }
    expect(sql).not.toMatch(/log_mutation\('id', 'locked_by'\)/)
  })

  it('refuses a lock when a figure was entered after the caller read them', () => {
    expect(sql).toMatch(/p_by uuid, p_read_at timestamptz\s*\) RETURNS int/)
    expect(sql).toMatch(/FROM public\.incentive_inputs ii\s+WHERE ii\.plan_id IN \(SELECT x\.plan_id FROM jsonb_to_recordset\(p_rows\) AS x\(plan_id uuid\)\)\s+AND ii\.entered_at >= p_read_at\s*\) THEN\s+RAISE EXCEPTION 'figures changed'/)
    expect(sql).toMatch(/IF p_read_at IS NULL THEN\s+RAISE EXCEPTION/)
    // The grants name the five-argument function, so the old one is never left executable.
    expect(sql).toMatch(/REVOKE EXECUTE ON FUNCTION public\.lock_incentive_period\(text, text, jsonb, uuid, timestamptz\) FROM PUBLIC, anon, authenticated/)
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.lock_incentive_period\(text, text, jsonb, uuid, timestamptz\) TO service_role/)
  })

  it('refuses duplicate, empty and misdated input', () => {
    expect(sql).toMatch(/RAISE EXCEPTION 'duplicate plan_id'/)
    expect((sql.match(/RAISE EXCEPTION 'no plans'/g) || []).length).toBe(2)
    expect((sql.match(/period must be the first of a month/g) || []).length).toBe(2)
  })

  it('holds no real figure, name or address', () => {
    expect(sql).not.toMatch(/@(?!example\.test)[a-z0-9.-]+\.[a-z]+/i)
    expect(sql).not.toMatch(/€|£|\$\d/)
  })
})
