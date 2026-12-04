-- 901 — contracts are read-only for browser and phone sessions. The read
-- (contracts_read: the recipient their own, an owner their organisation's, a
-- master all) is unchanged; every write is server code on the service role.
--
-- NOT APPLIED when this file was written. Forward-only and idempotent.
-- Behaviour is proven ahead of apply by tests/role-access.test.js, which
-- replays this file until supabase/schema/access.json holds it.
--
-- ===========================================================================
-- THE RULE
-- ===========================================================================
-- A contract's text and variables are frozen when it is issued (mig 106), and
-- its status moves only through the routes, which check who is asking and
-- which move is allowed, capture the signature and write the audit event:
--   GET  /api/contracts/[id] and /account/contracts/[id]   issued -> viewed
--   POST /api/contracts/[id]/sign                          -> signed
--   POST /api/contracts/[id]/decline                       -> declined
--   POST /api/contracts/[id]/revoke, /discard, /send, /resend, /pdf
--   POST /api/contracts (issue), the contract-reminders cron
-- All of them write with the service role. The table still carried three
-- client write policies (migs 106, 320, 626) and INSERT, UPDATE and DELETE
-- for `authenticated`:
--   contracts_insert   a master, or an owner in the contract's organisation
--   contracts_update   the same two, OR the person the contract is issued to
--                      (any column of their own row, at any status, active or
--                      not)
--   contracts_delete   a master, or an owner in the contract's organisation
-- so the database, unlike the routes, did not hold a contract to what was
-- issued. No trigger or constraint did either.
--
-- ===========================================================================
-- THE FIX
-- ===========================================================================
--   REVOKE INSERT, UPDATE, DELETE (and TRUNCATE, REFERENCES, TRIGGER,
--   MAINTAIN, gone since mig 677) from authenticated; REVOKE ALL from anon and
--   PUBLIC (a no-op since 677). Never SELECT. DROP the three write policies.
--   End state: authenticated SELECT only, through contracts_read; a client
--   write is 42501. contracts_read, the updated_at trigger and the storage
--   policies on the contracts bucket (two of which read this table as the
--   caller, for SELECT) are untouched.
--
-- GRANT DECISION: SELECT stays with authenticated; nothing is granted.
--
-- CONSUMERS CHECKED (source only, nothing live): no file under src/ that runs
-- in a browser, nothing in mobile/ or shared/ (or their git history), and
-- nothing in champ-app, champ-bridge, un1t-platform or un1t-sentinel reads or
-- writes this table with a session client. The phone and the web account
-- pages call the /api/contracts routes. BEFORE APPLYING, confirm it live: no
-- INSERT, UPDATE or DELETE on public.contracts by the authenticated role in
-- pg_stat_statements or the edge logs.
--
-- AFTER APPLYING: run the security advisor; refresh supabase/schema/access.json
-- and the snapshot; run tests/role-access.test.js.
--
-- ROLLBACK (run as one transaction; the policy text is mig 626's):
--   GRANT INSERT, UPDATE, DELETE ON public.contracts TO authenticated;
--   then re-create contracts_insert, contracts_update and contracts_delete
--   from supabase/migrations/626_rls_helpers_require_active.sql.
-- ===========================================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

-- Pre-check: contracts carries only the four policies this file knows (a write
-- policy may already be gone: a second run is a no-op) and still has its read.
-- Anything else aborts before a privilege or policy changes.
DO $$
DECLARE
  v_bad text;
BEGIN
  SELECT string_agg(policyname || ' ' || cmd, ', ' ORDER BY policyname) INTO v_bad
    FROM pg_policies
   WHERE schemaname = 'public' AND tablename = 'contracts'
     AND (policyname, cmd) NOT IN (('contracts_read', 'SELECT'), ('contracts_insert', 'INSERT'),
                                   ('contracts_update', 'UPDATE'), ('contracts_delete', 'DELETE'));
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'mig 901: public.contracts carries a policy this file does not know: %', v_bad;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies
                  WHERE schemaname = 'public' AND tablename = 'contracts'
                    AND policyname = 'contracts_read' AND cmd = 'SELECT') THEN
    RAISE EXCEPTION 'mig 901: public.contracts has no contracts_read (the recipient and owner read); refusing to run';
  END IF;
END $$;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public.contracts
  FROM authenticated;
REVOKE ALL ON public.contracts FROM anon, PUBLIC;

DROP POLICY IF EXISTS contracts_insert ON public.contracts;
DROP POLICY IF EXISTS contracts_update ON public.contracts;
DROP POLICY IF EXISTS contracts_delete ON public.contracts;

-- Self-check, from the catalog and never from this file's text (mig 153's
-- lesson): RLS on; anon and PUBLIC hold nothing; authenticated holds SELECT
-- and nothing else, table and column level; exactly one policy, the read.
-- Any failure raises and the whole file rolls back.
DO $$
DECLARE
  v_role text;
  v_priv text;
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.contracts'::regclass) THEN
    RAISE EXCEPTION 'mig 901: row level security is off on public.contracts';
  END IF;

  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated', 'public'] LOOP
    FOREACH v_priv IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN'] LOOP
      IF NOT (v_role = 'authenticated' AND v_priv = 'SELECT')
         AND has_table_privilege(v_role, 'public.contracts', v_priv) THEN
        RAISE EXCEPTION 'mig 901: % holds % on public.contracts', v_role, v_priv;
      END IF;
    END LOOP;
    FOREACH v_priv IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'REFERENCES'] LOOP
      IF NOT (v_role = 'authenticated' AND v_priv = 'SELECT')
         AND has_any_column_privilege(v_role, 'public.contracts', v_priv) THEN
        RAISE EXCEPTION 'mig 901: % holds column-level % on public.contracts', v_role, v_priv;
      END IF;
    END LOOP;
  END LOOP;

  IF NOT has_table_privilege('authenticated', 'public.contracts', 'SELECT') THEN
    RAISE EXCEPTION 'mig 901: authenticated lost SELECT on public.contracts (contracts_read and the contracts bucket policies need it)';
  END IF;

  IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'contracts') <> 1
     OR NOT EXISTS (SELECT 1 FROM pg_policies
                     WHERE schemaname = 'public' AND tablename = 'contracts'
                       AND policyname = 'contracts_read' AND cmd = 'SELECT'
                       AND permissive = 'PERMISSIVE' AND roles::text = '{authenticated}') THEN
    RAISE EXCEPTION 'mig 901: public.contracts should keep exactly one policy, contracts_read FOR SELECT TO authenticated';
  END IF;

  RAISE NOTICE 'mig 901: contracts is authenticated SELECT only, through contracts_read; every write is service_role.';
END $$;

COMMIT;
