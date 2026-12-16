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
    expect(sql).toMatch(/CREATE TRIGGER audit_mutation\s+AFTER INSERT OR UPDATE OR DELETE ON public\.incentive_quarter_results\s+FOR EACH ROW EXECUTE FUNCTION private\.log_mutation\('id', 'locked_by'\)/)
  })

  it('adds the pay column to month results', () => {
    expect(sql).toMatch(/ALTER TABLE public\.incentive_month_results\s+ADD COLUMN IF NOT EXISTS pay jsonb/)
  })

  for (const fn of ['lock_incentive_period(text, text, jsonb, uuid)', 'reopen_incentive_period(text, text, uuid[], text, uuid)']) {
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

  it('holds no real figure, name or address', () => {
    expect(sql).not.toMatch(/@(?!example\.test)[a-z0-9.-]+\.[a-z]+/i)
    expect(sql).not.toMatch(/€|£|\$\d/)
  })
})
