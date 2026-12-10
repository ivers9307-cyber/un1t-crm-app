// NOTEAUTHOR.1 — the look of a note a person left (a signed-in staff member,
// from the CRM or the phone app): an orange tint with an orange edge, the
// orange carried into the label and the icon, and the text kept dark enough to
// read on the tint. One place, so the contact Timeline (the profile page and
// the pipeline drawer) and the inbox panel's Notes block cannot drift apart.
//
// Who left a note is never decided here. A caller shows this look only for a
// row stamped `leftByPerson` by the one rule (noteLeftByPerson,
// src/lib/note-author.js), and every other row keeps the classes it always had.
//
// The edge is a pseudo-element, not a left border: the Timeline's `divide-*`
// colours all four borders of a row and would repaint a left border as a
// hairline, and a thick border on a rounded card bends at the corners.
// `overflow-hidden` clips the edge to the surface's own rounded corners.

export const PERSON_NOTE = {
  surface: 'relative overflow-hidden bg-orange-500/10 before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:bg-orange-500 before:content-[""]',
  bubble: 'bg-orange-500/20',
  icon: 'text-orange-700',
  label: 'text-orange-800',
  body: 'text-un1t-text',
  date: 'text-un1t-subtle',
}

/** True only for a row the one rule stamped: nothing else on a row counts. */
export const leftByPerson = (item) => item?.leftByPerson === true

// Colour alone never says it: a screen reader hears "Note left by staff".
export default function LeftByStaff() {
  return <span className="sr-only"> left by staff</span>
}
