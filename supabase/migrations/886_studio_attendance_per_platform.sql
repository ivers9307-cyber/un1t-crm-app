-- 886 — STUDIOATTEND.2: attendance at a studio on NEITHER booking platform is
-- "none", not the person's Glofox visits somewhere else.
--
-- NOT APPLIED when this file was written. "VERIFIED LIVE" below is prod BEFORE
-- this file (read-only, Supabase MCP, 1 Dec 2026). Safe to apply before or
-- after the code deploys: no column is added, renamed or retyped.
--
-- WHY
-- ───
-- Mig 884 gave both audience read surfaces studio_last_attended_at,
-- studio_attended_30d and studio_noshow_30d: from un1t_clients where the
-- studio's locations.membership_source is 'un1t_online', and the contact's own
-- columns EVERYWHERE ELSE. Those contact columns are written by the Glofox
-- sync, so "everywhere else" was right only for a Glofox studio. At a studio
-- on neither platform (membership_source 'none': a test studio, a host-events
-- anchor, a studio taking registrations before it opens) a person who trains
-- at the Glofox studio showed that visit as attendance HERE, and a "has not
-- attended in 30 days" audience at the new studio left them out as active.
--
-- WHAT
-- ────
-- CREATE OR REPLACE VIEW on both surfaces with the same 119 / 120 columns,
-- names, types and order (OR REPLACE may change a column's expression only).
-- The three columns are now read per platform:
--
--   'un1t_online'  un1t_clients for that (studio, contact), as mig 884
--   'glofox'       the contact's own columns, as before
--   anything else  NULL date, counters 0: the studio has no attendance source
--
-- Nothing changes at a Glofox or a un1t.online studio.
--
-- NOT FIXED HERE, and not fixable in a view: two Glofox studios in ONE
-- organisation. A contact carries one glofox_member_id and one set of Glofox
-- columns, and nothing records which Glofox studio they came from
-- (derive_contact_studio, mig 770, says the same: "a second Glofox studio in
-- one organisation needs a per-studio id column before this rule can tell
-- them apart"). Each organisation has at most one Glofox studio today.
--
-- VERIFIED LIVE (1 Dec 2026, BEFORE this migration): both views end with the
-- three columns (119 and 120 columns), security_invoker=on, relacl postgres +
-- service_role only. The new expressions, run as a plain query against the
-- live views: 0 rows differ at the Glofox studio (9,219 rows) and 0 at the
-- un1t.online studio (477). Studios on neither platform hold 2 audience rows
-- and 2 relationship rows, none with a Glofox visit on the contact, so no
-- audience changes today; the rule is for the next such studio.
--
-- ROLLBACK: re-run mig 884's two CREATE OR REPLACE VIEW statements.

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
      RAISE EXCEPTION 'mig 886: % is missing; re-plan', v_rel;
    END IF;
    IF (SELECT relacl IS NULL FROM pg_class WHERE oid = v_rel::regclass) THEN
      RAISE EXCEPTION 'mig 886: % has an implicit (NULL) ACL; re-plan', v_rel;
    END IF;
    IF has_table_privilege('authenticated', v_rel, 'SELECT')
       OR has_table_privilege('anon', v_rel, 'SELECT')
       OR EXISTS (SELECT 1 FROM pg_class c, aclexplode(c.relacl) a
                   WHERE c.oid = v_rel::regclass
                     AND (a.grantee = 0 OR pg_get_userbyid(a.grantee) IN ('anon', 'authenticated'))) THEN
      RAISE EXCEPTION 'mig 886: a client role holds a privilege on % (migs 662 and 765 closed it); find out why before re-running', v_rel;
    END IF;
  END LOOP;
  FOREACH v_rel IN ARRAY ARRAY['public.contact_location_audience', 'public.studio_contacts'] LOOP
    IF (SELECT count(*) FROM pg_attribute
         WHERE attrelid = v_rel::regclass AND NOT attisdropped
           AND attname IN ('studio_last_attended_at', 'studio_attended_30d', 'studio_noshow_30d')) <> 3 THEN
      RAISE EXCEPTION 'mig 886: % lacks the studio attendance columns; apply 884_studio_attendance_on_audience_views first', v_rel;
    END IF;
  END LOOP;
  IF to_regclass('public.un1t_clients') IS NULL THEN
    RAISE EXCEPTION 'mig 886: public.un1t_clients is missing; re-plan';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_attribute
                  WHERE attrelid = 'public.locations'::regclass AND attname = 'membership_source' AND NOT attisdropped) THEN
    RAISE EXCEPTION 'mig 886: locations.membership_source is missing; re-plan';
  END IF;
END $$;

-- 1. Capture (dropped at COMMIT).
CREATE TEMP TABLE m886_view_cols ON COMMIT DROP AS
  SELECT a.attrelid::regclass::text AS rel, a.attnum, a.attname::text AS attname, a.atttypid, a.atttypmod
    FROM pg_attribute a
   WHERE a.attrelid IN ('public.contact_location_audience'::regclass, 'public.studio_contacts'::regclass)
     AND a.attnum > 0 AND NOT a.attisdropped;
CREATE TEMP TABLE m886_view_meta ON COMMIT DROP AS
  SELECT c.oid, c.oid::regclass::text AS rel, c.relowner, obj_description(c.oid, 'pg_class') AS comment
    FROM pg_class c
   WHERE c.oid IN ('public.contact_location_audience'::regclass, 'public.studio_contacts'::regclass);
CREATE TEMP TABLE m886_view_acl ON COMMIT DROP AS
  SELECT c.oid::regclass::text AS rel, a.grantor, a.grantee, a.privilege_type, a.is_grantable
    FROM pg_class c, aclexplode(c.relacl) a
   WHERE c.oid IN ('public.contact_location_audience'::regclass, 'public.studio_contacts'::regclass);

-- 2. The send-path view: mig 884's 119 columns, the last three re-defined.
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
       WHEN l.membership_source = 'glofox' THEN c.last_attended_at
       ELSE NULL END AS studio_last_attended_at,
  CASE WHEN l.membership_source = 'un1t_online'
       THEN coalesce((SELECT sum(u.bookings_30d_attended) FROM public.un1t_clients u
              WHERE u.location_id = clp.location_id AND u.contact_id = c.id), 0)::integer
       WHEN l.membership_source = 'glofox' THEN c.total_attended_30d
       ELSE 0 END AS studio_attended_30d,
  CASE WHEN l.membership_source = 'un1t_online'
       THEN coalesce((SELECT sum(u.bookings_30d_no_show) FROM public.un1t_clients u
              WHERE u.location_id = clp.location_id AND u.contact_id = c.id), 0)::integer
       WHEN l.membership_source = 'glofox' THEN c.total_noshow_30d
       ELSE 0 END AS studio_noshow_30d
FROM public.contacts c
JOIN public.contact_location_preferences clp ON clp.contact_id = c.id
LEFT JOIN public.contact_studios cs ON cs.contact_id = c.id AND cs.location_id = clp.location_id
LEFT JOIN public.locations l ON l.id = clp.location_id;

-- Mig 662's state, restated (a no-op today; the consent guard requires it
-- after any statement that creates this view).
REVOKE ALL ON public.contact_location_audience FROM anon, authenticated, PUBLIC;

-- 3. The lists' view: mig 884's 120 columns, the last three re-defined the
--    same way, keyed on the relationship's studio.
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
       WHEN l.membership_source = 'glofox' THEN c.last_attended_at
       ELSE NULL END AS studio_last_attended_at,
  CASE WHEN l.membership_source = 'un1t_online'
       THEN coalesce((SELECT sum(u.bookings_30d_attended) FROM public.un1t_clients u
              WHERE u.location_id = cs.location_id AND u.contact_id = c.id), 0)::integer
       WHEN l.membership_source = 'glofox' THEN c.total_attended_30d
       ELSE 0 END AS studio_attended_30d,
  CASE WHEN l.membership_source = 'un1t_online'
       THEN coalesce((SELECT sum(u.bookings_30d_no_show) FROM public.un1t_clients u
              WHERE u.location_id = cs.location_id AND u.contact_id = c.id), 0)::integer
       WHEN l.membership_source = 'glofox' THEN c.total_noshow_30d
       ELSE 0 END AS studio_noshow_30d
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
    IF NOT EXISTS (SELECT 1 FROM pg_class c, m886_view_meta m
                    WHERE c.oid = ('public.' || v_rel)::regclass AND c.relkind = 'v'
                      AND c.oid = m.oid AND c.relowner = m.relowner) THEN
      RAISE EXCEPTION 'mig 886: % was replaced by another object or changed owner', v_rel;
    END IF;
    IF NOT (SELECT coalesce('security_invoker=on' = ANY (reloptions), false) FROM pg_class
             WHERE oid = ('public.' || v_rel)::regclass) THEN
      RAISE EXCEPTION 'mig 886: % lost security_invoker = on (CREATE OR REPLACE replaces reloptions)', v_rel;
    END IF;

    -- b. the captured columns are unchanged, same order and types
    WITH b AS (SELECT attnum, attname, atttypid, atttypmod FROM m886_view_cols
                WHERE rel = ('public.' || v_rel)::regclass::text),
         a AS (SELECT attnum, attname::text AS attname, atttypid, atttypmod FROM pg_attribute
                WHERE attrelid = ('public.' || v_rel)::regclass AND attnum > 0 AND NOT attisdropped)
    SELECT string_agg(b.attname || ' -> ' || coalesce(a.attname, '(none)'), ', ' ORDER BY b.attnum)
      INTO v_diff
      FROM b LEFT JOIN a ON a.attnum = b.attnum
     WHERE a.attname IS DISTINCT FROM b.attname OR a.atttypid IS DISTINCT FROM b.atttypid
        OR a.atttypmod IS DISTINCT FROM b.atttypmod;
    IF v_diff IS NOT NULL THEN
      RAISE EXCEPTION 'mig 886: existing % columns changed: %', v_rel, v_diff;
    END IF;

    -- c. the three still end the list, in order, with their types (OR REPLACE
    --    may change a column's expression, never its name, type or place)
    SELECT count(*) INTO v_base FROM m886_view_cols
     WHERE rel = ('public.' || v_rel)::regclass::text AND NOT (attname = ANY (v_new));
    WITH want AS (SELECT u.name, v_typ[u.ord] AS typ, u.ord FROM unnest(v_new) WITH ORDINALITY AS u(name, ord)),
         got AS (SELECT attnum - v_base AS ord, attname::text AS name, format_type(atttypid, atttypmod) AS typ FROM pg_attribute
                  WHERE attrelid = ('public.' || v_rel)::regclass AND attnum > v_base AND NOT attisdropped)
    SELECT string_agg(coalesce(w.name, '(none)') || ' -> ' || coalesce(g.name, '(none)') || ' ' || coalesce(g.typ, ''), ', ' ORDER BY coalesce(w.ord, g.ord))
      INTO v_diff
      FROM want w FULL JOIN got g ON g.ord = w.ord
     WHERE g.name IS DISTINCT FROM w.name OR g.typ IS DISTINCT FROM w.typ;
    IF v_diff IS NOT NULL THEN
      RAISE EXCEPTION 'mig 886: the columns appended to % are not the three studio attendance columns in order: %', v_rel, v_diff;
    END IF;

    -- d. ACL item-for-item as captured; no client privilege; comment unchanged
    SELECT string_agg(x.item, ', ') INTO v_diff FROM (
      (SELECT grantor::text || '>' || grantee::text || ':' || privilege_type || ':' || is_grantable::text AS item
         FROM m886_view_acl WHERE rel = ('public.' || v_rel)::regclass::text
       EXCEPT
       SELECT a.grantor::text || '>' || a.grantee::text || ':' || a.privilege_type || ':' || a.is_grantable::text
         FROM pg_class c, aclexplode(c.relacl) a WHERE c.oid = ('public.' || v_rel)::regclass)
      UNION ALL
      (SELECT a.grantor::text || '>' || a.grantee::text || ':' || a.privilege_type || ':' || a.is_grantable::text
         FROM pg_class c, aclexplode(c.relacl) a WHERE c.oid = ('public.' || v_rel)::regclass
       EXCEPT
       SELECT grantor::text || '>' || grantee::text || ':' || privilege_type || ':' || is_grantable::text
         FROM m886_view_acl WHERE rel = ('public.' || v_rel)::regclass::text)
    ) x;
    IF v_diff IS NOT NULL THEN
      RAISE EXCEPTION 'mig 886: the ACL of % changed: %', v_rel, v_diff;
    END IF;
    IF has_table_privilege('authenticated', 'public.' || v_rel, 'SELECT')
       OR has_table_privilege('anon', 'public.' || v_rel, 'SELECT') THEN
      RAISE EXCEPTION 'mig 886: a client role can read %', v_rel;
    END IF;
    IF (SELECT obj_description(('public.' || v_rel)::regclass, 'pg_class')) IS DISTINCT FROM
       (SELECT comment FROM m886_view_meta WHERE rel = ('public.' || v_rel)::regclass::text) THEN
      RAISE EXCEPTION 'mig 886: the comment on % changed', v_rel;
    END IF;
  END LOOP;

  -- e. the two scoped functions (mig 795) still return each view's row type
  IF to_regprocedure('public.contact_location_audience_scoped(uuid, uuid[], uuid[])') IS NOT NULL
     AND (SELECT prorettype::regtype::text FROM pg_proc
           WHERE oid = 'public.contact_location_audience_scoped(uuid, uuid[], uuid[])'::regprocedure) <> 'contact_location_audience' THEN
    RAISE EXCEPTION 'mig 886: contact_location_audience_scoped no longer returns the view row type';
  END IF;
  IF to_regprocedure('public.studio_contacts_scoped(uuid, uuid[], uuid[])') IS NOT NULL
     AND (SELECT prorettype::regtype::text FROM pg_proc
           WHERE oid = 'public.studio_contacts_scoped(uuid, uuid[], uuid[])'::regprocedure) <> 'studio_contacts' THEN
    RAISE EXCEPTION 'mig 886: studio_contacts_scoped no longer returns the view row type';
  END IF;

  RAISE NOTICE 'mig 886: studio attendance is read per platform (un1t.online, Glofox, none) on contact_location_audience and studio_contacts; security_invoker, privileges, owner and comment unchanged.';
END $$;

COMMIT;
