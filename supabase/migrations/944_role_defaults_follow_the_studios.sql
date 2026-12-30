-- 944_role_defaults_follow_the_studios.sql
--
-- ROLEDEFAULTS.1: the default permissions of each role now match what the
-- studios use (shared/permissions.js). Two defaults are also held in SQL,
-- because row security cannot read the JS maps:
--   * private.auth_contact_read_location_ids(): Contacts is no longer a coach
--     ('staff') default, on the website or the phone. Body otherwise mig 699's.
--   * private.mobile_permission_defaults: a head coach no longer has the phone
--     WhatsApp inbox by default. Every other row is mig 691's.
--
-- Nobody loses a screen they have today. Two roles still rest on the old coach
-- default, so what they have is written down first:
--   * Test Studio's coaches (the app stores' review logins);
--   * Stillorgan's full-time coaches, whose setting only listed differences.
-- A setting the studio already made wins over what is written here.
--
-- APPLY before the code deploys: row security then never reads wider than the
-- screens do. Forward only.

-- 1. Keep what two roles have today.
INSERT INTO public.location_role_permissions AS t (location_id, role, employment_type, permissions)
SELECT v.location_id, 'staff', v.employment_type, v.permissions
  FROM (VALUES
    ('9e069256-d7cb-45e7-891c-e573bd7e86b8'::uuid, 'all',
     '{"contacts":true,"pipeline":true,"activities":true,"events":true,"races":true,"bookings":true,"mobile":{"contacts":true}}'::jsonb),
    ('a0000000-0000-0000-0000-000000000001'::uuid, 'fte',
     '{"contacts":true,"pipeline":true,"activities":true,"events":true,"races":true,"bookings":true,"mobile":{"contacts":true}}'::jsonb)
  ) AS v(location_id, employment_type, permissions)
  JOIN public.locations l ON l.id = v.location_id
ON CONFLICT (location_id, role, employment_type) DO UPDATE
   SET permissions = (EXCLUDED.permissions || t.permissions)
         || jsonb_build_object('mobile', (EXCLUDED.permissions -> 'mobile') || coalesce(t.permissions -> 'mobile', '{}'::jsonb)),
       updated_at = now();

-- 2. The phone defaults row security reads, replaced in full from
--    DEFAULT_MOBILE_PERMISSIONS_BY_ROLE.
DELETE FROM private.mobile_permission_defaults;
INSERT INTO private.mobile_permission_defaults (role, key, allowed) VALUES
  ('owner', 'pipeline', true), ('owner', 'tasks', true), ('owner', 'bookings', true), ('owner', 'whatsapp', true),
  ('manager', 'pipeline', true), ('manager', 'tasks', true), ('manager', 'bookings', true), ('manager', 'whatsapp', true),
  ('head_coach', 'pipeline', true), ('head_coach', 'tasks', true), ('head_coach', 'bookings', true), ('head_coach', 'whatsapp', false),
  ('staff', 'pipeline', false), ('staff', 'tasks', true), ('staff', 'bookings', false), ('staff', 'whatsapp', false),
  ('reception', 'pipeline', false), ('reception', 'tasks', true), ('reception', 'bookings', true), ('reception', 'whatsapp', true);

-- 3. Contacts: the coach role leaves both default lists.
CREATE OR REPLACE FUNCTION private.auth_contact_read_location_ids()
RETURNS uuid[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT coalesce(array_agg(l.id ORDER BY l.id), '{}'::uuid[])
    FROM public.profiles p
    JOIN public.locations l ON true
    LEFT JOIN public.profile_locations pl
           ON pl.profile_id = p.id AND pl.location_id = l.id
    -- SAAS-4 (mig 417): an organisation admin is owner at every ACTIVE studio
    -- of their organisation where they hold no membership.
    LEFT JOIN public.profile_organizations po
           ON po.profile_id = p.id AND po.organization_id = l.organization_id AND po.role = 'org_admin'
          AND coalesce(l.active, false) AND pl.profile_id IS NULL
    CROSS JOIN LATERAL (SELECT coalesce(pl.role, CASE WHEN po.profile_id IS NOT NULL THEN 'owner' END) AS role) er
    LEFT JOIN public.location_role_permissions ta
           ON ta.location_id = l.id AND ta.role = er.role AND ta.employment_type = 'all'
    LEFT JOIN public.location_role_permissions tv
           ON tv.location_id = l.id AND tv.role = er.role AND tv.employment_type = p.employment_type
   WHERE p.id = (SELECT auth.uid())
     AND p.active IS NOT FALSE
     AND p.deleted_at IS NULL
     -- Tier 1: the studio's Contacts switch (binds masters too) ...
     AND coalesce(l.features -> 'contacts', 'true'::jsonb) <> 'false'::jsonb
     -- ... and the bundle layer: denied only when Contacts has an owning
     -- bundle and EVERY owning bundle is explicitly false.
     AND (NOT EXISTS (SELECT 1 FROM private.permission_key_bundles b WHERE b.key = 'contacts')
          OR EXISTS (SELECT 1 FROM private.permission_key_bundles b
                      WHERE b.key = 'contacts'
                        AND coalesce(l.features -> b.bundle, 'true'::jsonb) <> 'false'::jsonb))
     AND (
       -- Tier 2: master, past tier 1, at every studio.
       p.role = 'master'
       OR (er.role IS NOT NULL AND (
         -- Web Contacts: per-user override (membership only), employment-type
         -- template, 'all' template, code default.
         CASE
           WHEN pl.permissions ? 'contacts' THEN pl.permissions -> 'contacts' = 'true'::jsonb
           WHEN tv.permissions ? 'contacts' THEN tv.permissions -> 'contacts' = 'true'::jsonb
           WHEN ta.permissions ? 'contacts' THEN ta.permissions -> 'contacts' = 'true'::jsonb
           ELSE er.role IN ('master', 'owner', 'manager', 'head_coach', 'reception')
         END
         OR
         -- Phone Contacts: the same tiers under "mobile".
         CASE
           WHEN pl.permissions -> 'mobile' ? 'contacts' THEN pl.permissions -> 'mobile' -> 'contacts' = 'true'::jsonb
           WHEN tv.permissions -> 'mobile' ? 'contacts' THEN tv.permissions -> 'mobile' -> 'contacts' = 'true'::jsonb
           WHEN ta.permissions -> 'mobile' ? 'contacts' THEN ta.permissions -> 'mobile' -> 'contacts' = 'true'::jsonb
           ELSE er.role IN ('master', 'owner', 'manager', 'head_coach', 'reception')
         END
       ))
     )
$function$;
