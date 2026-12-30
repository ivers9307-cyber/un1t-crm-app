-- 945 — NOTIFCENTRE.1: each member of staff's list of notifications, and the
-- messages managers write to staff.
--
-- WHY. A push was sent and gone: nothing kept its words, so nobody could look
--   back at one they swiped away, and somebody with no phone never saw it. And a
--   manager had no way to write to one person or to the whole team.
--
-- WHAT.
--   (1) staff_messages: one row per message a manager or owner sent, at one
--       studio, to one person or to everyone there.
--   (2) staff_notifications: one row per person per notification. An automatic
--       push is written by sendPush (src/lib/staff-notifications/record.js) in
--       words that never name a customer; a manager's message is written by (3).
--       `dedupe_key` makes a retried push one row, not two.
--       `push_state` is set only on a manager's message: what became of the ring.
--   (3) create_staff_message(): the message and its rows in one transaction, with
--       the daily limits judged under a lock, so two presses cannot pass them.
--   (4) A heartbeat row for the arm that rings phones at 07:00 for a message
--       written at night, and one for the 90-day clear-out.
--
-- GRANTS. service_role only. Every read is scoped to the signed-in person in code.
-- ORDER. Apply BEFORE the NOTIFCENTRE.1 code deploys, and deploy soon after: the
--   two heartbeat rows start a day ahead so they do not go stale in between.
--   Nothing is changed or deleted. Run the security advisor afterwards.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.staff_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  location_id uuid NOT NULL REFERENCES public.locations(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  sender_role text NOT NULL
    CONSTRAINT staff_messages_sender_role_check CHECK (sender_role IN ('master', 'owner', 'manager')),
  audience text NOT NULL CONSTRAINT staff_messages_audience_check CHECK (audience IN ('one', 'everyone')),
  title text NOT NULL CONSTRAINT staff_messages_title_length CHECK (char_length(title) BETWEEN 1 AND 60),
  body text NOT NULL CONSTRAINT staff_messages_body_length CHECK (char_length(body) BETWEEN 1 AND 300),
  client_key uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT staff_messages_one_per_press UNIQUE (sender_id, client_key)
);
CREATE INDEX IF NOT EXISTS staff_messages_studio ON public.staff_messages (location_id, created_at DESC);
CREATE INDEX IF NOT EXISTS staff_messages_age ON public.staff_messages (created_at);

CREATE TABLE IF NOT EXISTS public.staff_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  location_id uuid REFERENCES public.locations(id) ON DELETE CASCADE,
  message_id uuid REFERENCES public.staff_messages(id) ON DELETE CASCADE,
  type text,
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  dedupe_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  ring_at timestamptz,
  push_state text CONSTRAINT staff_notifications_push_state_check
    CHECK (push_state IN ('waiting', 'sending', 'sent', 'no_phone', 'off', 'failed')),
  CONSTRAINT staff_notifications_once UNIQUE (profile_id, dedupe_key),
  CONSTRAINT staff_notifications_ring_is_a_message CHECK (push_state IS NULL OR message_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS staff_notifications_list ON public.staff_notifications (profile_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS staff_notifications_unread ON public.staff_notifications (profile_id) WHERE read_at IS NULL;
CREATE INDEX IF NOT EXISTS staff_notifications_message ON public.staff_notifications (message_id) WHERE message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS staff_notifications_location ON public.staff_notifications (location_id);
CREATE INDEX IF NOT EXISTS staff_notifications_to_ring ON public.staff_notifications (ring_at)
  WHERE push_state IN ('waiting', 'sending');
CREATE INDEX IF NOT EXISTS staff_notifications_age ON public.staff_notifications (created_at);

ALTER TABLE public.staff_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_notifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.staff_messages FROM anon, authenticated, PUBLIC;
REVOKE ALL ON public.staff_notifications FROM anon, authenticated, PUBLIC;
GRANT ALL ON public.staff_messages TO service_role;
GRANT ALL ON public.staff_notifications TO service_role;

COMMENT ON TABLE public.staff_messages IS
  'NOTIFCENTRE.1 (mig 945): a message a manager or owner wrote to one person or everyone at one studio. Written only by create_staff_message(). Kept 90 days. Service role only.';
COMMENT ON TABLE public.staff_notifications IS
  'NOTIFCENTRE.1 (mig 945): one person''s copy of one notification, in words that never name a customer. Read only by that person (src/lib/staff-notifications). Kept 90 days. Service role only.';

-- Answers { id, created } or { refused: 'everyone_limit' | 'one_limit' | 'nobody' }.
-- The caller has already judged who may send and who works at the studio.
CREATE OR REPLACE FUNCTION public.create_staff_message(
  p_location_id uuid,
  p_sender_id uuid,
  p_sender_role text,
  p_audience text,
  p_profile_ids uuid[],
  p_title text,
  p_body text,
  p_client_key uuid,
  p_day_start timestamptz,
  p_ring_at timestamptz,
  p_day_limit integer
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path TO '' AS $fn$
DECLARE
  v_id uuid;
  v_today integer;
BEGIN
  -- "Everyone" is counted per studio, one person per sender. The sender's own
  -- lock comes first, so two presses with one key always meet.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('staff_message:' || p_sender_id::text, 0));
  SELECT m.id INTO v_id FROM public.staff_messages m WHERE m.sender_id = p_sender_id AND m.client_key = p_client_key;
  IF v_id IS NOT NULL THEN
    RETURN pg_catalog.jsonb_build_object('id', v_id, 'created', false);
  END IF;

  IF p_audience = 'everyone' THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('staff_message_studio:' || p_location_id::text, 0));
    SELECT count(*) INTO v_today FROM public.staff_messages m
     WHERE m.location_id = p_location_id AND m.audience = 'everyone' AND m.created_at >= p_day_start;
  ELSE
    SELECT count(*) INTO v_today FROM public.staff_messages m
     WHERE m.sender_id = p_sender_id AND m.audience = 'one' AND m.created_at >= p_day_start;
  END IF;
  IF v_today >= p_day_limit THEN
    RETURN pg_catalog.jsonb_build_object('refused', p_audience || '_limit');
  END IF;
  IF COALESCE(pg_catalog.cardinality(p_profile_ids), 0) = 0 THEN
    RETURN pg_catalog.jsonb_build_object('refused', 'nobody');
  END IF;

  INSERT INTO public.staff_messages (location_id, sender_id, sender_role, audience, title, body, client_key)
  VALUES (p_location_id, p_sender_id, p_sender_role, p_audience, p_title, p_body, p_client_key)
  RETURNING id INTO v_id;

  INSERT INTO public.staff_notifications
    (profile_id, location_id, message_id, type, title, body, data, dedupe_key, ring_at, push_state)
  SELECT DISTINCT u.pid, p_location_id, v_id, 'team_message', p_title, p_body,
         pg_catalog.jsonb_build_object('type', 'team_message', 'message_id', v_id),
         'message:' || v_id::text, p_ring_at, 'waiting'
    FROM pg_catalog.unnest(p_profile_ids) AS u(pid);

  RETURN pg_catalog.jsonb_build_object('id', v_id, 'created', true);
END;
$fn$;
REVOKE ALL ON FUNCTION public.create_staff_message(uuid, uuid, text, text, uuid[], text, text, uuid, timestamptz, timestamptz, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_staff_message(uuid, uuid, text, text, uuid[], text, text, uuid, timestamptz, timestamptz, integer)
  TO service_role;

INSERT INTO public.cron_heartbeats (name, last_ok_at, expected_interval_seconds, grace_seconds, notes)
VALUES
  ('staff-message-ring', now() + interval '1 day', 300, 1200,
   'NOTIFCENTRE.1 — arm of send-push-reminders (src/lib/staff-notifications/ring.js): rings phones from 07:00 studio time for a manager''s message written at night. Stamps only when its reads and writes worked. last_outcome carries { due, rang, gave_up }.'),
  ('purge-staff-notifications', now() + interval '1 day', 86400, 43200,
   'NOTIFCENTRE.1 — daily arm of purge-contact-ip-log (src/lib/staff-notifications/purge.js): deletes staff_notifications and staff_messages older than 90 days. last_outcome carries { cutoff, notifications, messages }.')
ON CONFLICT (name) DO NOTHING;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.table_privileges
             WHERE table_schema = 'public' AND table_name IN ('staff_messages', 'staff_notifications')
               AND grantee IN ('anon', 'authenticated', 'PUBLIC')) THEN
    RAISE EXCEPTION 'mig 945: a client role holds a privilege on a notification table';
  END IF;
END $$;

COMMIT;
