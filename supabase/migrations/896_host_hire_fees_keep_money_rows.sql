-- 896 — HIREFEE.1: a venue hire fee row that records money is never deleted.
-- (follow-up to migration 893; spec
-- docs/superpowers/specs/2026-12-02-host-venue-hire-fee-design.md.)
--
-- NOT APPLIED when this file was written. ORDER: apply it with (or before)
-- the HIREFEE.1 code; it needs only migration 893.
--
-- ===========================================================================
-- WHY
-- ===========================================================================
-- host_hire_fees is the only record of a venue hire fee charged to a host's
-- card: what was taken, owed, in flight or refunded. Migration 893 made both
-- of its foreign keys ON DELETE CASCADE (race_events, event_hosts), so
-- deleting an event or a host took that record with it. The delete routes
-- check first, but a charge can land between that check and the delete. Once
-- money is involved the ledger row must outlive its event and its host, and
-- only the database can say so atomically.
--
-- ===========================================================================
-- WHAT
-- ===========================================================================
--   * private.host_hire_fees_keep_money_rows(): a BEFORE DELETE row trigger
--     on public.host_hire_fees. A row whose status is not 'pending' or
--     'skipped' (charging, retry_scheduled, outstanding, charged, waived,
--     refunded) raises SQLSTATE 'HF001' with a plain message. A cascade from
--     race_events or event_hosts fires it too, so the whole delete of the
--     event or host fails and nothing is removed.
--   * The foreign keys stay CASCADE: a row that never recorded money (pending
--     or skipped) still goes with its event or host, as before.
--   * The function is never called directly: EXECUTE is revoked from PUBLIC,
--     anon and authenticated; search_path is empty.
--
-- The routes that delete an event or a host (src/app/api/host/events/[id],
-- src/app/api/hosts/[id]) still check first, for the plain message, and map
-- 'HF001' from the delete to the same 409.
--
-- Idempotent: CREATE OR REPLACE FUNCTION; DROP TRIGGER IF EXISTS then CREATE.

CREATE SCHEMA IF NOT EXISTS private;

CREATE OR REPLACE FUNCTION private.host_hire_fees_keep_money_rows()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path TO ''
AS $function$
begin
  if OLD.status not in ('pending', 'skipped') then
    raise exception 'host_hire_fees: a venue hire fee with money recorded (status %) cannot be deleted', OLD.status
      using errcode = 'HF001';
  end if;
  return OLD;
end
$function$;

REVOKE EXECUTE ON FUNCTION private.host_hire_fees_keep_money_rows() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS host_hire_fees_keep_money_rows ON public.host_hire_fees;
CREATE TRIGGER host_hire_fees_keep_money_rows
  BEFORE DELETE ON public.host_hire_fees
  FOR EACH ROW EXECUTE FUNCTION private.host_hire_fees_keep_money_rows();
