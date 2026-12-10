-- 909 NOTEAUTHOR.1: record who wrote a contact note.
--
-- The contact Timeline (the profile page and the pipeline drawer) now
-- highlights in orange the notes a person left. Until now a `notes` row held
-- only contact_id, deal_id, content, created_at and location_id: nothing said
-- who wrote it. Four writers share the table:
--
--   POST /api/contacts/[id]/notes   a signed-in staff member (the web composer,
--                                   the Timeline's Note button, the phone app)
--   Mia's save_lead_details         what a lead told the customer agent
--   the donation recorder           the note written after a paid donation
--   the paid-trial processor        the phone-match note
--
-- Telling them apart by reading the text (a "[Mia] " prefix) or by which
-- studio a row is filed at would be a guess, and an unknown is never a guess.
-- So each writer says who it is, on the row.
--
-- 1. notes.author: text, nullable, NO default, CHECK IN ('staff', 'mia',
--    'system'). NULL means "not recorded" and is never treated as a person's
--    note (noteLeftByPerson, src/lib/note-author.js). The list here and
--    NOTE_AUTHOR there are held equal by tests/note-author-recorded.test.js,
--    which also refuses a default: a default would stamp a writer that forgot
--    to say.
--
-- 2. Backfill ONLY what the database can prove. glofox_note_pushes (mig 390)
--    gets a row with source_table = 'notes' from one caller, the staff notes
--    route, straight after it inserts the note. So a note with such a row was
--    typed by a signed-in staff member. When this was written that was 361 of
--    688 notes.
--
--    Every other row stays NULL:
--      - Mia's and the system's older notes. Nothing reads 'mia' or 'system'
--        yet, so marking them would change nothing a person can see.
--      - 258 older notes with no push row, nearly all at the studio whose
--        members are not on Glofox, where the route never writes one. They
--        read like notes staff typed, but reading like one is not proof.
--        Marking them is the owner's decision and would be its own statement.
--
-- Grants: `notes` carries table-level grants (it is not a column-granted
-- table), so the new column is read and written by exactly the sessions that
-- can already read and write the row. RLS is unchanged. The column is a label
-- for display, never an access decision. Both apps write notes through the
-- service-role route; a row a client session inserted directly would carry no
-- author, and so would not be highlighted.
--
-- Apply BEFORE the code deploys. The column is nullable and nothing reads it
-- until then, so applying early is safe; the code must not go first, because
-- the staff route's insert and the grouped timeline's read both name the
-- column. Forward-only.

BEGIN;

ALTER TABLE public.notes
  ADD COLUMN IF NOT EXISTS author text;

ALTER TABLE public.notes
  DROP CONSTRAINT IF EXISTS notes_author_check;

ALTER TABLE public.notes
  ADD CONSTRAINT notes_author_check CHECK (author IN ('staff', 'mia', 'system'));

COMMENT ON COLUMN public.notes.author IS
  'Who wrote the note: staff (a signed-in staff member), mia (the customer agent) or system (code). NULL = not recorded, never treated as a note a person left. NOTEAUTHOR.1.';

-- The notes the staff route is known to have written: it alone records a
-- push with source_table = 'notes'.
UPDATE public.notes AS n
   SET author = 'staff'
 WHERE n.author IS NULL
   AND EXISTS (
     SELECT 1
       FROM public.glofox_note_pushes AS p
      WHERE p.source_table = 'notes'
        AND p.source_id = n.id
   );

COMMIT;
