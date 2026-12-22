-- 925 — CLASSCOACH.3: "not a coach there" is a remembered choice.
--
-- The class coach sync now matches a rostered coach to the un1t.online coach
-- with the same name. A row with a NULL un1t_user_id says a person chose "Not a
-- coach there", so the name match leaves them alone; no row says nobody has
-- decided yet. The unique (location_id, un1t_user_id) still holds one person
-- per coach: NULLs never collide.
--
-- Apply BEFORE the deploy. Forward-only and idempotent; no existing row changes.

SET LOCAL lock_timeout = '5s';

ALTER TABLE public.un1t_coach_links ALTER COLUMN un1t_user_id DROP NOT NULL;

COMMENT ON COLUMN public.un1t_coach_links.un1t_user_id IS
  'CLASSCOACH.3 (mig 925): the un1t.online coach this person is; NULL: a person chose "Not a coach there".';
COMMENT ON COLUMN public.un1t_coach_links.updated_by IS
  'Who chose this; NULL when the sync matched the names itself.';
