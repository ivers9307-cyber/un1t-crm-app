// TPLLOCK.1 — the blanks of an approved template: what each may hold, and the
// sentence Claude is given when it holds something else.
//
// Words are plain text with **bold** and the offered merge tags. There is no
// HTML and no link inside them: a link belongs to a button, whose address is a
// blank of its own, so a person can see every place an email leads.

import { mergeTagProblem } from '@/lib/agent-email-blocks'
import { escapeHtml } from '@/lib/html-escape'

/** Example text left in from a template. */
export const EXAMPLE_LEFT_RE = /€\s?X+|\b00:00\b|\b20XX\b/i

/** Kinds that are facts: nothing ever fills them in but the person. */
const NEVER_STARTER = new Set(['price', 'date', 'time', 'datetime', 'photo', 'link', 'choice'])
const OWN_SITES = ['un1tdublin.com', 'un1t.online']
const FOCUS = ['top', 'centre', 'bottom']
const LINK_MAX = 1000
const ALT_MAX = 125
const MIDNIGHT = 'Write midnight as 23:59 on the day before.'
/** A site or email address typed without https://: any ending before a slash, else the common ones. */
const ADDRESS_RE = /[a-z0-9-]\.(?:[a-z]{2,}\/|(?:com|net|org|ie|uk|eu|io|co|app|online|info|biz|dev|shop|xyz|site|link|club|fit|live|ly|gl|gg|top|click)(?![a-z0-9-]))/i
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/

/** Whether the template or the organisation may offer starter wording for it. */
export const mayHaveStarter = (field) => !field.fact && !NEVER_STARTER.has(field.kind)

const isOwnSite = (host) => OWN_SITES.some((s) => host === s || host.endsWith(`.${s}`))
const isBlank = (v) => v === undefined || v === null || (typeof v === 'string' && !v.trim())
const bad = (message) => ({ problem: message })

function realDate(value) {
  const d = new Date(`${value}T00:00:00Z`)
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value
}

function checkWords(raw, field) {
  const text = field.kind === 'line'
    ? raw.replace(/\s+/g, ' ').trim()
    : raw.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  if (EXAMPLE_LEFT_RE.test(text)) return bad('still has example text in it. Put in the real detail.')
  // Mail apps turn a bare address into a link, so that counts as one too.
  if (/\]\(|https?:\/\/|\bwww\./i.test(text) || ADDRESS_RE.test(text)) return bad('cannot hold a link. A link goes on the button.')
  if (/\{\{\s*(?:[#/^]|else\b)/.test(text)) return bad('cannot hold a condition.')
  if (/\{\{\s*(?:unsubscribe_url|preference_url|booking_token)\b/.test(text)) return bad('cannot hold a link tag.')
  const tag = mergeTagProblem(text)
  if (tag) return bad(`has a problem. ${tag}`)
  // Half a tag would pair up with the other half in the next blank, and the send
  // would swallow the layout between them.
  if (/\{\{|\}\}/.test(text.replace(/\{\{[^{}]*\}\}/g, ''))) return bad('has a merge tag that is not closed.')
  const length = [...text.replace(/\*\*/g, '')].length
  if (field.max && length > field.max) return bad(`is ${length} characters; the most is ${field.max}.`)
  return { value: text }
}

function checkLink(raw, field) {
  const link = raw.trim()
  const wrong = bad('must be a full web address starting https://.')
  // A browser reads a backslash as a slash, a mail app may not: two different sites.
  if (link.length > LINK_MAX || /[\s\\\p{Cc}]/u.test(link)) return wrong
  if (/\{\{(?!booking_token\}\})/.test(link)) return bad('can hold no merge tag but {{booking_token}}.')
  let url
  try { url = new URL(link.replaceAll('{{booking_token}}', 'x')) } catch { return wrong }
  if (url.protocol !== 'https:' || url.username || url.password || !url.hostname.includes('.')) return wrong
  const own = isOwnSite(url.hostname)
  if (field.own && !own) return bad(`must be a page on ${OWN_SITES.join(' or ')}.`)
  // The token says who the person is: only our own booking form may receive it.
  if (link.includes('{{booking_token}}') && (!own || !/^[^{?#]*\?[^#]*$/.test(link))) {
    return bad('can use {{booking_token}} only after the ? of a page on our own sites.')
  }
  return { value: link, outside: own ? null : url.hostname }
}

function checkPhoto(raw) {
  if (typeof raw !== 'object' || Array.isArray(raw) || typeof raw.url !== 'string' || !/^https:\/\/[^\s{}]+$/.test(raw.url)) {
    return bad('needs { url, alt, focus }, with a url from list_email_images.')
  }
  const alt = typeof raw.alt === 'string' ? raw.alt.replace(/\s+/g, ' ').trim() : ''
  if (!alt) return bad('needs alt: describe what it shows, for people who cannot see it.')
  if (alt.includes('{{')) return bad('has a merge tag in its description. Describe the picture in plain words.')
  if ([...alt].length > ALT_MAX) return bad(`has a description over ${ALT_MAX} characters.`)
  const focus = raw.focus ?? 'centre'
  if (!FOCUS.includes(focus)) return bad(`has a focus that is not one of ${FOCUS.join(', ')}.`)
  return { value: { url: raw.url, alt, focus } }
}

function checkOne(raw, field) {
  if (field.kind === 'photo') return checkPhoto(raw)
  if (typeof raw !== 'string' && typeof raw !== 'number') return bad('must be text.')
  const text = String(raw)
  const value = text.trim()
  switch (field.kind) {
    case 'link': return checkLink(text, field)
    case 'price': return /^(€\d{1,4}(\.\d{2})?|Free)$/.test(value) ? { value } : bad('must look like €39, €39.50 or Free.')
    case 'date': return realDate(value) ? { value } : bad('must be a real date, like 2027-01-16.')
    case 'time':
      if (value === '00:00') return bad(MIDNIGHT)
      return TIME_RE.test(value) ? { value } : bad('must be a time, like 18:30.')
    case 'datetime': {
      const [day, time] = value.split('T')
      if (time === '00:00') return bad(MIDNIGHT)
      return realDate(day) && TIME_RE.test(time || '') ? { value } : bad('must be a date and time at the studio, like 2027-01-16T23:59.')
    }
    case 'choice': return field.options.includes(value) ? { value } : bad(`must be one of: ${field.options.join(', ')}.`)
    default: return checkWords(text, field)
  }
}

const sameAddress = (a, b) => new URL(a).href.replace(/\/$/, '') === new URL(b).href.replace(/\/$/, '')

/**
 * @param {{ fields: object[], together?: string[][], different?: string[][] }} template
 *   together: blanks filled both or neither. different: links that must differ.
 * @param {Record<string, unknown>} fields  what was given. A missing optional
 *   blank takes its starter wording; null or an empty one is left out.
 * @returns {{ ok: true, values: Record<string, any>, outsideLinks: string[] } | { ok: false, message: string }}
 */
export function checkFields(template, fields, { starter = {} } = {}) {
  const given = fields || {}
  const byKey = new Map(template.fields.map((f) => [f.key, f]))
  const refuse = (message) => ({ ok: false, message })
  const unknown = Object.keys(given).find((k) => !byKey.has(k))
  if (unknown !== undefined) return refuse(`This template has no blank called "${unknown}". It has: ${[...byKey.keys()].join(', ')}.`)

  // One of a set written by hand: starter wording for the rest would answer a
  // different question.
  const byHand = new Set()
  for (const set of template.together || []) {
    if (set.some((k) => given[k] !== undefined)) for (const k of set) byHand.add(k)
  }

  const values = {}
  const outside = new Set()
  for (const field of template.fields) {
    let raw = given[field.key]
    const useStarter = mayHaveStarter(field) && !byHand.has(field.key) && (raw === undefined || (field.required && isBlank(raw)))
    if (useStarter) raw = isBlank(starter[field.key]) ? field.starter : starter[field.key]
    if (isBlank(raw)) {
      if (field.required) return refuse(`${field.label} (${field.key}) is missing. Ask the person for it if you do not know it.`)
      continue
    }
    const result = checkOne(raw, field)
    if (result.problem) return refuse(`${field.label} (${field.key}) ${result.problem}`)
    values[field.key] = result.value
    if (result.outside) outside.add(result.outside)
  }
  for (const set of template.together || []) {
    const missing = set.filter((k) => !(k in values))
    if (missing.length && missing.length < set.length) {
      return refuse(`Fill in ${set.map((k) => `${byKey.get(k).label} (${k})`).join(' and ')} together, or leave them all out. Missing: ${missing.join(', ')}.`)
    }
  }
  for (const set of template.different || []) {
    const [a, b] = set.map((k) => values[k])
    if (a && b && sameAddress(a, b)) return refuse(`${set.join(' and ')} must be two different pages: answers are counted by which page was opened.`)
  }
  return { ok: true, values, outsideLinks: [...outside] }
}

/** Checked words as HTML: everything shown as typed, **bold**, line breaks. */
export function words(raw) {
  return escapeHtml(raw)
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\n/g, '<br>')
}
