-- 914 — RETAIN.4: indexes that lead on contact_id for the daily member record.
--
-- member_days and member_changes (mig 912) are keyed studio first: their keys
-- and indexes all start with location_id. Three things look a person up with
-- no studio: deleting a contact (the foreign key's cascade), merge_contacts
-- (it moves every row that names the merged contact), and reading one
-- person's own history. With no index that leads on contact_id, each of those
-- reads the whole table.
--
-- The tables held a few hundred rows when 912 shipped. The backfill
-- (RETAIN.4) writes about 30,000 member_days rows and the cron adds about 240
-- a day, so the indexes go in before the backfill runs.
--
-- Plain CREATE INDEX (not CONCURRENTLY): both tables are small today, and a
-- migration runs in one transaction.
--
-- grant: none (no new relation)

create index if not exists idx_member_days_contact_day
  on public.member_days (contact_id, day);

create index if not exists idx_member_changes_contact_occurred
  on public.member_changes (contact_id, occurred_on);

-- Self-check (POST-state): both indexes exist and lead on contact_id.
DO $$
DECLARE
  d text;
  c text;
BEGIN
  SELECT indexdef INTO d FROM pg_indexes
   WHERE schemaname = 'public' AND tablename = 'member_days' AND indexname = 'idx_member_days_contact_day';
  SELECT indexdef INTO c FROM pg_indexes
   WHERE schemaname = 'public' AND tablename = 'member_changes' AND indexname = 'idx_member_changes_contact_occurred';
  IF d IS NULL OR position('(contact_id, day)' IN d) = 0 THEN
    RAISE EXCEPTION 'mig 914: idx_member_days_contact_day missing or not on (contact_id, day); nothing was applied';
  END IF;
  IF c IS NULL OR position('(contact_id, occurred_on)' IN c) = 0 THEN
    RAISE EXCEPTION 'mig 914: idx_member_changes_contact_occurred missing or not on (contact_id, occurred_on); nothing was applied';
  END IF;
END $$;
