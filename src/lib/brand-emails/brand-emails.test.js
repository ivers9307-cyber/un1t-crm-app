// TPLLOCK.1 — every approved template, drawn from a full example, the longest
// words it allows, and only what it requires.
import { describe, it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import { BRAND_TEMPLATES, brandTemplate, fillBrandEmail } from './index.js'
import { checkFields, mayHaveStarter } from './fields.js'
import { SAMPLES } from './samples.js'

const IDS = ['big-offer', 'last-call', 'three-ways', 'first-week', 'straight-answers', 'come-back', 'event', 'bring-a-friend', 'member-story', 'coach-workout', 'challenge', 'monthly', 'need-to-know']
const studio = { name: 'North Studio', zone: 'Europe/London' }
const logoUrl = 'https://cdn.example.test/logo.png'
const PHOTO = 'https://cdn.example.test/cropped.jpg'

const draw = (id, fields) => {
  const template = brandTemplate(id)
  const checked = checkFields(template, fields)
  if (!checked.ok) throw new Error(`${id}: ${checked.message}`)
  return fillBrandEmail({ template, values: checked.values, photoUrl: PHOTO, studio, logoUrl })
}
const isWords = (f) => f.kind === 'line' || f.kind === 'text'
const withWords = (id, make) => {
  const t = brandTemplate(id)
  return { ...SAMPLES[id], ...Object.fromEntries(t.fields.filter(isWords).map((f) => [f.key, make(f)])) }
}
const NASTY = '<&"\'😀'
const longest = (id) => withWords(id, (f) => 'Wide words '.repeat(99).slice(0, f.max - 1) + 'W')
const oneWord = (id) => withWords(id, (f) => 'W'.repeat(Math.min(f.max, 60)))
const nasty = (id) => withWords(id, (f) => [...NASTY].slice(0, f.max).join(''))
const onlyRequired = (id) => Object.fromEntries(Object.entries(SAMPLES[id]).map(([k, v]) => [k, brandTemplate(id).fields.find((f) => f.key === k).required ? v : null]))

const BANNED = /<script|<form|<input|@font-face|@import|<link|position\s*:|object-fit|display\s*:\s*(flex|grid)|javascript:/i

it('there are 13, in the order people see them', () => expect(BRAND_TEMPLATES.map((t) => t.id)).toEqual(IDS))

it('six sales, five marketing, a newsletter and an update', () => {
  const count = (type) => BRAND_TEMPLATES.filter((t) => t.type === type).length
  expect(['sales', 'marketing', 'newsletter', 'update'].map(count)).toEqual([6, 5, 1, 1])
})

it('four templates are not for automatic emails', () => {
  expect(BRAND_TEMPLATES.filter((t) => !t.inSequences).map((t) => t.id)).toEqual(['last-call', 'event', 'member-story', 'need-to-know'])
})

it('only the templates with a photo blank have a photo shape', () => {
  for (const t of BRAND_TEMPLATES) expect(Boolean(t.photo), t.id).toBe(t.fields.some((f) => f.kind === 'photo'))
  expect(brandTemplate('member-story').photo).toBe('4:3')
})

describe.each(IDS)('%s', (id) => {
  const t = brandTemplate(id)

  it('draws the example', () => expect(draw(id, SAMPLES[id]).html).toMatchSnapshot())

  it('its example fills every blank, and every pair names real blanks', () => {
    expect(Object.keys(SAMPLES[id]).sort()).toEqual(t.fields.map((f) => f.key).sort())
    const keys = new Set(t.fields.map((f) => f.key))
    expect(new Set(t.fields.map((f) => f.key)).size).toBe(t.fields.length)
    for (const k of [...(t.together || []), ...(t.different || [])].flat()) expect(keys.has(k), k).toBe(true)
  })

  it('its starter wording passes its own rules', () => {
    for (const f of t.fields) {
      if (f.starter === undefined) continue
      expect(mayHaveStarter(f), f.key).toBe(true)
      const one = checkFields({ fields: [f] }, { [f.key]: f.starter })
      expect(one.ok, `${f.key}: ${one.message}`).toBe(true)
    }
  })

  it.each([['longest', longest], ['one long word', oneWord], ['only required', onlyRequired], ['awkward characters', nasty]])('%s: whole, safe and small', (_, make) => {
    const { html } = draw(id, make(id))
    expect(html).not.toMatch(/undefined|\bnull\b|NaN|\[object/)
    expect(html).not.toMatch(BANNED)
    expect(Buffer.byteLength(html)).toBeLessThan(100_000)
    expect(html.split('{{unsubscribe_url}}').length - 1).toBe(id === 'need-to-know' ? 0 : 1)
    expect(html).toContain('Champ Champ Fitness Limited, Dublin, Ireland')
    expect(html).toContain('North Studio')
    expect(html).toContain('word-break:break-word')
    for (const tag of ['table', 'tr', 'td', 'a', 'strong', 'p']) {
      expect(html.split(new RegExp(`<${tag}[ >]`)).length, tag).toBe(html.split(`</${tag}>`).length)
    }
  })

  it('shows awkward characters as typed', () => {
    const { html } = draw(id, nasty(id))
    expect(html).toContain('&lt;&amp;&quot;')
    expect(html).not.toContain('<&')
  })

  it('leaves no gap where an optional blank is empty', () => {
    const { html } = draw(id, onlyRequired(id))
    expect(html).not.toMatch(/<(p|h1|h2|h3|strong|a)\b[^>]*>\s*<\/\1>/)
  })

  it('the mark remembers the blanks, the original photo and the exact email', () => {
    const { html, mark } = draw(id, onlyRequired(id))
    expect(mark).toMatchObject({ v: 1, id, version: t.version })
    expect(mark.html_sha256).toBe(createHash('sha256').update(html).digest('hex'))
    expect(Object.keys(mark.fields).sort()).toEqual(t.fields.map((f) => f.key).sort())
    if (t.photo) expect(mark.fields.photo.url).toBe(SAMPLES[id].photo.url)
    const again = checkFields(t, mark.fields)
    expect(fillBrandEmail({ template: t, values: again.values, photoUrl: PHOTO, studio, logoUrl }).html).toBe(html)
  })
})

describe('what a blank changes', () => {
  const lastCall = (f) => draw('last-call', { ...SAMPLES['last-call'], ...f })
  it('last call: tonight, or the day it ends', () => {
    expect(lastCall({}).html).toContain('To-<br>night.')
    expect(lastCall({ big_word: 'day' }).html).toContain('Sunday.')
  })
  it('last call: midnight in words, any other time as a time', () => {
    expect(lastCall({}).html).toContain('Until midnight')
    expect(lastCall({ ends_at: '2027-01-17T18:00' }).html).toContain('Until 18:00')
  })
  it('the end is kept as a moment, on the studio’s clock, summer and winter', () => {
    expect(lastCall({}).mark.ends_at).toBe('2027-01-17T23:59:00.000Z')
    expect(lastCall({ ends_at: '2027-07-17T23:59' }).mark.ends_at).toBe('2027-07-17T22:59:00.000Z')
    expect(draw('big-offer', SAMPLES['big-offer']).mark).toMatchObject({ ends_at: null, event_on: null })
  })
  it('the event shows its weekday, day and month, and keeps its date', () => {
    const { html, mark } = draw('event', SAMPLES.event)
    for (const s of ['>Sat<', '>16<', '>Jan<']) expect(html).toContain(s)
    expect(mark.event_on).toBe('2027-01-16')
  })
  it.each([['8', 2], ['12', 2], ['16', 4], ['20', 5]])('the %s class card has %i rows', (classes, rows) => {
    const { html } = draw('challenge', { ...SAMPLES.challenge, classes })
    expect(html.split('class="card-row"').length - 1).toBe(rows)
    expect(html).toContain(`>${classes}<`)
  })
  it('the newsletter’s two answers lead to different pages', () => {
    const same = { ...SAMPLES.monthly, answer2_link: SAMPLES.monthly.answer1_link }
    expect(checkFields(brandTemplate('monthly'), same).message).toMatch(/different/)
  })
  it('half a question and answer is refused', () => {
    expect(checkFields(brandTemplate('straight-answers'), { ...SAMPLES['straight-answers'], a3: null }).message).toMatch(/a3/)
  })
  it('a photo is drawn from its cropped copy, never the original', () => {
    const { html } = draw('big-offer', SAMPLES['big-offer'])
    expect(html).toContain(PHOTO)
    expect(html).not.toContain(SAMPLES['big-offer'].photo.url)
  })
  it('with no logo the bar holds the studio’s name', () => {
    const t = brandTemplate('come-back')
    const { values } = checkFields(t, SAMPLES['come-back'])
    const { html } = fillBrandEmail({ template: t, values, studio, logoUrl: null })
    expect(html).not.toContain('<img')
    expect(html.indexOf('North Studio')).toBeLessThan(html.indexOf('You used to train'))
  })
})
