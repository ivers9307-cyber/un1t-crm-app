-- 927 — XEROHONEST.1: a failed Xero contact sync no longer reads as a sync.
--
-- The daily refresh (src/lib/invoices-queue/supplier-refresh.js) claimed its
-- studio by moving contacts_last_synced_at BEFORE it pulled. A dead connection
-- therefore showed "Last synced: today" on the Xero card for a month. The claim
-- moves to its own column; only a finished sync stamps contacts_last_synced_at.
--
-- The stamps that are wrong today are put back: where the last sync ended in an
-- error, the last real one is when the newest cached contact was written (every
-- sync rewrites them all), or never.
--
-- No grant: xero_connections has been closed to every client session since mig
-- 648, and this column is read by the server only.
--
-- Apply BEFORE the code deploys (the new code selects the column). The old code
-- does not read it. Safe to run twice.

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.xero_connections
  ADD COLUMN IF NOT EXISTS contacts_sync_tried_at timestamptz;

COMMENT ON COLUMN public.xero_connections.contacts_sync_tried_at IS
  'XEROHONEST.1 (mig 927): when the daily contact refresh last TRIED this studio, whatever came of it. contacts_last_synced_at is the last one that worked.';

UPDATE public.xero_connections c
   SET contacts_sync_tried_at = COALESCE(c.contacts_sync_tried_at, c.contacts_last_synced_at),
       contacts_last_synced_at = (
         SELECT max(x.last_synced_at) FROM public.xero_contacts x WHERE x.location_id = c.location_id
       )
 WHERE c.contacts_sync_error IS NOT NULL;

COMMIT;
