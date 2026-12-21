-- 923 — CLASSCOACH.2: the roster fills the coach slot of un1t.online classes.
--
-- WHY. A un1t.online class says "Coach to be confirmed" until a person picks a
-- coach there. The CRM already knows who is rostered. A cron
-- (src/app/api/cron/class-coach-sync/route.js) sets the slot from the published
-- roster at each studio that switched it on
-- (locations.settings.un1t_online.class_coaches_enabled, default off).
--
-- WHAT.
--   (1) un1t_coach_links: which un1t.online coach a staff profile is, per
--       studio. Linked by hand: the two systems can hold different emails.
--   (2) un1t_class_coaches: what the CRM last put on each class, so a coach a
--       PERSON set in un1t.online is recognised and left alone.
--         coach_ids    the coaches the CRM last set ('{}' = it cleared the
--                      slot); null = the CRM never set this class.
--         pending_ids  written BEFORE a send, cleared once the answer is known,
--                      so a crash in between never makes our own write look
--                      like a person's.
--         manual       the class was last found holding someone else's choice.
--         last_code    why the last attempt failed; backs off the next one.
--   (3) un1t_write_events admits op 'set_coaches' and origin 'roster_sync'.
--       Every op and origin of migs 788 and 844 is kept.
--
-- GRANTS. Both tables are service_role only: RLS on, no policy, nothing for
-- anon or authenticated.
--
-- ORDER. Apply BEFORE the CLASSCOACH.2 code deploys. The heartbeat row is mig
-- 924, applied right AFTER it.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.un1t_coach_links (
  location_id uuid NOT NULL REFERENCES public.locations(id) ON DELETE CASCADE,
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  un1t_user_id text NOT NULL,
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (location_id, profile_id),
  CONSTRAINT un1t_coach_links_one_profile UNIQUE (location_id, un1t_user_id)
);
CREATE INDEX IF NOT EXISTS un1t_coach_links_profile ON public.un1t_coach_links (profile_id);
CREATE INDEX IF NOT EXISTS un1t_coach_links_updated_by ON public.un1t_coach_links (updated_by);

CREATE TABLE IF NOT EXISTS public.un1t_class_coaches (
  location_id uuid NOT NULL REFERENCES public.locations(id) ON DELETE CASCADE,
  un1t_event_id text NOT NULL,
  coach_ids text[],
  pending_ids text[],
  manual boolean NOT NULL DEFAULT false,
  last_code text,
  checked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (location_id, un1t_event_id)
);

ALTER TABLE public.un1t_coach_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.un1t_class_coaches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.un1t_coach_links FROM anon, authenticated, PUBLIC;
REVOKE ALL ON public.un1t_class_coaches FROM anon, authenticated, PUBLIC;
GRANT ALL ON public.un1t_coach_links TO service_role;
GRANT ALL ON public.un1t_class_coaches TO service_role;

COMMENT ON TABLE public.un1t_coach_links IS
  'CLASSCOACH.2 (mig 923): which un1t.online coach a staff profile is, per studio. Linked by hand. Service role only.';
COMMENT ON TABLE public.un1t_class_coaches IS
  'CLASSCOACH.2 (mig 923): the coaches the CRM last set on each un1t.online class. A class holding anyone else was set by a person and is left alone. Service role only.';

ALTER TABLE public.un1t_write_events DROP CONSTRAINT IF EXISTS un1t_write_events_op_check;
ALTER TABLE public.un1t_write_events ADD CONSTRAINT un1t_write_events_op_check
  CHECK (op IN ('create_client', 'forgot_password', 'trial', 'book', 'cancel', 'checkout', 'trial_regrant', 'fee_charge', 'move', 'promo_grant', 'comp_credits', 'set_coaches'));

ALTER TABLE public.un1t_write_events DROP CONSTRAINT IF EXISTS un1t_write_events_origin_check;
ALTER TABLE public.un1t_write_events ADD CONSTRAINT un1t_write_events_origin_check
  CHECK (origin IN ('staff', 'funnel', 'approval', 'mia', 'test_account', 'web_trial', 'fee_run', 'corp_promo', 'web_offer', 'staff_payment_link', 'roster_sync'));

DO $$
DECLARE
  d text;
  k text;
BEGIN
  d := pg_get_constraintdef((SELECT oid FROM pg_constraint
        WHERE conrelid = 'public.un1t_write_events'::regclass AND conname = 'un1t_write_events_op_check'));
  FOREACH k IN ARRAY ARRAY['create_client', 'forgot_password', 'trial', 'book', 'cancel', 'checkout', 'trial_regrant', 'fee_charge', 'move', 'promo_grant', 'comp_credits', 'set_coaches'] LOOP
    IF d IS NULL OR d NOT LIKE '%''' || k || '''%' THEN
      RAISE EXCEPTION 'mig 923: un1t_write_events_op_check does not admit %', k;
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM information_schema.table_privileges
             WHERE table_schema = 'public' AND table_name IN ('un1t_coach_links', 'un1t_class_coaches')
               AND grantee IN ('anon', 'authenticated', 'PUBLIC')) THEN
    RAISE EXCEPTION 'mig 923: a client role holds a privilege on a coach table';
  END IF;
  IF (SELECT count(*) FROM pg_class WHERE oid IN ('public.un1t_coach_links'::regclass, 'public.un1t_class_coaches'::regclass) AND relrowsecurity) <> 2 THEN
    RAISE EXCEPTION 'mig 923: row level security is not on';
  END IF;
END;
$$;

COMMIT;
