// CLASSCOACH.2 — mig 923: the coach tables and the set_coaches ledger op.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const read = (f) => readFileSync(join(process.cwd(), 'supabase/migrations', f), 'utf8').replace(/\s+/g, ' ')

describe('mig 923 class coach sync', () => {
  const s = read('923_class_coach_sync.sql')

  it('admits origin roster_sync and keeps every origin mig 844 allowed', () => {
    const origins = (sql) => sql.match(/CHECK \(origin IN \(([^)]*)\)\)/)[1].split(', ')
    expect(origins(s)).toEqual([...origins(read('844_un1t_write_events_paylink_origin.sql')), "'roster_sync'"])
  })

  it('both tables are closed to client sessions', () => {
    for (const t of ['un1t_coach_links', 'un1t_class_coaches']) {
      expect(s).toContain(`ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY`)
      expect(s).toContain(`REVOKE ALL ON public.${t} FROM anon, authenticated, PUBLIC`)
    }
    expect(s).not.toMatch(/CREATE POLICY/i)
  })
})
