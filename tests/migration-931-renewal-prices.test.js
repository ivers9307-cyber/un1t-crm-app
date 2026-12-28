// RENEWPRICE.1 — mig 931: the renewal price table and its ledger op and origin.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { UN1T_WRITE_OPS } from '../src/lib/un1t-online-write-judge.js'

const read = (f) => readFileSync(join(process.cwd(), 'supabase/migrations', f), 'utf8').replace(/\s+/g, ' ')

describe('mig 931 renewal prices', () => {
  const s = read('931_renewal_prices.sql')

  it('the ledger admits exactly the ops the code knows', () => {
    const list = s.match(/un1t_write_events_op_check CHECK \(op IN \(([^)]*)\)\)/)[1]
    expect(list.match(/'([a-z_]+)'/g).map((x) => x.slice(1, -1)).sort()).toEqual([...UN1T_WRITE_OPS].sort())
  })

  it('admits origin renewal_price and keeps every origin mig 923 allowed', () => {
    const origins = (sql) => sql.match(/CHECK \(origin IN \(([^)]*)\)\)/)[1].split(', ')
    expect(origins(s)).toEqual([...origins(read('923_class_coach_sync.sql')), "'renewal_price'"])
  })

  it('is closed to client sessions', () => {
    expect(s).toContain('ALTER TABLE public.un1t_renewal_prices ENABLE ROW LEVEL SECURITY')
    expect(s).toContain('REVOKE ALL ON public.un1t_renewal_prices FROM anon, authenticated, PUBLIC')
    expect(s).not.toMatch(/CREATE POLICY/i)
  })
})
