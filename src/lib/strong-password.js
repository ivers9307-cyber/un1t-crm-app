// src/lib/strong-password.js
// The one place the server makes up a password for a Supabase login.
//
// Supabase refuses the WHOLE auth update when a password breaks the project's
// policy (passwordRequirements in schemas.js: 8+ characters, a lowercase
// letter, an uppercase letter, a digit and a symbol). So one character of each
// class is guaranteed here, never left to chance: hex can never pass, and a
// free draw from a mixed alphabet fails about one time in four.

import { randomInt } from 'node:crypto'

// No look-alikes (0/O, 1/l/I): an admin may read the password out to someone.
const CLASSES = [
  'abcdefghjkmnpqrstuvwxyz',
  'ABCDEFGHJKLMNPQRSTUVWXYZ',
  '23456789',
  '!@#$%&*',
]
const ALPHABET = CLASSES.join('')

const MIN_LENGTH = 8
const MAX_LENGTH = 72 // bcrypt reads 72 bytes; every character here is one byte

const pick = (chars) => chars[randomInt(chars.length)]

/** A crypto-random password of exactly `length` characters that always meets the policy. */
export function generateStrongPassword(length) {
  if (!Number.isInteger(length) || length < MIN_LENGTH || length > MAX_LENGTH) {
    throw new RangeError(`Password length must be ${MIN_LENGTH} to ${MAX_LENGTH}`)
  }
  const chars = CLASSES.map(pick)
  while (chars.length < length) chars.push(pick(ALPHABET))
  // Fisher-Yates, so the guaranteed characters are not always the first four.
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    ;[chars[i], chars[j]] = [chars[j], chars[i]]
  }
  return chars.join('')
}
