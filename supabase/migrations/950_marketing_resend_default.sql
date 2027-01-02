-- 950 RESENDDAY.1 — a marketing campaign resends to non-openers by default,
-- at 11:00 the next day on the studio's clock.
--
-- resend_enabled with resend_wait_hours NULL now means exactly that
-- (src/lib/campaign-resend-time.js). Until the code that reads it is deployed
-- such a row never fires, so this is safe to apply first. The writers set
-- FALSE for a utility campaign and for a resend itself.
--
-- Campaigns already sent, sending or scheduled are not touched: a scheduled one was
-- approved as it stood.
ALTER TABLE public.campaigns ALTER COLUMN resend_enabled SET DEFAULT true;

COMMENT ON COLUMN public.campaigns.resend_enabled IS
  'Marketing only: resend to people who did not open. On by default (mig 950).';
COMMENT ON COLUMN public.campaigns.resend_wait_hours IS
  'Hours after the send to resend; NULL = 11:00 the next day on the studio''s clock.';

UPDATE public.campaigns
   SET resend_enabled = true, resend_wait_hours = NULL
 WHERE status = 'draft'
   AND postmark_stream = 'broadcast'
   AND parent_campaign_id IS NULL
   AND resend_enabled = false;
