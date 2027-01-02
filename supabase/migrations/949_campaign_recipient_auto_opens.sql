-- 949 RESENDAUTO.1 — remember which recipients only had an AUTOMATIC open.
--
-- MACHINEOPEN.1 (26 Nov 2026) stopped counting opens fetched by a mail app's
-- privacy proxy (mostly Apple Mail), and kept no trace of them. The resend to
-- non-openers then took those people for people who had not opened: one resend
-- went to 91% of its first list, where the one before the change went to 50%.
--
-- auto_opened_at is the first such fetch. It is NOT an open: no rate, counter
-- or "last opened" reads it. Only the resend does (src/lib/campaign-resend.js),
-- to leave out people it cannot judge.
--
-- No grant: campaign_recipients is closed to every client role.
ALTER TABLE public.campaign_recipients
  ADD COLUMN IF NOT EXISTS auto_opened_at timestamptz;

COMMENT ON COLUMN public.campaign_recipients.auto_opened_at IS
  'First automatic open (a mail app''s privacy proxy, e.g. Apple Mail). Never counted as an open; only leaves the person out of a resend to non-openers.';

-- Emails sent since the change, from the raw events still held. The test is
-- isMachineOpen() in src/lib/postmark-webhook-processor.js.
UPDATE public.campaign_recipients r
   SET auto_opened_at = o.first_at
  FROM (
    SELECT payload->>'MessageID' AS message_id, min(received_at) AS first_at
      FROM public.postmark_webhook_queue
     WHERE received_at >= '2026-11-26'
       AND payload->>'RecordType' = 'Open'
       AND btrim(coalesce(payload->>'UserAgent', '')) = 'Mozilla/5.0'
       AND btrim(coalesce(payload#>>'{Client,Name}', '')) = ''
     GROUP BY 1
  ) o
 WHERE r.postmark_message_id = o.message_id
   AND r.auto_opened_at IS NULL;
