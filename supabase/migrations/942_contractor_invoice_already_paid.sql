-- 942 — CONTRINV.1: an invoice already paid, and one invoice per studio.
--
-- WHY. An approver could only approve (which sends a bill towards Xero) or
--   decline. An invoice paid before anyone pressed Approve had no honest answer:
--   approving it starts a second bill for money already sent. And a contractor
--   who works at two studios could send only one invoice a month between them.
--
-- WHAT.
--   (1) contractor_invoices.already_paid_at: set, with status 'approved', when
--       the approver says it was paid outside the CRM. Such an invoice never
--       enters invoices_queue. No new status: phones already in use show it as
--       Approved, and the one-invoice rule below still counts it.
--   (2) contractor_invoices_one_active_per_period also names the studio. It is
--       looser than the index it replaces, so no existing row can break it.
--
-- GRANTS. None: the table is service-role only in practice (a deny-all policy
--   for anon and authenticated), and the new column changes nothing there.
-- ORDER. Apply BEFORE the CONTRINV.1 code deploys (it selects the column).
--   Nothing is deleted.

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.contractor_invoices
  ADD COLUMN IF NOT EXISTS already_paid_at timestamptz;

COMMENT ON COLUMN public.contractor_invoices.already_paid_at IS
  'CONTRINV.1 (mig 942): the approver said this invoice was already paid outside the CRM. Status is approved, reviewed_by is who said it, and no invoices_queue row or Xero bill is made. Never shown to the contractor.';

DROP INDEX IF EXISTS public.contractor_invoices_one_active_per_period;
CREATE UNIQUE INDEX contractor_invoices_one_active_per_period
  ON public.contractor_invoices (contractor_id, location_id, period_start)
  WHERE status NOT IN ('declined', 'revoked');

COMMIT;
