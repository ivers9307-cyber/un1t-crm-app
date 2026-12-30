-- 938 — ONBOARD.4: which contract a new person gets, by how they are paid.
--
-- WHY. The template was picked by hand for every new starter.
--
-- WHAT. contract_templates.auto_for: the kind of new starter this template is
--   used for, or null for "picked by hand". One active template per kind in an
--   organisation. It points at the template, so its newest text is always used.
--   Nothing is set here: an organisation admin chooses on the template's page.
--
-- GRANTS. None. The table is granted whole and its RLS policies are unchanged.
-- ORDER. Apply BEFORE the ONBOARD.4 code deploys (the template list reads it).

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.contract_templates ADD COLUMN IF NOT EXISTS auto_for text;

ALTER TABLE public.contract_templates DROP CONSTRAINT IF EXISTS contract_templates_auto_for_check;
ALTER TABLE public.contract_templates ADD CONSTRAINT contract_templates_auto_for_check CHECK (
  auto_for IS NULL
  OR (auto_for IN ('salary', 'hourly') AND employment_type IN ('fte', 'both'))
  OR (auto_for = 'contractor' AND employment_type IN ('contractor', 'both'))
);

CREATE UNIQUE INDEX IF NOT EXISTS contract_templates_one_auto_for
  ON public.contract_templates (organization_id, auto_for) WHERE auto_for IS NOT NULL AND active;

COMMENT ON COLUMN public.contract_templates.auto_for IS
  'ONBOARD.4 (mig 938): the kind of new starter this template is used for (salary, hourly, contractor), or null when it is only picked by hand. Read by src/lib/contract-rules.js.';

COMMIT;
