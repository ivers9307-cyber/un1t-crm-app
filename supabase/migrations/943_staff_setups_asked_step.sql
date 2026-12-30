-- 943 — ONEASK.1: somebody who already works here is asked for one thing at a time.
--
-- WHY. ONBOARD.8 gave current staff the whole Setup list and reminded them after
--   two weeks. An owner now picks the people and one step, and that step is all
--   they are shown.
--
-- WHAT. Two columns on staff_setups.
--   asked_step: the one thing they were last asked for. Null for a new person,
--     who has the whole list. The rule is mySetup (src/lib/my-setup.js).
--   app_at: when the staff app first asked for this row after "get the app" was
--     asked. A phone that has notifications off still counts.
--   started_at is when they were last asked. Asking clears that step's own mark
--   (details_at, policies_agreed_at, photo_state or app_at), so the mark being
--   there again is what "done" means.
--   staff_setups had no rows when this was written (29 Dec 2026).
--
-- GRANTS. None: the table is service_role only (mig 937).
-- ORDER. Apply BEFORE the ONEASK.1 code deploys. In between, "Choose who to ask"
--   is refused by the constraint, which is wanted: it would send the old email.

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.staff_setups
  ADD COLUMN IF NOT EXISTS asked_step text,
  ADD COLUMN IF NOT EXISTS app_at timestamptz;

ALTER TABLE public.staff_setups DROP CONSTRAINT IF EXISTS staff_setups_asked_step_check;
ALTER TABLE public.staff_setups ADD CONSTRAINT staff_setups_asked_step_check
  CHECK (CASE WHEN here_before THEN asked_step IS NOT NULL AND asked_step IN ('details', 'policies', 'photo', 'app') ELSE asked_step IS NULL END);

COMMENT ON COLUMN public.staff_setups.here_before IS
  'ONBOARD.8 (mig 941), ONEASK.1 (mig 943): already works here. Shown only asked_step, and never held back.';
COMMENT ON COLUMN public.staff_setups.asked_step IS
  'ONEASK.1 (mig 943): the one step an owner last asked a current member of staff for. Null for a new person.';
COMMENT ON COLUMN public.staff_setups.app_at IS
  'ONEASK.1 (mig 943): the staff app was opened after they were asked to get it.';
COMMENT ON COLUMN public.staff_setups.paper_contract_org_ids IS
  'ONBOARD.8 (mig 941). Unused since ONEASK.1: current staff are no longer asked about contracts here.';

COMMIT;
