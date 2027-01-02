import { describe, it, expect } from 'vitest'
import { checkFields, words } from './fields.js'

const T = {
  id: 't',
  fields: [
    { key: 'h', kind: 'line', max: 10, required: true, label: 'Headline' },
    { key: 'p', kind: 'price', required: true, label: 'Price' },
    { key: 'u', kind: 'link', label: 'Link' },
    { key: 'm', kind: 'text', max: 40, label: 'Message', starter: 'Hello' },
    { key: 'on', kind: 'date', label: 'Date' },
    { key: 'at', kind: 'time', label: 'Start' },
    { key: 'end', kind: 'datetime', label: 'Ends' },
    { key: 'big', kind: 'choice', options: ['tonight', 'day'], label: 'Big word' },
    { key: 'pic', kind: 'photo', label: 'Photo' },
    { key: 'q', kind: 'line', max: 20, label: 'Question', starter: 'Why?' },
    { key: 'a', kind: 'line', max: 20, label: 'Answer', starter: 'Because.' },
    { key: 'l1', kind: 'link', own: true, label: 'First answer link' },
    { key: 'l2', kind: 'link', own: true, label: 'Second answer link' },
  ],
  together: [['q', 'a']],
  different: [['l1', 'l2']],
}
const check = (f, starter = {}) => checkFields(T, { h: 'Hi', p: '€39', ...f }, { starter })

describe('checkFields', () => {
  it('takes good values', () => expect(check({})).toMatchObject({ ok: true, values: { h: 'Hi', p: '€39' }, outsideLinks: [] }))
  it('names the blank and its limit when the words are too long', () => {
    expect(check({ h: 'x'.repeat(10) }).ok).toBe(true)
    expect(check({ h: 'x'.repeat(11) }).message).toMatch(/Headline.*10/)
  })
  it('does not count the bold marks', () => expect(check({ h: `**${'x'.repeat(10)}**` }).ok).toBe(true))
  it('names a required blank that is missing', () => {
    expect(check({ p: undefined }).message).toMatch(/Price/)
    expect(check({ h: '  ' }).message).toMatch(/Headline/)
  })
  it('names a blank the template does not have', () => expect(check({ zz: 'a' }).message).toMatch(/zz/))
  it.each(['€XX', '39', '€39 a week', '€1,000'])('refuses the price %s', (p) => expect(check({ p }).ok).toBe(false))
  it.each(['€39', '€39.50', 'Free'])('takes the price %s', (p) => expect(check({ p }).ok).toBe(true))
  it.each(['From €XX', 'since 20XX', 'at 00:00'])('refuses example text left in: %s', (m) => expect(check({ m }).message).toMatch(/Message/))
  it('uses the template wording, then the organisation’s own in front of it', () => {
    expect(check({}).values.m).toBe('Hello')
    expect(check({}, { m: 'Ours' }).values.m).toBe('Ours')
  })
  it('never fills a price, a date, a link or a photo from starter wording', () => {
    expect(check({ p: undefined }, { p: '€39' }).ok).toBe(false)
    expect(check({}, { u: 'https://un1tdublin.com', on: '2027-02-01' }).values).not.toHaveProperty('u')
  })
  it('leaves out an optional blank that is cleared', () => expect(check({ m: null }).values).not.toHaveProperty('m'))
  it('keeps line breaks in text and takes them out of a line', () => {
    expect(check({ m: 'a\r\nb' }).values.m).toBe('a\nb')
    expect(check({ h: 'a\nb' }).values.h).toBe('a b')
  })
  it('refuses a real-looking date that does not exist', () => {
    expect(check({ on: '2027-02-28' }).ok).toBe(true)
    expect(check({ on: '2027-02-30' }).ok).toBe(false)
  })
  it('asks for midnight to be written as 23:59', () => {
    expect(check({ end: '2027-02-01T23:59' }).ok).toBe(true)
    expect(check({ end: '2027-02-02T00:00' }).message).toMatch(/23:59/)
    expect(check({ at: '25:00' }).ok).toBe(false)
  })
  it('refuses a choice that is not offered', () => expect(check({ big: 'now' }).message).toMatch(/tonight, day/))
})

describe('links', () => {
  it('must be https', () => {
    expect(check({ u: 'http://un1tdublin.com' }).ok).toBe(false)
    expect(check({ u: 'javascript:alert(1)' }).ok).toBe(false)
  })
  it('UN1T’s own sites are not outside', () => {
    for (const u of ['https://un1tdublin.com/a', 'https://crm.un1tdublin.com', 'https://www.un1t.online/x?c={{booking_token}}']) expect(check({ u }).outsideLinks).toEqual([])
  })
  it('names any other site, and is not fooled by a lookalike', () => {
    expect(check({ u: 'https://example.test/a' }).outsideLinks).toEqual(['example.test'])
    expect(check({ u: 'https://un1tdublin.com.example.test' }).outsideLinks).toHaveLength(1)
    expect(check({ u: 'https://un1tdublin.com@example.test' }).ok).toBe(false)
  })
  it('never hands a booking token to another site', () => {
    expect(check({ u: 'https://example.test/?c={{booking_token}}' }).message).toMatch(/booking_token/)
    expect(check({ u: 'https://{{booking_token}}.un1tdublin.com/' }).ok).toBe(false)
  })
  it('takes no personal details in an address', () => expect(check({ u: 'https://un1tdublin.com/?e={{email}}' }).ok).toBe(false))
  it('refuses an outside site where only our own will do, and two the same', () => {
    expect(check({ l1: 'https://example.test' }).message).toMatch(/First answer link/)
    expect(check({ l1: 'https://un1tdublin.com/a', l2: 'https://un1tdublin.com/a/' }).message).toMatch(/different/)
    expect(check({ l1: 'https://un1tdublin.com/a', l2: 'https://un1tdublin.com/b' }).ok).toBe(true)
  })
})

describe('words', () => {
  it('refuses a link, an address or a condition written into the words', () => {
    for (const m of ['[a](https://x.test)', 'see https://x.test', 'see www.x.test', '{{#if first_name}}a{{/if}}', '{{unsubscribe_url}}', '{{nope}}']) expect(check({ m }).ok, m).toBe(false)
  })
  it('takes the person’s first name', () => expect(check({ m: 'Hi {{first_name}}' }).ok).toBe(true))
  it('shows what was typed, with bold and line breaks', () => {
    expect(words('<b>A & "B"</b> **C**')).toBe('&lt;b&gt;A &amp; &quot;B&quot;&lt;/b&gt; <strong>C</strong>')
    expect(words('a\nb 😀')).toBe('a<br>b 😀')
  })
})

describe('blanks that go together', () => {
  it('both, neither, or both from the starter wording, never one of each', () => {
    expect(check({}).values).toMatchObject({ q: 'Why?', a: 'Because.' })
    expect(check({ q: 'Who?', a: 'Us.' }).values).toMatchObject({ q: 'Who?', a: 'Us.' })
    expect(check({ q: null, a: null }).values).not.toHaveProperty('q')
    expect(check({ q: 'Who?' }).message).toMatch(/Answer/)
  })
})

describe('a photo', () => {
  const pic = { url: 'https://cdn.test/a.jpg', alt: 'A member on a bike', focus: 'top' }
  it('needs an address and a description', () => {
    expect(check({ pic }).values.pic).toEqual(pic)
    expect(check({ pic: { ...pic, focus: undefined } }).values.pic.focus).toBe('centre')
    expect(check({ pic: { ...pic, alt: '' } }).message).toMatch(/describe/i)
    expect(check({ pic: 'https://cdn.test/a.jpg' }).ok).toBe(false)
    expect(check({ pic: { ...pic, focus: 'left' } }).ok).toBe(false)
  })
  it('carries no merge tag in its address or its description', () => {
    expect(check({ pic: { ...pic, url: 'https://cdn.test/a.jpg?e={{email}}' } }).ok).toBe(false)
    expect(check({ pic: { ...pic, alt: 'Hi {{email}}' } }).ok).toBe(false)
  })
})

describe('what the final review found', () => {
  it('a merge tag cannot open in one blank and close in another', () => {
    for (const m of ['Hi {{first_name|', '}} we miss you', 'Hi {{first_name}} and {{', 'a }} b']) expect(check({ m }).ok, m).toBe(false)
    expect(check({ m: 'Hi {{first_name|there}}, {{first_name}}' }).ok).toBe(true)
  })
  it('an address typed without https is still an address', () => {
    for (const m of ['Go to un1tdublin.com/x', 'evil.com', 'See evil.com.', 'evil.com?x', 'evil.com:443/x', 'EVIL.CO.UK now', 'a@evil.com', 'zz.qq/path']) expect(check({ m }).message, m).toMatch(/link/)
    for (const m of ['7 a.m./p.m. and 24/7', 'Strength. Cardio/both.', 'Strength.Cardio', 'Done.Me too', 'Mr.Common', '€39.50', 'Free/€39.50']) expect(check({ m }).ok, m).toBe(true)
  })
  it('a link holds no backslash', () => {
    for (const u of ['https://un1tdublin.com\\@evil.test/?t={{booking_token}}', 'https://un1tdublin.com/a\\b', 'https://un1tdublin.com/\u0001a']) expect(check({ u }).ok, u).toBe(false)
  })
})
