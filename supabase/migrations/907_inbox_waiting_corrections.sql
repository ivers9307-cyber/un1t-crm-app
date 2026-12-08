-- 907 — WAITFLAG.1: correct the WhatsApp threads that are marked as waiting
-- on a person when nobody is waiting.
--
-- APPLY AFTER the code that ships WAITFLAG.1 DEPLOYS. The old code goes on
-- making these rows, so applied early it only has to be applied again. It is
-- safe to run more than once: each statement matches nothing the second time.
--
-- Data only: no DDL, so no advisor run is needed. Forward-only. It reads
-- message types, directions and times to decide; it copies no customer text
-- except into last_message_preview, which is the studio's OWN last message to
-- that thread (what the inbox would have shown had the row been right).
--
-- WHAT WAS WRONG (counted on 8 Dec 2026)
-- ──────────────────────────────────────
-- 1. 24 threads held customer_waiting_since although the studio wrote last.
--    All were a STOP: the acknowledgement set the direction to 'outbound' and
--    left the stamp. Nothing shows such a thread as waiting, but the next
--    message from that customer inherited the stamp and read as weeks old.
-- 2. 4 open threads sat in "Needs reply" because the customer reacted to the
--    studio's last message (a thumbs-up). The reaction set the direction to
--    'inbound'. Same for an opened chat.
-- 3. 1 open thread sat in "Needs reply" on a booking Flow that had been taken
--    and acknowledged by code.
--
-- WHAT IS LEFT ALONE, ON PURPOSE
-- ──────────────────────────────
-- - A thread whose newest real message is the customer's. That is a real wait.
-- - A reaction that follows the customer's own unanswered message.
-- - A booking Flow with no message from the studio after it.
-- - A waiting thread with NO message rows at all (2 on 8 Dec 2026). Before
--   MIAKEEP.1 a message whose row was refused still stamped its thread, so
--   the stamp may be the only trace that a customer wrote. A person should
--   look at those.
-- - Resolved threads (2 and 3): they are in no queue, and the next customer
--   message stamps them afresh.
-- - staff_waiting_since, which the reaction cleared and cannot be rebuilt.

BEGIN;

-- 1. A stamp on a thread whose last message is the studio's.
UPDATE public.whatsapp_conversations
   SET customer_waiting_since = NULL
 WHERE customer_waiting_since IS NOT NULL
   AND last_message_direction = 'outbound';

-- 2. An open thread marked waiting by a reaction or an opened chat, where the
--    newest message of any other kind is the studio's.
WITH newest_inbound AS (
  SELECT DISTINCT ON (m.conversation_id) m.conversation_id, m.message_type
    FROM public.whatsapp_messages m
    JOIN public.whatsapp_conversations c ON c.id = m.conversation_id
   WHERE c.resolved_at IS NULL
     AND c.last_message_direction = 'inbound'
     AND m.direction = 'inbound'
   ORDER BY m.conversation_id, m.created_at DESC
),
newest_real AS (
  SELECT DISTINCT ON (m.conversation_id) m.conversation_id, m.direction, m.message_type, m.body
    FROM public.whatsapp_messages m
    JOIN newest_inbound n ON n.conversation_id = m.conversation_id
   WHERE n.message_type IN ('reaction', 'request_welcome')
     AND m.message_type NOT IN ('reaction', 'request_welcome')
   ORDER BY m.conversation_id, m.created_at DESC
)
UPDATE public.whatsapp_conversations c
   SET last_message_direction = 'outbound',
       last_message_preview = left(coalesce(r.body, '[' || r.message_type || ']'), 100),
       customer_waiting_since = NULL
  FROM newest_real r
 WHERE r.conversation_id = c.id
   AND r.direction = 'outbound'
   AND c.resolved_at IS NULL
   AND c.last_message_direction = 'inbound';

-- 3. An open thread marked waiting by a booking Flow that was taken (the
--    marker body is FLOW_SUBMISSION_BODY, src/lib/whatsapp-flow/booking-notice.js)
--    and that the studio has written to since.
WITH newest_inbound AS (
  SELECT DISTINCT ON (m.conversation_id) m.conversation_id, m.message_type, m.body, m.created_at
    FROM public.whatsapp_messages m
    JOIN public.whatsapp_conversations c ON c.id = m.conversation_id
   WHERE c.resolved_at IS NULL
     AND c.last_message_direction = 'inbound'
     AND m.direction = 'inbound'
   ORDER BY m.conversation_id, m.created_at DESC
),
newest_outbound AS (
  SELECT DISTINCT ON (m.conversation_id) m.conversation_id, m.message_type, m.body
    FROM public.whatsapp_messages m
    JOIN newest_inbound n ON n.conversation_id = m.conversation_id
   WHERE n.message_type = 'interactive'
     AND n.body = '[Booking submitted via WhatsApp Flow]'
     AND m.direction = 'outbound'
     AND m.created_at > n.created_at
   ORDER BY m.conversation_id, m.created_at DESC
)
UPDATE public.whatsapp_conversations c
   SET last_message_direction = 'outbound',
       last_message_preview = left(coalesce(o.body, '[' || o.message_type || ']'), 100),
       customer_waiting_since = NULL
  FROM newest_outbound o
 WHERE o.conversation_id = c.id
   AND c.resolved_at IS NULL
   AND c.last_message_direction = 'inbound';

COMMIT;
