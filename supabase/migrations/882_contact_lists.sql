-- 882 — AUDLISTS.1: saved lists of people (contact_lists, contact_list_members).
--
-- ===========================================================================
-- WHY
-- ===========================================================================
-- An audience filter could only name a fixed set of people as a pasted id
-- list: `{ field: 'id', op: 'in', value: [ … ] }`. In the 60 days to 30 Nov
-- 2026, 30 of 34 WhatsApp broadcasts and 15 of 49 email campaigns carried
-- one. A pasted list has no name, cannot be excluded ("everyone except
-- these"), cannot be reused, and above ~205 ids did not fit the request URL
-- (a 1,600-id broadcast hung on 29 Nov 2026 and was split into 8 by hand).
--
-- A saved list is that set with a name: made once (from an audience, from
-- chosen people), then included or excluded by any filter through the
-- `contact_list` audience field, at any size.
--
-- ===========================================================================
-- WHAT
-- ===========================================================================
--   * public.contact_lists: one row per list, at ONE studio. name unique per
--     studio (case-insensitive); source says how it was made; created_via
--     'web' or 'mcp' (a list an agent made is marked, as campaigns are).
--     The size of a list is COUNTED from its members, never stored: a stored
--     count would drift when merge_contacts dedupes two members into one.
--   * public.contact_list_members: (list_id, contact_id), one row per person.
--     A list is a SNAPSHOT: nothing adds to it or removes from it but the
--     route that made it. It carries no consent: a send to a list still goes
--     through the audience view's consent and deliverability gates.
--
-- Closed to every client session: RLS on, no policy, REVOKE ALL from anon and
-- authenticated (mig 677 already makes that the default; stated anyway).
-- Written and read only by service-role code (src/lib/contact-lists.js), which
-- scopes every read to the list's studio.
--
-- merge_contacts (mig 878): contact_list_members.contact_id is an ordinary
-- foreign key with no trigger that freezes it, so the merge's generic passes
-- handle it: the dedupe pass removes the loser's row where the survivor is
-- already on the same list (the primary key), and the re-point moves the rest.
-- No fold (c_folded) is needed.
--
-- Rollback: DROP TABLE public.contact_list_members, public.contact_lists
-- (nothing else references them; a filter naming a dropped list fails loudly).
-- ===========================================================================

CREATE TABLE IF NOT EXISTS public.contact_lists (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  location_id   uuid        NOT NULL REFERENCES public.locations(id) ON DELETE CASCADE,
  name          text        NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  description   text        CHECK (description IS NULL OR char_length(description) <= 2000),
  source        text        NOT NULL DEFAULT 'audience' CHECK (source IN ('audience', 'people')),
  created_via   text        NOT NULL DEFAULT 'web' CHECK (created_via IN ('web', 'mcp')),
  created_by    uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS contact_lists_location_name_key
  ON public.contact_lists (location_id, lower(btrim(name)));

COMMENT ON TABLE public.contact_lists IS
  'AUDLISTS.1 (mig 882): a saved list of people at one studio, a snapshot made from an audience or from chosen people, named by the contact_list audience field. source audience|people; created_via web|mcp; its size is counted from contact_list_members, never stored. Carries no consent: a send to a list still passes the audience view''s gates. Service role only: RLS on, no policy, no client privilege.';

CREATE TABLE IF NOT EXISTS public.contact_list_members (
  list_id     uuid        NOT NULL REFERENCES public.contact_lists(id) ON DELETE CASCADE,
  contact_id  uuid        NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  added_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (list_id, contact_id)
);

CREATE INDEX IF NOT EXISTS contact_list_members_contact
  ON public.contact_list_members (contact_id);

COMMENT ON TABLE public.contact_list_members IS
  'AUDLISTS.1 (mig 882): the people on a saved list, one row per (list, contact). Written only by src/lib/contact-lists.js when a list is made. merge_contacts needs no fold: contact_id is an ordinary foreign key, so the generic dedupe (primary key) and re-point passes handle it. Service role only: RLS on, no policy, no client privilege.';

ALTER TABLE public.contact_lists ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contact_list_members ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.contact_lists FROM anon, authenticated;
REVOKE ALL ON public.contact_list_members FROM anon, authenticated;

-- Self-check: both tables exist, RLS is on, and no client role holds a privilege.
DO $$
DECLARE
  v_bad text;
BEGIN
  SELECT string_agg(c.relname, ', ') INTO v_bad
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relname IN ('contact_lists', 'contact_list_members') AND NOT c.relrowsecurity;
  IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'mig 882: RLS is off on %', v_bad; END IF;

  SELECT string_agg(table_name || ':' || grantee || ':' || privilege_type, ', ') INTO v_bad
    FROM information_schema.role_table_grants
   WHERE table_schema = 'public' AND table_name IN ('contact_lists', 'contact_list_members')
     AND grantee IN ('anon', 'authenticated', 'PUBLIC');
  IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'mig 882: a client role holds a privilege: %', v_bad; END IF;
END $$;
