-- 941 — ONBOARD.8: people who already work here, on the same Setup list.
--
-- WHY. Only somebody added since ONBOARD.3 has a staff_setups row, so nobody
--   who was here before could add a photo, agree to a policy, or be seen on the
--   Setup list.
--
-- WHAT. Two columns on staff_setups.
--   here_before: they already worked here when an owner asked them. Nothing is
--     ever held back from them, and they are reminded only after 14 days from
--     started_at. The rule reads this column (src/lib/my-setup.js).
--   paper_contract_org_ids: the organisations whose admin says their contract
--     with them was signed outside the CRM, so the list stops asking for one.
--     By organisation, because somebody can work for two.
--   Nobody is added here. An owner chooses who, on the Setup tab.
--
-- GRANTS. None: the table is service_role only (mig 937).
-- ORDER. Apply BEFORE the ONBOARD.8 code deploys.

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.staff_setups
  ADD COLUMN IF NOT EXISTS here_before boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS paper_contract_org_ids uuid[] NOT NULL DEFAULT '{}';

COMMENT ON COLUMN public.staff_setups.here_before IS
  'ONBOARD.8 (mig 941): already worked here when asked. Never held back; reminded 14 days after started_at.';
COMMENT ON COLUMN public.staff_setups.paper_contract_org_ids IS
  'ONBOARD.8 (mig 941): organisations whose admin says their contract was signed outside the CRM.';

COMMIT;
