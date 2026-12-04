-- 884 — STUDIOATTEND.1: the two audience read surfaces gain attendance AT the
-- studio: studio_last_attended_at, studio_attended_30d, studio_noshow_30d.
--
--   APPLY BEFORE THE CODE DEPLOYS (the audience filter's "Last Attended",
--   "Attended (30d)" and "No-shows (30d)" fields land on these columns; a
--   filter on a column the view lacks fails the count and the send).
--
-- NOT APPLIED when this file was written. "VERIFIED LIVE" below is prod BEFORE
-- this file (read-only, Supabase MCP, 1 Dec 2026).
--
-- WHY
-- ───
-- contacts.last_attended_at, total_attended_30d and total_noshow_30d are one
-- value per person, written by the Glofox sync, so they describe visits to a
-- Glofox studio (Stillorgan). A studio whose members live in un1t.online
-- (Hatch Street) keeps the same facts on un1t_clients, one row per
-- (studio, un1t.online account): last_attended_at, bookings_30d_attended,
-- bookings_30d_no_show. The audience filter read the contact columns at every
-- studio, so at Hatch Street "Last Attended" answered for 88 people when 216
-- had attended, and 50 of those 88 dates were visits to Stillorgan.
-- "Attended (30d)" found 32 people of 151. A re-engagement audience
-- ("has not attended in 30 days") therefore held most of the people who had
-- trained there that week.
--
-- WHAT
-- ────
-- CREATE OR REPLACE VIEW on both surfaces, every existing column unchanged
-- and in order (OR REPLACE allows only appending), then three columns:
--
--   studio_last_attended_at  timestamptz
--   studio_attended_30d      integer   never NULL
--   studio_noshow_30d        integer   never NULL
--
-- At a studio whose locations.membership_source is 'un1t_online' they are read
-- from un1t_clients for that (studio, contact): the latest last_attended_at
-- and the SUM of each counter. un1t_clients is unique on (location_id,
-- un1t_user_id), NOT on (location_id, contact_id): two un1t.online accounts
-- merged into one contact are two rows, so the value is an aggregate in a
-- scalar subquery, never a join (a join would repeat the person's row in the
-- audience and send them the message twice). No account there = no visit:
-- NULL date, counters 0. At every other studio the columns are the contact's
-- own (c.last_attended_at, c.total_attended_30d, c.total_noshow_30d), exactly
-- what the filter read before, so nothing changes for a Glofox studio.
--
--   1. public.contact_location_audience (the send-path read surface, mig 491;
--      explicit list since 689): mig 837's 116 columns, then the three. The
--      studio is clp.location_id.
--   2. public.studio_contacts (the lists' and sequences' read surface, mig
--      765): its 117 columns, now written out (765 wrote c.*, which Postgres
--      expanded once: the 109 contacts columns of that day, in order, then
--      the eight relationship columns), then the three. The studio is
--      cs.location_id.
--
-- A scalar subquery in a view's select list is computed only when the query
-- names the column, so a read that does not filter on or select attendance
-- pays nothing. The lookup is one probe of un1t_clients_location_contact
-- (location_id, contact_id) per row.
--
-- OR REPLACE keeps each view's OID, owner, privileges and comment; it
-- REPLACES reloptions, so WITH (security_invoker = on) is restated. The
-- REVOKEs are no-ops on prod (required after any statement that creates the
-- audience view by tests/consent-tables-client-closed-guard.test.js).
-- contact_location_audience_scoped() and studio_contacts_scoped() (mig 795)
-- return each view's row type and pick the new columns up.
--
-- NOT CHANGED: "Bookings (30d)" and "Last Booked" (contacts.total_bookings_30d,
-- last_booked_at). un1t.online reports no equivalent, so no studio column is
-- invented for them; they stay the contact's Glofox values at every studio.
--
-- VERIFIED LIVE (1 Dec 2026, BEFORE this migration):
--   contact_location_audience: 116 columns ending studio_kind, studio_status,
--   utm_source, utm_medium; studio_contacts: 117 columns ending
--   studio_last_seen_at, studio_is_crossover; both security_invoker=on, relacl
--   postgres + service_role only; no view depends on either.
--   locations.membership_source: 'un1t_online' at one studio, 'glofox' at
--   one, 'none' at four. un1t_clients at the un1t.online studio: 383 contacts,
--   none with two rows; 216 with a last_attended_at, 151 with
--   bookings_30d_attended > 0, 57 with bookings_30d_no_show > 0. The same 477
--   people on contacts: 88, 32 and 12.
--
-- ROLLBACK: roll the code back and leave the columns. They are harmless
-- unused, and OR REPLACE cannot take a column off a view (that needs a
-- DROP + CREATE, which resets the view's privileges and stops on the mig 795
-- functions: the mig 652 pattern).

BEGIN;

-- CREATE OR REPLACE VIEW takes ACCESS EXCLUSIVE on a view every campaign,
-- sequence and contacts-list read uses. Fail after 5 s rather than queue them.
SET LOCAL lock_timeout = '5s';

-- 0. Pre-checks.
DO $$
DECLARE
  v_rel text;
BEGIN
  FOREACH v_rel IN ARRAY ARRAY['public.contact_location_audience', 'public.studio_contacts'] LOOP
    IF to_regclass(v_rel) IS NULL THEN
      RAISE EXCEPTION 'mig 884: % is missing; re-plan', v_rel;
    END IF;
    IF (SELECT relacl IS NULL FROM pg_class WHERE oid = v_rel::regclass) THEN
      RAISE EXCEPTION 'mig 884: % has an implicit (NULL) ACL; re-plan', v_rel;
    END IF;
    IF has_table_privilege('authenticated', v_rel, 'SELECT')
       OR has_table_privilege('anon', v_rel, 'SELECT')
       OR EXISTS (SELECT 1 FROM pg_class c, aclexplode(c.relacl) a
                   WHERE c.oid = v_rel::regclass
                     AND (a.grantee = 0 OR pg_get_userbyid(a.grantee) IN ('anon', 'authenticated'))) THEN
      RAISE EXCEPTION 'mig 884: a client role holds a privilege on % (migs 662 and 765 closed it); find out why before re-running', v_rel;
    END IF;
  END LOOP;
  IF to_regclass('public.un1t_clients') IS NULL THEN
    RAISE EXCEPTION 'mig 884: public.un1t_clients is missing; re-plan';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_attribute
                  WHERE attrelid = 'public.locations'::regclass AND attname = 'membership_source' AND NOT attisdropped) THEN
    RAISE EXCEPTION 'mig 884: locations.membership_source is missing; re-plan';
  END IF;
END $$;

-- 1. Capture (dropped at COMMIT).
CREATE TEMP TABLE m884_view_cols ON COMMIT DROP AS
  SELECT a.attrelid::regclass::text AS rel, a.attnum, a.attname::text AS attname, a.atttypid, a.atttypmod
    FROM pg_attribute a
   WHERE a.attrelid IN ('public.contact_location_audience'::regclass, 'public.studio_contacts'::regclass)
     AND a.attnum > 0 AND NOT a.attisdropped;
CREATE TEMP TABLE m884_view_meta ON COMMIT DROP AS
  SELECT c.oid, c.oid::regclass::text AS rel, c.relowner, obj_description(c.oid, 'pg_class') AS comment
    FROM pg_class c
   WHERE c.oid IN ('public.contact_location_audience'::regclass, 'public.studio_contacts'::regclass);
CREATE TEMP TABLE m884_view_acl ON COMMIT DROP AS
  SELECT c.oid::regclass::text AS rel, a.grantor, a.grantee, a.privilege_type, a.is_grantable
    FROM pg_class c, aclexplode(c.relacl) a
   WHERE c.oid IN ('public.contact_location_audience'::regclass, 'public.studio_contacts'::regclass);

-- 2. The send-path view: mig 837's 116 columns unchanged, then the three.
CREATE OR REPLACE VIEW public.contact_location_audience WITH (security_invoker = on) AS
SELECT
  c.id, c.name, c.first_name, c.last_name, c.email, c.phone, c.label, c.glofox_member_id,
  c.trial_credits_remaining, c.lead_source, c.lead_created_at, c.created_at, c.updated_at,
  c.source, c.location_id, c.last_emailed_at, c.total_emails_sent, c.total_emails_opened,
  c.total_emails_clicked, c.email_status, c.tags, c.wa_phone, c.wa_status, c.last_wa_message_at,
  c.total_wa_sent, c.total_wa_received, c.sms_status, c.created_via_import_id, c.user_id,
  c.max_hr_override, c.hr_post_class_emails_enabled, c.glofox_membership_status,
  c.glofox_synced_at, c.dob, c.joined_at, c.last_booked_at, c.last_attended_at,
  c.total_bookings_30d, c.total_attended_30d, c.total_noshow_30d, c.recent_bookings,
  c.lifetime_value_cents, c.lifetime_transaction_count, c.lifetime_currency, c.last_payment_at,
  c.last_invoice_at, c.total_attended_7d, c.pipeline_stage_slug, c.email_marketing,
  c.glofox_membership_plan, c.glofox_membership_state, c.glofox_membership_expiry,
  c.glofox_membership_price_cents, c.glofox_billing_interval, c.glofox_payment_method,
  c.glofox_membership_type, c.glofox_image_url, c.gender, c.emergency_contact,
  c.glofox_signup_answers, c.glofox_roaming_enabled, c.glofox_account_active, c.glofox_source,
  c.glofox_membership_plan_full, c.first_class_checkin_at, c.person_group_id,
  c.email_administrative, c.weight_kg, c.weight_kg_source, c.weight_kg_at,
  c.profile_setup_completed_at, c.whatsapp_marketing, c.is_primary_contact, c.ctwa_clid,
  c.ctwa_clid_at, c.converted_at, c.hr_leaderboard_opt_out, c.push_prefs, c.pack_customer_at,
  c.utm_campaign, c.utm_content, c.utm_term, c.ad_provider, c.ad_external_id, c.attributed_at,
  c.pipeline_dismissed_at, c.email_suppressed_at, c.wa_bsuid, c.last_marketing_touch_at,
  c.glofox_membership_paused_at, c.glofox_membership_resume_at, c.gympass_member_id,
  c.automations_exempt,
  clp.location_id AS audience_location_id,
  clp.email_marketing AS loc_email_marketing,
  clp.sms_marketing AS loc_sms_marketing,
  clp.whatsapp_marketing AS loc_whatsapp_marketing,
  c.last_email_open_at, c.last_email_click_at, c.email_hygiene_released_at,
  c.instagram_igsid, c.instagram_handle, c.name_normalized, c.last_lead_source,
  c.last_lead_source_at, c.glofox_user_membership_id, c.glofox_detail_due_at,
  c.visit_referrer, c.visit_landing_path, c.visit_captured_at, c.organization_id,
  cs.stage_slug AS studio_stage_slug,
  cs.kind       AS studio_kind,
  cs.status     AS studio_status,
  c.utm_source, c.utm_medium,
  CASE WHEN l.membership_source = 'un1t_online'
       THEN (SELECT max(u.last_attended_at) FROM public.un1t_clients u
              WHERE u.location_id = clp.location_id AND u.contact_id = c.id)
       ELSE c.last_attended_at END AS studio_last_attended_at,
  CASE WHEN l.membership_source = 'un1t_online'
       THEN coalesce((SELECT sum(u.bookings_30d_attended) FROM public.un1t_clients u
              WHERE u.location_id = clp.location_id AND u.contact_id = c.id), 0)::integer
       ELSE c.total_attended_30d END AS studio_attended_30d,
  CASE WHEN l.membership_source = 'un1t_online'
       THEN coalesce((SELECT sum(u.bookings_30d_no_show) FROM public.un1t_clients u
              WHERE u.location_id = clp.location_id AND u.contact_id = c.id), 0)::integer
       ELSE c.total_noshow_30d END AS studio_noshow_30d
FROM public.contacts c
JOIN public.contact_location_preferences clp ON clp.contact_id = c.id
LEFT JOIN public.contact_studios cs ON cs.contact_id = c.id AND cs.location_id = clp.location_id
LEFT JOIN public.locations l ON l.id = clp.location_id;

-- Mig 662's state, restated (a no-op today; the consent guard requires it
-- after any statement that creates this view).
REVOKE ALL ON public.contact_location_audience FROM anon, authenticated, PUBLIC;

-- 3. The lists' view: its 117 columns unchanged (765's c.* written out), then
--    the same three, keyed on the relationship's studio.
CREATE OR REPLACE VIEW public.studio_contacts WITH (security_invoker = on) AS
SELECT
  c.id, c.name, c.first_name, c.last_name, c.email, c.phone, c.label, c.glofox_member_id,
  c.trial_credits_remaining, c.lead_source, c.lead_created_at, c.created_at, c.updated_at,
  c.source, c.location_id, c.last_emailed_at, c.total_emails_sent, c.total_emails_opened,
  c.total_emails_clicked, c.email_status, c.tags, c.wa_phone, c.wa_status, c.last_wa_message_at,
  c.total_wa_sent, c.total_wa_received, c.sms_status, c.created_via_import_id, c.user_id,
  c.max_hr_override, c.hr_post_class_emails_enabled, c.glofox_membership_status,
  c.glofox_synced_at, c.dob, c.joined_at, c.last_booked_at, c.last_attended_at,
  c.total_bookings_30d, c.total_attended_30d, c.total_noshow_30d, c.recent_bookings,
  c.lifetime_value_cents, c.lifetime_transaction_count, c.lifetime_currency, c.last_payment_at,
  c.last_invoice_at, c.total_attended_7d, c.pipeline_stage_slug, c.email_marketing,
  c.glofox_membership_plan, c.glofox_membership_state, c.glofox_membership_expiry,
  c.glofox_membership_price_cents, c.glofox_billing_interval, c.glofox_payment_method,
  c.glofox_membership_type, c.glofox_image_url, c.gender, c.emergency_contact,
  c.glofox_signup_answers, c.glofox_roaming_enabled, c.glofox_account_active, c.glofox_source,
  c.glofox_membership_plan_full, c.first_class_checkin_at, c.person_group_id,
  c.email_administrative, c.weight_kg, c.weight_kg_source, c.weight_kg_at,
  c.profile_setup_completed_at, c.whatsapp_marketing, c.is_primary_contact, c.ctwa_clid,
  c.ctwa_clid_at, c.converted_at, c.hr_leaderboard_opt_out, c.push_prefs, c.pack_customer_at,
  c.utm_campaign, c.utm_content, c.utm_term, c.ad_provider, c.ad_external_id, c.attributed_at,
  c.pipeline_dismissed_at, c.email_suppressed_at, c.wa_bsuid, c.last_marketing_touch_at,
  c.glofox_membership_paused_at, c.glofox_membership_resume_at, c.gympass_member_id,
  c.automations_exempt, c.last_email_open_at, c.last_email_click_at, c.email_hygiene_released_at,
  c.instagram_igsid, c.instagram_handle, c.name_normalized, c.last_lead_source,
  c.last_lead_source_at, c.glofox_user_membership_id, c.glofox_detail_due_at, c.visit_referrer,
  c.visit_landing_path, c.visit_captured_at, c.organization_id, c.un1t_user_id, c.un1t_synced_at,
  cs.location_id      AS studio_location_id,
  cs.kind             AS studio_kind,
  cs.status           AS studio_status,
  cs.source           AS studio_source,
  cs.stage_slug       AS studio_stage_slug,
  cs.first_seen_at    AS studio_first_seen_at,
  cs.last_seen_at     AS studio_last_seen_at,
  (c.location_id IS DISTINCT FROM cs.location_id) AS studio_is_crossover,
  CASE WHEN l.membership_source = 'un1t_online'
       THEN (SELECT max(u.last_attended_at) FROM public.un1t_clients u
              WHERE u.location_id = cs.location_id AND u.contact_id = c.id)
       ELSE c.last_attended_at END AS studio_last_attended_at,
  CASE WHEN l.membership_source = 'un1t_online'
       THEN coalesce((SELECT sum(u.bookings_30d_attended) FROM public.un1t_clients u
              WHERE u.location_id = cs.location_id AND u.contact_id = c.id), 0)::integer
       ELSE c.total_attended_30d END AS studio_attended_30d,
  CASE WHEN l.membership_source = 'un1t_online'
       THEN coalesce((SELECT sum(u.bookings_30d_no_show) FROM public.un1t_clients u
              WHERE u.location_id = cs.location_id AND u.contact_id = c.id), 0)::integer
       ELSE c.total_noshow_30d END AS studio_noshow_30d
FROM public.contacts c
JOIN public.contact_studios cs ON cs.contact_id = c.id
LEFT JOIN public.locations l ON l.id = cs.location_id;

-- Mig 765's state, restated (a no-op today).
REVOKE ALL ON public.studio_contacts FROM anon, authenticated, PUBLIC;

-- 4. Self-check: the catalog, never this file (mig 153's lesson).
DO $$
DECLARE
  v_new text[] := ARRAY['studio_last_attended_at', 'studio_attended_30d', 'studio_noshow_30d'];
  v_typ text[] := ARRAY['timestamp with time zone', 'integer', 'integer'];
  v_rel text;
  v_diff text;
  v_base int;
BEGIN
  FOREACH v_rel IN ARRAY ARRAY['contact_location_audience', 'studio_contacts'] LOOP
    -- a. still a view, the same object, security_invoker, same owner
    IF NOT EXISTS (SELECT 1 FROM pg_class c, m884_view_meta m
                    WHERE c.oid = ('public.' || v_rel)::regclass AND c.relkind = 'v'
                      AND c.oid = m.oid AND c.relowner = m.relowner) THEN
      RAISE EXCEPTION 'mig 884: % was replaced by another object or changed owner', v_rel;
    END IF;
    IF NOT (SELECT coalesce('security_invoker=on' = ANY (reloptions), false) FROM pg_class
             WHERE oid = ('public.' || v_rel)::regclass) THEN
      RAISE EXCEPTION 'mig 884: % lost security_invoker = on (CREATE OR REPLACE replaces reloptions)', v_rel;
    END IF;

    -- b. the captured columns are unchanged, same order and types
    WITH b AS (SELECT attnum, attname, atttypid, atttypmod FROM m884_view_cols
                WHERE rel = ('public.' || v_rel)::regclass::text),
         a AS (SELECT attnum, attname::text AS attname, atttypid, atttypmod FROM pg_attribute
                WHERE attrelid = ('public.' || v_rel)::regclass AND attnum > 0 AND NOT attisdropped)
    SELECT string_agg(b.attname || ' -> ' || coalesce(a.attname, '(none)'), ', ' ORDER BY b.attnum)
      INTO v_diff
      FROM b LEFT JOIN a ON a.attnum = b.attnum
     WHERE a.attname IS DISTINCT FROM b.attname OR a.atttypid IS DISTINCT FROM b.atttypid
        OR a.atttypmod IS DISTINCT FROM b.atttypmod;
    IF v_diff IS NOT NULL THEN
      RAISE EXCEPTION 'mig 884: existing % columns changed: %', v_rel, v_diff;
    END IF;

    -- c. the three follow the other columns, in order, with their types
    --    (on a re-run the captured list already ends with them)
    SELECT count(*) INTO v_base FROM m884_view_cols
     WHERE rel = ('public.' || v_rel)::regclass::text AND NOT (attname = ANY (v_new));
    WITH want AS (SELECT u.name, v_typ[u.ord] AS typ, u.ord FROM unnest(v_new) WITH ORDINALITY AS u(name, ord)),
         got AS (SELECT attnum - v_base AS ord, attname::text AS name, format_type(atttypid, atttypmod) AS typ FROM pg_attribute
                  WHERE attrelid = ('public.' || v_rel)::regclass AND attnum > v_base AND NOT attisdropped)
    SELECT string_agg(coalesce(w.name, '(none)') || ' -> ' || coalesce(g.name, '(none)') || ' ' || coalesce(g.typ, ''), ', ' ORDER BY coalesce(w.ord, g.ord))
      INTO v_diff
      FROM want w FULL JOIN got g ON g.ord = w.ord
     WHERE g.name IS DISTINCT FROM w.name OR g.typ IS DISTINCT FROM w.typ;
    IF v_diff IS NOT NULL THEN
      RAISE EXCEPTION 'mig 884: the columns appended to % are not the three studio attendance columns in order: %', v_rel, v_diff;
    END IF;

    -- d. ACL item-for-item as captured; no client privilege; comment unchanged
    SELECT string_agg(x.item, ', ') INTO v_diff FROM (
      (SELECT grantor::text || '>' || grantee::text || ':' || privilege_type || ':' || is_grantable::text AS item
         FROM m884_view_acl WHERE rel = ('public.' || v_rel)::regclass::text
       EXCEPT
       SELECT a.grantor::text || '>' || a.grantee::text || ':' || a.privilege_type || ':' || a.is_grantable::text
         FROM pg_class c, aclexplode(c.relacl) a WHERE c.oid = ('public.' || v_rel)::regclass)
      UNION ALL
      (SELECT a.grantor::text || '>' || a.grantee::text || ':' || a.privilege_type || ':' || a.is_grantable::text
         FROM pg_class c, aclexplode(c.relacl) a WHERE c.oid = ('public.' || v_rel)::regclass
       EXCEPT
       SELECT grantor::text || '>' || grantee::text || ':' || privilege_type || ':' || is_grantable::text
         FROM m884_view_acl WHERE rel = ('public.' || v_rel)::regclass::text)
    ) x;
    IF v_diff IS NOT NULL THEN
      RAISE EXCEPTION 'mig 884: the ACL of % changed: %', v_rel, v_diff;
    END IF;
    IF has_table_privilege('authenticated', 'public.' || v_rel, 'SELECT')
       OR has_table_privilege('anon', 'public.' || v_rel, 'SELECT') THEN
      RAISE EXCEPTION 'mig 884: a client role can read %', v_rel;
    END IF;
    IF (SELECT obj_description(('public.' || v_rel)::regclass, 'pg_class')) IS DISTINCT FROM
       (SELECT comment FROM m884_view_meta WHERE rel = ('public.' || v_rel)::regclass::text) THEN
      RAISE EXCEPTION 'mig 884: the comment on % changed', v_rel;
    END IF;
  END LOOP;

  -- e. the two scoped functions (mig 795) still return each view's row type
  IF to_regprocedure('public.contact_location_audience_scoped(uuid, uuid[], uuid[])') IS NOT NULL
     AND (SELECT prorettype::regtype::text FROM pg_proc
           WHERE oid = 'public.contact_location_audience_scoped(uuid, uuid[], uuid[])'::regprocedure) <> 'contact_location_audience' THEN
    RAISE EXCEPTION 'mig 884: contact_location_audience_scoped no longer returns the view row type';
  END IF;
  IF to_regprocedure('public.studio_contacts_scoped(uuid, uuid[], uuid[])') IS NOT NULL
     AND (SELECT prorettype::regtype::text FROM pg_proc
           WHERE oid = 'public.studio_contacts_scoped(uuid, uuid[], uuid[])'::regprocedure) <> 'studio_contacts' THEN
    RAISE EXCEPTION 'mig 884: studio_contacts_scoped no longer returns the view row type';
  END IF;

  RAISE NOTICE 'mig 884: contact_location_audience and studio_contacts carry attendance at the studio; security_invoker, privileges, owner and comment unchanged.';
END $$;

COMMIT;
