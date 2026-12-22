// CLASSCOACH.3 — mig 925: "not a coach there" is a remembered choice.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'

const MIG = readFileSync(path.resolve(import.meta.dirname, '../supabase/migrations/925_coach_link_none.sql'), 'utf8')

describe('mig 925', () => {
  it('lets several people be "not a coach there", keeps one person per coach, and re-applies', async () => {
    const db = new PGlite()
    await db.exec(`CREATE TABLE public.un1t_coach_links (location_id int, profile_id int, un1t_user_id text NOT NULL, updated_by uuid,
      PRIMARY KEY (location_id, profile_id), CONSTRAINT un1t_coach_links_one_profile UNIQUE (location_id, un1t_user_id))`)
    await db.exec(MIG)
    await db.exec(MIG)
    await db.exec(`INSERT INTO public.un1t_coach_links (location_id, profile_id, un1t_user_id) VALUES (1, 1, NULL), (1, 2, NULL), (1, 3, 'c1')`)
    await expect(db.exec(`INSERT INTO public.un1t_coach_links (location_id, profile_id, un1t_user_id) VALUES (1, 4, 'c1')`)).rejects.toThrow(/one_profile/)
  })
})
