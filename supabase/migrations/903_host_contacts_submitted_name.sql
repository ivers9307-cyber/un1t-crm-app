-- 903 — the name a person gave an event host, kept on the host's own list row.
--
-- NOT APPLIED when this file was written. ORDER: apply it BEFORE the code
-- deploys: the public host-list signup and the event attendee sync write this
-- column and the host's contact list reads it, so all three fail on a database
-- without it. Refresh the schema snapshot files after it is applied.
--
-- ===========================================================================
-- WHY
-- ===========================================================================
-- A host's list row (host_contacts) points at the organisation's shared
-- contact, and the host's contact list showed that contact's stored name. A
-- person joins a host's list by typing a name and an email address into the
-- host's form, or onto an entry in the host's event. The host is entitled to
-- what was typed there, not to what the organisation holds about the same
-- address, and nothing recorded what was typed.
--
-- ===========================================================================
-- WHAT
-- ===========================================================================
--   * public.host_contacts.submitted_name text NULL: the name typed into the
--     host's mailing-list form (/api/public/host-list/[slug]/subscribe) or
--     onto the person's entry in the host's event (team_members.name, by
--     addEventAttendeesToHostList), written once when the row is made.
--     NULL means a row made before this column existed: the host's list shows
--     the contact's name for those, as it always has.
--   * No backfill: what was typed for an existing row was never recorded.
--
-- ===========================================================================
-- GRANTS
-- ===========================================================================
--   * none. host_contacts is server-only (RLS on, no policy, no client grant
--     since mig 692); the column is read and written by service-role code
--     alone, and reaches a host only through fetchHostContactRows.

ALTER TABLE public.host_contacts
  ADD COLUMN IF NOT EXISTS submitted_name text;

COMMENT ON COLUMN public.host_contacts.submitted_name IS
  'The name this person gave the host: typed into the host''s mailing-list form or onto their entry in the host''s event, written once when the row is made. The host''s contact list shows it in place of the organisation''s stored contact name. NULL = a row made before migration 903.';
