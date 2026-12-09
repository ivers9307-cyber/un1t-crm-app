-- 908 ASSISTRETIRE.2: the `assistant` permission key is retired.
--
-- ASSISTRETIRE.1 removed the in-app staff assistant itself (the chat bubble on
-- the web, the Assistant screen on the phone, /api/assistant/chat). Its
-- permission key stayed for one release so that the feature and the key left
-- in two separate deploys. This is the second half: the key leaves
-- shared/permissions.js (web and phone lists, every role default),
-- shared/permission-bundles.js and shared/usage-features.js in the same PR.
--
-- Apply AFTER the code deploys, as mig 862 was. Either order is safe (no code
-- path asks for this key any more, and a row for a key nobody asks about binds
-- nothing), but until this runs check:bundle-sql's claim about the live table
-- is one row out.
--
-- 1. private.permission_key_bundles is reseeded without the key (last seeded by
--    mig 862; every other row unchanged, 53 rows become 52). ONE TRANSACTION,
--    as mig 564 explains: an empty table reads as "no key is bundle-gated"
--    (fails OPEN), so TRUNCATE + INSERT must be atomic. Seed content generated
--    verbatim by: node scripts/generate-bundle-sql.mjs
--
-- 2. The assistant's own spend cap (ASSISTCAP.1, mig 806) is marked deprecated:
--    two org_settings columns and one function. The application stopped
--    reading all three in ASSISTRETIRE.1 (src/lib/usage-caps.assistant.test.js
--    pins that). They stay on disk; a later migration removes them.
--
-- Nothing a person was granted is touched. No profile, role template or studio
-- row is changed: a stored `assistant` flag is simply never read again, and
-- sanitizePermissionsBlob leaves it out the next time that blob is saved.
-- Usage history (usage_events rows with source 'assistant_chat') is kept, so
-- past months' figures stay as recorded.

BEGIN;

TRUNCATE private.permission_key_bundles;

-- BEGIN GENERATED: node scripts/generate-bundle-sql.mjs
INSERT INTO private.permission_key_bundles (key, bundle) VALUES
  ('accounting_hub', 'bundle_money'),
  ('activities', 'bundle_sales'),
  ('attendance_reports', 'bundle_team'),
  ('automations', 'bundle_marketing'),
  ('bookings', 'bundle_members'),
  ('bookkeeper', 'bundle_money'),
  ('car_processing', 'module_cars'),
  ('card_receipts', 'bundle_money'),
  ('challenges', 'bundle_members'),
  ('churn_radar', 'bundle_members'),
  ('class_fees', 'bundle_money'),
  ('class_roster', 'bundle_members'),
  ('class_timer', 'bundle_members'),
  ('consultations', 'bundle_sales'),
  ('contact_linking', 'bundle_sales'),
  ('contacts', 'bundle_sales'),
  ('contracts', 'bundle_team'),
  ('device_control', 'bundle_marketing'),
  ('device_control', 'bundle_operations'),
  ('email', 'bundle_marketing'),
  ('email', 'bundle_messaging'),
  ('email_inbox', 'bundle_messaging'),
  ('engagement_analytics', 'bundle_members'),
  ('equipment_admin', 'bundle_operations'),
  ('equipment_inspect', 'bundle_operations'),
  ('events', 'bundle_members'),
  ('expenses', 'bundle_team'),
  ('fleet_admin', 'bundle_operations'),
  ('fleet_restart', 'bundle_operations'),
  ('glofox_import', 'bundle_sales'),
  ('hyrox', 'bundle_members'),
  ('integrations_zoom_manage', 'bundle_sales'),
  ('invoices', 'bundle_team'),
  ('invoices_inbox', 'bundle_money'),
  ('landing_page', 'bundle_marketing'),
  ('mcp_access', 'bundle_sales'),
  ('orders', 'bundle_money'),
  ('pipeline', 'bundle_sales'),
  ('preferences_import', 'bundle_sales'),
  ('presentations', 'bundle_operations'),
  ('pulse_admin', 'bundle_members'),
  ('races', 'bundle_members'),
  ('schedule', 'bundle_team'),
  ('studio_management', 'bundle_members'),
  ('studio_management', 'bundle_operations'),
  ('tasks', 'bundle_sales'),
  ('time_off', 'bundle_team'),
  ('tv_displays', 'bundle_operations'),
  ('un1t_comp_credits', 'bundle_members'),
  ('un1t_payment_links', 'bundle_members'),
  ('whatsapp', 'bundle_marketing'),
  ('whatsapp', 'bundle_messaging');
-- END GENERATED

-- Self-check. An empty or short table fails open, so refuse to commit one.
DO $$
DECLARE
  n_rows integer;
  n_gone integer;
BEGIN
  SELECT count(*) INTO n_rows FROM private.permission_key_bundles;
  SELECT count(*) INTO n_gone FROM private.permission_key_bundles WHERE key = 'assistant';
  IF n_rows <> 52 OR n_gone <> 0 THEN
    RAISE EXCEPTION 'mig 908: expected 52 bundle rows and no assistant row, found % and %', n_rows, n_gone;
  END IF;
END $$;

COMMENT ON COLUMN public.org_settings.assistant_hard_cap_cents IS
  'DEPRECATED (mig 908, ASSISTRETIRE.2). Was the optional hard monthly cap on the in-app staff assistant (ASSISTCAP.1, mig 806). The assistant was retired in ASSISTRETIRE.1 and nothing reads or writes this column. Kept on disk until a later migration removes it.';

COMMENT ON COLUMN public.org_settings.assistant_cap_notice_month IS
  'DEPRECATED (mig 908, ASSISTRETIRE.2). Was the month the 80 percent notice for the assistant cap was last emailed (ASSISTCAP.1, mig 806). Nothing reads or writes this column. Kept on disk until a later migration removes it.';

COMMENT ON FUNCTION public.org_assistant_spend_month_cents(uuid, date) IS
  'DEPRECATED (mig 908, ASSISTRETIRE.2). Summed the in-app staff assistant''s spend for one month (usage_events source assistant_chat). The assistant was retired in ASSISTRETIRE.1 and nothing calls this. Kept until a later migration removes it; org_ai_spend_month_cents (Mia and every other AI path) is unchanged and still leaves that source out.';

COMMIT;
