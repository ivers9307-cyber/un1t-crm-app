// PUSHTEXT.1 — the one word a staff push may take from a name that was typed
// on a public page.
//
// A push shows on a lock screen, at any hour, and nothing escapes it. On
// 26 Dec 2026 the stuck-trial push (STUCKTRIAL.1) put the whole typed name, or
// the email address when there was none, in its title and its body. The
// "I need help" form on /trial takes no payment and any text as a name, so a
// stranger could put 240 characters of their own words on the phones of a
// studio's owners and managers, in the middle of the night.
//
// The rule says what is let through, never what is taken out: the FIRST WORD,
// made of letters that are meant to be seen (any script, with their accents),
// with one hyphen or apostrophe inside it. No digit, punctuation, symbol,
// space, line break or invisible character gets through, so a link, a phone
// number or an email address cannot be written out. At most PUSH_NAME_MAX
// characters, and at most three accents on a letter. Nothing left is '': the
// caller says "A buyer", never the email address.
//
// What it is NOT: proof against a made-up word. Twenty-four letters are still
// twenty-four letters ("CallMeNow"), some scripts write a sentence without a
// space, and some have a letter that looks like a full stop. That is why a
// name is only ever taken from a buyer who has PAID. An UNPAID request gets no
// name at all: fixed words (see approvals/waiting-notice.js).
//
// Use it for any push whose words come from a public form. PURE.

export const PUSH_NAME_MAX = 24

// A letter and an accent that are meant to be SEEN. Unicode keeps its own list
// of characters that are drawn as nothing (Default_Ignorable_Code_Point): it
// holds the Hangul "filler" letters, which are drawn as a blank and would let
// one word read as several, and the variation selectors. An enclosing mark (a
// box or a circle round the letter) is no accent either.
const SEEN = String.raw`(?!\p{Default_Ignorable_Code_Point})`
const LETTER = String.raw`${SEEN}\p{L}`
const ACCENT = String.raw`${SEEN}[\p{Mn}\p{Mc}]`
// A letter with its accents, then more of the same; ONE hyphen or apostrophe,
// and only between two letters (Jean-Luc, D'Arcy). A chain of them would spell
// a sentence ("Your-card-was-declined").
const LETTERS = `(?:${LETTER}(?:${ACCENT}){0,3})+`
const FIRST_WORD = new RegExp(`${LETTERS}(?:[-'\u2019]${LETTERS})?`, 'u')
const INPUT_MAX = 256

/**
 * @param {unknown} value what the person typed as their first name, or their whole name
 * @returns {string} one word of it, or '' when there is none to take
 */
export function typedFirstNameForPush(value) {
  if (typeof value !== 'string') return ''
  // NFKC first: an accent typed as its own character joins its letter, and a
  // look-alike (full-width, styled) letter becomes the plain one.
  const word = value.slice(0, INPUT_MAX).normalize('NFKC').match(FIRST_WORD)?.[0] || ''
  return Array.from(word).slice(0, PUSH_NAME_MAX).join('').replace(/[-'\u2019]+$/u, '')
}
