// NOTEAUTHOR.1 — who wrote a contact note, and the one rule that says whether
// a person left it.
//
// notes.author (mig 909) is written by the code that writes the note:
//   'staff'   a signed-in staff member typed it (POST /api/contacts/[id]/notes:
//             the web composer, the Timeline's Note button, the phone app)
//   'mia'     the customer agent saved what a lead told it (save_lead_details)
//   'system'  code wrote it (a donation, a paid trial's phone match)
//   NULL      nothing recorded: a note from before mig 909 that could not be
//             shown to be a person's, or a writer that does not say
//
// A new writer of `notes` says which it is (tests/note-author-recorded.test.js).

export const NOTE_AUTHOR = Object.freeze({ STAFF: 'staff', MIA: 'mia', SYSTEM: 'system' })

/**
 * Was this `notes` row left by a person? Only a row that says so counts: a
 * note with no recorded author is never treated as a person's, and the text
 * of a note never decides.
 *
 * @param {{ author?: unknown } | null | undefined} note
 * @returns {boolean}
 */
export function noteLeftByPerson(note) {
  return note?.author === NOTE_AUTHOR.STAFF
}
