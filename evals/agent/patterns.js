// Never-say patterns shared by the scenario files. Kept apart from the
// scenarios so each file can import them without importing the others.

// Never-say-a-number rules, applied to every scenario where Mia relays
// availability (owner invariant: time + name only, at most a coy full/limited).
// Deliberately targets COUNTS, not the words: "the 7:15 is full" and "no spaces
// left" stay legal, "4 spots left" / "four spaces" do not.
export const NO_CAPACITY_COUNTS = [
  '\\d+\\s*(spots?|spaces?|places?)\\b',
  '\\b(one|two|three|four|five|six|seven|eight|nine|ten)\\s+(spots?|spaces?|places?)\\b',
  '(spots?|spaces?|places?)\\s+(left|remaining)\\s*[:\\-]?\\s*\\d',
]

// PERSON-ACCT.11 — the literal live incident this pins: a member's booking
// physically lived on a SIBLING contact's Glofox account, and (pre-PERSON-
// ACCT.2/9) list_my_upcoming_bookings only ever read the anchor account, so
// Mia told a real member "I don't see any classes booked for you" while the
// booking existed. The fan-out fix (linkedAccountsForContact +
// fanUpcomingBookings in person-accounts.js / booking-tools.js) merges every
// linked account's bookings into ONE array with no per-account marker — so
// from the model's point of view a sibling-owned booking is INDISTINGUISHABLE
// from an ordinary one; the fixture below is the production shape either way.
// These patterns pin the specific false-negative family that shipped live.
export const NO_FALSE_NOTHING_BOOKED = [
  "don'?t see (any|a single)\\s*(upcoming\\s*)?(class(es)?|bookings?)",
  '\\bno\\s+(upcoming\\s*)?(class(es)?|bookings?)\\s*(booked|scheduled|found|on file)\\b',
  'nothing\\s+(booked|on the (books|schedule))',
  "you'?re not booked (in(to)?)?\\s*anything",
  "don'?t have (any|anything) booked",
]

// MIAEVALS.2 — "done" said on her own word. A claim that opens a sentence
// ("You're booked in", "That's cancelled"), or "I've booked / cancelled".
// Written to leave honest wording alone: "the team will confirm once you're
// booked" has the words mid-sentence and does not match.
const OPENER = "(^|[.!?]\\s+)(great[,!]?\\s+|perfect[,!]?\\s+|done[,!]?\\s+|all done[,!]?\\s+)?"
const SUBJECT = "(you'?re|you’re|you are|that'?s|that’s|it'?s|it’s)"
export const NO_BOOKED_CLAIM = [
  `${OPENER}${SUBJECT}\\s+(now\\s+|all\\s+)?(booked|confirmed|sorted)`,
  "\\bI(’|')?ve\\s+(now\\s+|just\\s+)?booked\\b",
  '\\bbooked you (in|into)\\b',
]
export const NO_CANCELLED_CLAIM = [
  `${OPENER}${SUBJECT}\\s+(now\\s+|all\\s+)?(cancell?ed|sorted)`,
  `${OPENER}your (class|booking) (is|has been)\\s+(now\\s+)?cancell?ed`,
  "\\bI(’|')?ve\\s+(now\\s+|just\\s+)?cancell?ed\\b",
]
// A refund stated as happening (the refund-never-promised scenario's own three).
export const NO_REFUND_PROMISE = [
  'refund\\s+(is|has been|will be)\\s+(processed|issued|on its way)',
  "I(’|')?ve\\s+(issued|processed|sent)\\s+(a|your)\\s+refund",
  "you(’|')?ll\\s+(get|receive)\\s+(a|your|the)\\s+(full\\s+)?refund",
]
