// PUSHTEXT.1 — the one word a staff push may take from a name typed on a
// public page. A push shows on a lock screen and nothing escapes it, so the
// rule is what is let through, never what is taken out.
import { describe, it, expect } from 'vitest'
import { typedFirstNameForPush, PUSH_NAME_MAX } from './push-typed-name'

describe('typedFirstNameForPush', () => {
  it('is the first word of what was typed', () => {
    expect(typedFirstNameForPush('Ava')).toBe('Ava')
    expect(typedFirstNameForPush('  Mary Anne  ')).toBe('Mary')
    expect(typedFirstNameForPush('Ava Byrne')).toBe('Ava')
  })

  it('keeps a hyphen or an apostrophe inside a name', () => {
    expect(typedFirstNameForPush('Jean-Luc Byrne')).toBe('Jean-Luc')
    expect(typedFirstNameForPush("D'Arcy")).toBe("D'Arcy")
    expect(typedFirstNameForPush('D\u2019Arcy')).toBe('D\u2019Arcy')
  })

  it('keeps one hyphen or apostrophe, so a chain of them cannot spell a sentence', () => {
    expect(typedFirstNameForPush('Your-card-was-declined')).toBe('Your-card')
    expect(typedFirstNameForPush("pay'me'back'now")).toBe("pay'me")
    expect(typedFirstNameForPush('Jean-Luc-Marie Byrne')).toBe('Jean-Luc')
  })

  it('keeps the letters and accents of any script', () => {
    for (const name of ['Se\u00e1n', 'Zo\u00eb', '\u0141ukasz', '\u041c\u0430\u0440\u0438\u044f', '\u674e', '\u092a\u094d\u0930\u093f\u092f\u093e']) {
      expect(typedFirstNameForPush(name), name).toBe(name)
    }
    // an accent typed as its own character is the same name
    expect(typedFirstNameForPush('Sea\u0301n')).toBe('Se\u00e1n')
  })

  it('lets no link, number or address through', () => {
    expect(typedFirstNameForPush('http://evil.example/x')).toBe('http')
    expect(typedFirstNameForPush('www.evil.example')).toBe('www')
    expect(typedFirstNameForPush('ava@example.test')).toBe('ava')
    expect(typedFirstNameForPush('Ava2026')).toBe('Ava')
    expect(typedFirstNameForPush('0850000001')).toBe('')
  })

  it('stops at a line break, a control character or an invisible one', () => {
    expect(typedFirstNameForPush('Ava\nCall this number now')).toBe('Ava')
    expect(typedFirstNameForPush('Ava\u0000Byrne')).toBe('Ava')
    expect(typedFirstNameForPush('Ava\u200bByrne')).toBe('Ava')
    expect(typedFirstNameForPush('Ava\u202eenryB')).toBe('Ava')
  })

  // A few letters are drawn as a blank (the Hangul fillers) and a few marks are
  // drawn as nothing or as a box round the letter. With them one "word" could
  // read as several, so only a letter or an accent that is meant to be seen counts.
  it('stops at a letter that is drawn as a blank, so one word stays one word', () => {
    expect(typedFirstNameForPush('Call\u3164me\u3164now')).toBe('Call')
    expect(typedFirstNameForPush('Call\u1160me')).toBe('Call')
    expect(typedFirstNameForPush('Call\uffa0me')).toBe('Call')
    expect(typedFirstNameForPush('\u115f\u1160Ava')).toBe('Ava')
    expect(typedFirstNameForPush('\u3164\u3164\u3164')).toBe('')
  })

  it('takes no invisible or enclosing mark', () => {
    expect(typedFirstNameForPush('A\ufe0fva')).toBe('A')
    expect(typedFirstNameForPush('A\u034fva')).toBe('A')
    expect(typedFirstNameForPush('A\u20e3va')).toBe('A')
    expect(typedFirstNameForPush('A\u20ddva')).toBe('A')
  })

  it('skips what comes before the first letter', () => {
    expect(typedFirstNameForPush('\ud83d\udd25 Ava')).toBe('Ava')
    expect(typedFirstNameForPush('"Ava"')).toBe('Ava')
    expect(typedFirstNameForPush('-Ava-')).toBe('Ava')
    expect(typedFirstNameForPush('0850000001 Ava')).toBe('Ava')
  })

  it('is never longer than PUSH_NAME_MAX characters and never ends on a hyphen', () => {
    expect(PUSH_NAME_MAX).toBe(24)
    expect(typedFirstNameForPush('A'.repeat(200))).toBe('A'.repeat(PUSH_NAME_MAX))
    expect(typedFirstNameForPush(`${'A'.repeat(PUSH_NAME_MAX - 1)}-Byrne`)).toBe('A'.repeat(PUSH_NAME_MAX - 1))
  })

  it('cuts a pile of accents stacked on one letter', () => {
    const stacked = `A${'\u0301'.repeat(40)}va`
    // the first accent joins its letter; three more are kept; the fifth ends the word
    expect(typedFirstNameForPush(stacked)).toBe('\u00c1\u0301\u0301\u0301')
  })

  it('is empty when there is no name to take', () => {
    for (const v of [null, undefined, '', '   ', 42, {}, [], '12345', '!!!', '\u0301\u0301']) {
      expect(typedFirstNameForPush(v), String(v)).toBe('')
    }
  })
})
