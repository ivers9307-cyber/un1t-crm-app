-- 928_trial_page_step_counts.sql
-- TRIALPANEL.1 — the read behind the Ads page's "Trial page steps" panel.
--
-- WHY
--   TRIALSTEPS.1 (PR #87) made the €39 trial card save each step a visitor
--   takes as a funnel_events row (funnel 'trial'), because Meta's pixel only
--   loads for visitors who accept the cookie banner. Those rows could only be
--   read with a hand-written query. funnel_step_counts (mig 423), the read
--   behind the /start panel, cannot serve them: it has no page filter, and the
--   same card sits on each studio's own page, where every visitor is a `view`.
--
-- WHAT
--   public.trial_page_step_counts(p_location, p_page, p_since, p_until,
--   p_tag_limit) answers one jsonb object for ONE studio on ONE page over the
--   period [p_since, p_until) (both bounds are needed):
--     first_step_at  the first step ever recorded for the studio on the page
--     counted_since  where counting starts: the later of p_since and
--                    first_step_at; null when nothing was ever recorded
--     totals         visits per step, count(distinct session_id) and never
--                    rows: picker_view, studio_chosen, view, class_step
--                    (class_chosen or class_skipped: one visit either way),
--                    class_chosen, class_skipped, checkout_view; and sales
--     tags           view, class_step, checkout_view and sales per utm_content
--                    (the ad's name), the busiest p_tag_limit of them (25 by
--                    default, 200 at most); a missing or blank tag is one row
--                    whose tag is null
--     more_tags      how many tags `tags` left out
--   Rules it keeps:
--     - Sales are trial_purchases rows of the same studio and page whose
--       paid_at falls in the period, never the `paid` step: the browser often
--       never sees the payment land (above all at a un1t.online studio).
--     - A sale is counted only from counted_since, so a sale made before steps
--       were recorded is never set against visits that were not recorded.
--     - Rows tagged utm_campaign 'trialsteps-preview-check' (the preview check
--       of 22 Dec 2026, deleted on 24 Dec) are left out, should any return.
--     - Counts only: it reads no name, email address, phone number or contact
--       id, and answers none.
--
-- GRANTS
--   service_role only (mig 667). The function counts whatever studio it is
--   handed, so who may read which studio is decided by its callers in code
--   (src/lib/ads/trial-steps.js behind the Ads page and its route), and no
--   client session may call it.
--
-- APPLY BEFORE the code deploys (Supabase MCP, project iyvtbjjxdggiadzwwvdj).
-- Forward-only. Nothing else depends on the function; undoing it is
--   DROP FUNCTION public.trial_page_step_counts(uuid, uuid, timestamptz, timestamptz, integer);

CREATE OR REPLACE FUNCTION public.trial_page_step_counts(
  p_location uuid,
  p_page uuid,
  p_since timestamptz,
  p_until timestamptz,
  p_tag_limit integer DEFAULT 25
) RETURNS jsonb
  LANGUAGE sql
  STABLE
  SECURITY INVOKER
  SET search_path = ''
AS $$
  WITH first_step AS (
    SELECT min(e.created_at) AS at
      FROM public.funnel_events e
     WHERE e.location_id = p_location
       AND e.funnel = 'trial'
       AND e.page_id = p_page
       AND e.utm_campaign IS DISTINCT FROM 'trialsteps-preview-check'
  ),
  win AS (
    -- Nothing recorded yet: since_at is null, so no step and no sale is counted.
    SELECT f.at AS first_step_at,
           CASE WHEN f.at IS NULL THEN NULL ELSE greatest(p_since, f.at) END AS since_at
      FROM first_step f
  ),
  ev AS (
    SELECT e.session_id, e.step, nullif(btrim(e.utm_content), '') AS tag
      FROM public.funnel_events e
      JOIN win w ON e.created_at >= w.since_at
     WHERE e.location_id = p_location
       AND e.funnel = 'trial'
       AND e.page_id = p_page
       AND e.created_at < p_until
       AND e.utm_campaign IS DISTINCT FROM 'trialsteps-preview-check'
       AND e.step IN ('picker_view', 'studio_chosen', 'view', 'class_chosen', 'class_skipped', 'checkout_view')
  ),
  sold AS (
    SELECT nullif(btrim(t.attribution ->> 'utm_content'), '') AS tag
      FROM public.trial_purchases t
      JOIN win w ON t.paid_at >= w.since_at
     WHERE t.location_id = p_location
       AND t.page_id = p_page
       AND t.paid_at < p_until
  ),
  per_tag AS (
    -- GROUP BY keeps every null tag in one row, which a join on the tag would not.
    SELECT u.tag,
           sum(u.view)::bigint AS view,
           sum(u.class_step)::bigint AS class_step,
           sum(u.checkout_view)::bigint AS checkout_view,
           sum(u.sales)::bigint AS sales
      FROM (
        SELECT ev.tag,
               count(DISTINCT ev.session_id) FILTER (WHERE ev.step = 'view') AS view,
               count(DISTINCT ev.session_id) FILTER (WHERE ev.step IN ('class_chosen', 'class_skipped')) AS class_step,
               count(DISTINCT ev.session_id) FILTER (WHERE ev.step = 'checkout_view') AS checkout_view,
               0::bigint AS sales
          FROM ev
         GROUP BY ev.tag
        UNION ALL
        SELECT sold.tag, 0, 0, 0, count(*)
          FROM sold
         GROUP BY sold.tag
      ) u
     GROUP BY u.tag
  ),
  ranked AS (
    -- A tag seen only on the studio choice has no row of its own.
    SELECT p.tag, p.view, p.class_step, p.checkout_view, p.sales,
           row_number() OVER (ORDER BY p.view DESC, p.sales DESC, p.checkout_view DESC, p.class_step DESC, p.tag ASC NULLS FIRST) AS rn
      FROM per_tag p
     WHERE p.view > 0 OR p.class_step > 0 OR p.checkout_view > 0 OR p.sales > 0
  ),
  totals AS (
    SELECT count(DISTINCT ev.session_id) FILTER (WHERE ev.step = 'picker_view') AS picker_view,
           count(DISTINCT ev.session_id) FILTER (WHERE ev.step = 'studio_chosen') AS studio_chosen,
           count(DISTINCT ev.session_id) FILTER (WHERE ev.step = 'view') AS view,
           count(DISTINCT ev.session_id) FILTER (WHERE ev.step IN ('class_chosen', 'class_skipped')) AS class_step,
           count(DISTINCT ev.session_id) FILTER (WHERE ev.step = 'class_chosen') AS class_chosen,
           count(DISTINCT ev.session_id) FILTER (WHERE ev.step = 'class_skipped') AS class_skipped,
           count(DISTINCT ev.session_id) FILTER (WHERE ev.step = 'checkout_view') AS checkout_view
      FROM ev
  ),
  lim AS (
    SELECT least(greatest(coalesce(p_tag_limit, 25), 0), 200) AS n
  )
  SELECT jsonb_build_object(
    'first_step_at', w.first_step_at,
    'counted_since', w.since_at,
    'totals', jsonb_build_object(
      'picker_view', t.picker_view,
      'studio_chosen', t.studio_chosen,
      'view', t.view,
      'class_step', t.class_step,
      'class_chosen', t.class_chosen,
      'class_skipped', t.class_skipped,
      'checkout_view', t.checkout_view,
      'sales', (SELECT count(*) FROM sold)
    ),
    'tags', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'tag', r.tag, 'view', r.view, 'class_step', r.class_step,
               'checkout_view', r.checkout_view, 'sales', r.sales) ORDER BY r.rn)
        FROM ranked r
        JOIN lim ON r.rn <= lim.n
    ), '[]'::jsonb),
    'more_tags', (SELECT count(*) FROM ranked r JOIN lim ON r.rn > lim.n)
  )
    FROM win w
   CROSS JOIN totals t
$$;

REVOKE EXECUTE ON FUNCTION public.trial_page_step_counts(uuid, uuid, timestamptz, timestamptz, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trial_page_step_counts(uuid, uuid, timestamptz, timestamptz, integer) TO service_role;

COMMENT ON FUNCTION public.trial_page_step_counts(uuid, uuid, timestamptz, timestamptz, integer) IS
  'TRIALPANEL.1 (mig 928): visits per trial-card step (funnel_events, funnel ''trial'', count(distinct session_id)) and paid trial_purchases for ONE studio on ONE page over [p_since, p_until), counted from the first step recorded there, with the same counts per utm_content (the busiest p_tag_limit). Leaves out rows tagged utm_campaign ''trialsteps-preview-check''. Counts only. Returns jsonb { first_step_at, counted_since, totals, tags, more_tags }. service_role only: the caller decides who may read which studio.';

-- SELF-CHECK: the function is there, runs with the caller's rights, and no
-- client session can call it.
DO $$
DECLARE
  v_fn regprocedure := 'public.trial_page_step_counts(uuid, uuid, timestamptz, timestamptz, integer)'::regprocedure;
BEGIN
  IF (SELECT p.prosecdef FROM pg_catalog.pg_proc p WHERE p.oid = v_fn) THEN
    RAISE EXCEPTION 'mig 928: trial_page_step_counts must be SECURITY INVOKER';
  END IF;
  IF has_function_privilege('anon', v_fn, 'EXECUTE') OR has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
    RAISE EXCEPTION 'mig 928: trial_page_step_counts is open to a client role';
  END IF;
  IF NOT has_function_privilege('service_role', v_fn, 'EXECUTE') THEN
    RAISE EXCEPTION 'mig 928: trial_page_step_counts is closed to the service role';
  END IF;
END $$;
