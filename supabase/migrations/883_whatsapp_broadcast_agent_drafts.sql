-- 883 — MCPWABROADCAST.2: the agent-draft marker and the asked-for send time on
-- WhatsApp broadcasts, and each staff member's own number for test messages.
--
-- NOT APPLIED when this file was written. Apply it BEFORE the code that depends
-- on it deploys (the tools insert created_via and read requested_send_at), then
-- run the security advisor.
--
-- ===========================================================================
-- WHY
-- ===========================================================================
-- Staff prepare WhatsApp broadcasts from Claude through MCP tools (#2633). A
-- tool only ever writes a DRAFT; a person presses Send or Schedule in the CRM.
-- Richard, 30 Nov 2026:
--   * a draft Claude made is marked as such, and Claude may discard only those;
--   * a draft may carry the send time the PERSON gave ("send now or send on x
--     date at x time"); Claude never picks one, and a person still schedules it;
--   * a test message may go to the signed-in person's own number, and nowhere
--     else. No agent tool can write that number: it is set only by the person,
--     signed in, on their own account page.
--
-- ===========================================================================
-- WHAT
-- ===========================================================================
--   * whatsapp_broadcasts.created_via text NOT NULL DEFAULT 'web'
--     CHECK ('web','mcp'): where the row was created.
--   * whatsapp_broadcasts.requested_send_at timestamptz: the send time the
--     person asked for when the draft was prepared. NOTHING SENDS ON IT: the
--     cron reads only status + scheduled_at, and it is deliberately not
--     scheduled_at (the cron's blast-resume arm keys on scheduled_at IS NOT
--     NULL, so a time parked there would change how a later Send now runs).
--     The CRM editor offers "Schedule for <that time>", which is the existing
--     signed-in schedule (PUT status 'scheduled' + scheduled_at).
--   * public.staff_whatsapp_test_numbers: one row per profile, the WhatsApp
--     number (E.164 digits, no '+') that person typed for their own test
--     messages. Cascades with the profile (a profile is never deleted, so in
--     practice the row is removed only by the person).
--
-- column-grant: whatsapp_broadcasts holds a TABLE-level SELECT for
-- authenticated (mig 661; one SELECT policy by studio), so both new columns
-- are readable by a signed-in session at its own studios, like the row's other
-- columns. Neither is sensitive (a marker and a time). No client can write the
-- table.
-- column-grant: granted whatsapp_broadcasts.created_via (table-level SELECT)
-- column-grant: granted whatsapp_broadcasts.requested_send_at (table-level SELECT)
--
-- staff_whatsapp_test_numbers is closed to every client session: RLS on, no
-- policy, REVOKE ALL from anon and authenticated (mig 677 already makes that
-- the default; stated anyway). Written and read only by service-role code
-- (/api/account/whatsapp-test-number and the test-message module).

ALTER TABLE public.whatsapp_broadcasts
  ADD COLUMN IF NOT EXISTS created_via text NOT NULL DEFAULT 'web'
    CHECK (created_via IN ('web', 'mcp'));

ALTER TABLE public.whatsapp_broadcasts
  ADD COLUMN IF NOT EXISTS requested_send_at timestamptz;

COMMENT ON COLUMN public.whatsapp_broadcasts.created_via IS
  'MCPWABROADCAST.2: where the broadcast was created: web (the CRM) or mcp (an MCP tool). An agent may discard only an unsent draft it made.';
COMMENT ON COLUMN public.whatsapp_broadcasts.requested_send_at IS
  'MCPWABROADCAST.2: the send time the person asked for when the draft was prepared. Nothing sends on it; a person schedules the broadcast in the CRM (which sets scheduled_at).';

CREATE TABLE IF NOT EXISTS public.staff_whatsapp_test_numbers (
  profile_id uuid        PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  wa_phone   text        NOT NULL CHECK (wa_phone ~ '^[1-9][0-9]{7,14}$'),
  set_at     timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.staff_whatsapp_test_numbers IS
  'MCPWABROADCAST.2: the WhatsApp number a staff member typed, signed in, for their OWN broadcast test messages. The only destination an agent tool can send to. Service role only; no agent tool writes it.';

ALTER TABLE public.staff_whatsapp_test_numbers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.staff_whatsapp_test_numbers FROM anon, authenticated;
REVOKE ALL ON public.staff_whatsapp_test_numbers FROM PUBLIC;
