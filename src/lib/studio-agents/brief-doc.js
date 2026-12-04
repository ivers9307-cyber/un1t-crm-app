// MCPAGENT.2 — the brief document.
//
// A BriefDoc is what a run stores, emails and shows on /briefs. Every fact in
// it (an item's id, title and meta lines) comes from the job kind's gather
// step. The model supplies only an order, one line of advice per item and a
// short summary, and it can only speak about an id gather returned: an
// unknown id is dropped, a repeated id counts once, and a fact the model left
// out is still listed, after the ones it ordered.
//
// The model's own words (the summary and each line of advice) never carry a
// link: anything that reads as one is removed before the doc is stored, so no
// email client and no page can turn the model's text into something to click.
// The facts are CRM data and are not touched.
//
// MCPAGENT.3 — a grouped doc. A job kind may hand buildBriefDoc an ordered
// list of groups (the sales brief: one per class). Then the order is code's
// as well: items keep the order of the facts, each under its group, and the
// model supplies only advice (matched by the exact item id) and the summary.
// A fact names its group and may carry tags (short labels shown as chips).
// One person in two groups is two facts with two ids, so advice written for
// one never shows under the other.
//
// SALESBRIEF.2 — a laid-out doc. A grouped kind may also hand over a layout:
// a headline (the opening of the email's subject), a row of stats (a number
// and a label each), and sections (a heading over a run of groups; a group
// names its section by `section_id`). A group may carry its own stats and
// lines, and a fact may carry alerts (chips shown apart from its tags) and the
// contact it is about (so a page can link the name to the contact). All of it
// is code's: the model still supplies advice and the summary only.
//
//   Fact:        { id: string, title: string, meta: string[],
//                  group_id?: string, tags?: string[],        (grouped docs)
//                  alerts?: string[], contact_id?: string }
//   Group:       { id: string, title: string, note?: string,
//                  section_id?: string, stats?: Stat[], lines?: string[] }
//   Stat:        { value: number, label: string }
//   Layout:      { headline?: string, stats?: Stat[], sections?: [{ id, title, sub? }], report?: boolean }
//   ModelResult: { summary: string, items: [{ id: string, advice: string }] }
//   BriefDoc:    { kind, title, local_date, studio_name, agent_name,
//                  plain: boolean, empty: boolean, summary: string|null,
//                  groups: Group[],                           ([] when ungrouped)
//                  headline?: string|null, stats?: Stat[], sections?: [{ id, title, sub? }],   (with a layout)
//                  items: [{ id, group_id: string|null, title, tags: string[],
//                            meta: string[], advice: string|null,
//                            alerts?: string[], contact_id?: string }] }

//
// BIZBRIEF.1 — a report doc. A kind whose layout says `report: true` hands
// over groups of numbers and lines and no people (the weekly business brief).
// Such a doc is never empty and never "the plain list": it has nothing to
// flag and no suggestions to lose, so `empty` and `plain` are both false and
// it carries `report: true`. Its summary is the model's when there is one.

import { z } from 'zod'

export const BRIEF_SUMMARY_MAX = 400
export const BRIEF_ADVICE_MAX = 240
export const BRIEF_ITEMS_MAX = 50
export const BRIEF_TAGS_MAX = 6
export const BRIEF_STATS_MAX = 4
export const BRIEF_LINES_MAX = 6
export const BRIEF_SECTIONS_MAX = 6

// The input of the model's final submit_result tool.
export const briefResultSchema = z.object({
  summary: z.string().max(BRIEF_SUMMARY_MAX),
  items: z
    .array(
      z.object({
        id: z.string().min(1),
        advice: z.string().max(BRIEF_ADVICE_MAX),
      }),
    )
    .max(BRIEF_ITEMS_MAX),
})

// Line breaks and tabs become a space; every other control character, and the
// invisible characters that reorder text, are removed.
const LINE_BREAKS = /[\t\n\v\f\r\u0085\u2028\u2029]+/g
// The soft hyphen and the zero-width characters go too: placed inside an
// address they hide it from the link pattern below while a mail client still
// reads it as one.
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u00ad\u034f\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g

// Anything a mail client would turn into a link: a scheme and two slashes
// (http, https and any other), a `www.` address, a `mailto:`, an email
// address, or a bare host name (words joined by dots ending in two or more
// letters, with any path). It runs to the next space. "e.g.", "p.m." and
// "3.5" are not host names by this rule.
const LINKS = /(?:\b[a-z][a-z0-9+.-]*:\/\/\S*|\bwww\.\S*|\bmailto:\S*|\S+@\S+\.\S+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b(?:[/?#]\S*)?)/gi
// Sentence punctuation that ended the link's run of characters is the
// sentence's, not the link's.
const CLOSING_PUNCTUATION = /[.,;:!?)\]]+$/

/** `text` without its links, or `text` itself when it has none. */
function withoutLinks(text) {
  let removed = false
  const out = text.replace(LINKS, (link) => {
    removed = true
    return CLOSING_PUNCTUATION.exec(link)?.[0] ?? ''
  })
  // The gap a link left: no space before the punctuation that followed it.
  return removed ? out.replace(/ +([.,;:!?)\]])/g, '$1') : text
}

function cleanModelText(value) {
  if (typeof value !== 'string') return null
  const text = withoutLinks(value
    .replace(LINE_BREAKS, ' ')
    .replace(CONTROL_CHARACTERS, ''))
    .replace(/ {2,}/g, ' ')
    .trim()
  return text || null
}

// A label from code (a tag, a group's note): one line, no control characters.
// It is CRM data, so nothing else is taken out of it.
function cleanLabel(value) {
  if (typeof value !== 'string') return null
  const text = value
    .replace(LINE_BREAKS, ' ')
    .replace(CONTROL_CHARACTERS, '')
    .replace(/ {2,}/g, ' ')
    .trim()
  return text || null
}

function cleanTags(tags) {
  if (!Array.isArray(tags)) return []
  const out = []
  for (const tag of tags) {
    const label = cleanLabel(tag)
    if (label) out.push(label)
    if (out.length === BRIEF_TAGS_MAX) break
  }
  return out
}

// Stats as the doc stores them: a whole number of zero or more and a label.
function cleanStats(stats) {
  if (!Array.isArray(stats)) return []
  const out = []
  for (const stat of stats) {
    const label = cleanLabel(stat?.label)
    if (!label || !Number.isInteger(stat.value) || stat.value < 0) continue
    out.push({ value: stat.value, label })
    if (out.length === BRIEF_STATS_MAX) break
  }
  return out
}

function cleanLines(lines) {
  if (!Array.isArray(lines)) return []
  const out = []
  for (const line of lines) {
    const label = cleanLabel(line)
    if (label) out.push(label)
    if (out.length === BRIEF_LINES_MAX) break
  }
  return out
}

function cleanSections(sections) {
  if (!Array.isArray(sections)) return []
  const out = []
  const seen = new Set()
  for (const section of sections) {
    if (!section || typeof section !== 'object' || typeof section.id !== 'string' || !section.id || seen.has(section.id)) continue
    seen.add(section.id)
    const entry = { id: section.id, title: cleanLabel(section.title) ?? '' }
    const sub = cleanLabel(section.sub)
    if (sub) entry.sub = sub
    out.push(entry)
    if (out.length === BRIEF_SECTIONS_MAX) break
  }
  return out
}

const CONTACT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// The groups as the doc stores them: id, title and, when there are any, a
// note, a section, stats and lines.
// A group without an id and the second of a repeated id are left out.
function cleanGroups(groups) {
  const out = []
  const seen = new Set()
  for (const group of groups) {
    if (!group || typeof group !== 'object' || typeof group.id !== 'string' || !group.id || seen.has(group.id)) continue
    seen.add(group.id)
    const entry = { id: group.id, title: typeof group.title === 'string' ? group.title : '' }
    const note = cleanLabel(group.note)
    if (note) entry.note = note
    if (typeof group.section_id === 'string' && group.section_id) entry.section_id = group.section_id
    const stats = cleanStats(group.stats)
    if (stats.length > 0) entry.stats = stats
    const lines = cleanLines(group.lines)
    if (lines.length > 0) entry.lines = lines
    out.push(entry)
  }
  return out
}

// `grouped` keeps the fact's group and tags; an ungrouped doc carries neither.
function itemFromFact(fact, advice, grouped = false) {
  return {
    id: fact.id,
    group_id: grouped ? fact.group_id : null,
    title: fact.title,
    tags: grouped ? cleanTags(fact.tags) : [],
    meta: Array.isArray(fact.meta) ? [...fact.meta] : [],
    advice,
    // SALESBRIEF.2 — only on an item that has them: a brief without is stored as it always was.
    ...(grouped && cleanTags(fact.alerts).length > 0 ? { alerts: cleanTags(fact.alerts) } : {}),
    ...(grouped && typeof fact.contact_id === 'string' && CONTACT_ID.test(fact.contact_id) ? { contact_id: fact.contact_id } : {}),
  }
}

// A grouped doc: the facts in their own order, each once, each in a known
// group. The model's entries are read for advice only, by exact id; an id no
// fact has and a repeat of an id are ignored.
function groupedItems(list, groups, modelItems) {
  const groupIds = new Set(groups.map((group) => group.id))
  const adviceById = new Map()
  for (const entry of modelItems || []) {
    if (!adviceById.has(entry.id)) adviceById.set(entry.id, cleanModelText(entry.advice))
  }
  const seen = new Set()
  const items = []
  for (const fact of list) {
    if (!fact || typeof fact.id !== 'string' || seen.has(fact.id) || !groupIds.has(fact.group_id)) continue
    seen.add(fact.id)
    items.push(itemFromFact(fact, adviceById.get(fact.id) ?? null, true))
  }
  return items
}

/**
 * @param {object} args
 * @param {{ key: string, title: (ctx: { studio: { id: string, name: string }, localDate: string }) => string }} args.kind
 * @param {{ id: string, name: string }} args.studio
 * @param {{ name: string }} args.agent
 * @param {string} args.localDate 'YYYY-MM-DD' on the studio's clock
 * @param {{ id: string, title: string, meta: string[], group_id?: string, tags?: string[] }[]} args.facts what gather returned, in its order
 * @param {{ id: string, title: string, note?: string }[] | null} [args.groups] the groups in display order.
 *        When given, every fact names one by `group_id` (a fact that names none of them is dropped),
 *        items keep the facts' order and the model gives advice only. Without it the doc is ungrouped.
 * @param {{ headline?: string, stats?: { value: number, label: string }[], sections?: { id: string, title: string, sub?: string }[] } | null} [args.layout]
 *        a grouped doc's headline, stats and sections (SALESBRIEF.2); ignored without `groups`
 * @param {{ summary: string, items: { id: string, advice: string }[] } | null} args.modelResult
 *        null (or anything that does not match briefResultSchema) builds the plain doc
 */
export function buildBriefDoc({ kind, studio, agent, localDate, facts, groups = null, layout = null, modelResult }) {
  const list = Array.isArray(facts) ? facts : []
  const head = {
    kind: kind.key,
    title: kind.title({ studio, localDate }),
    local_date: localDate,
    studio_name: studio.name,
    agent_name: agent.name,
  }

  const parsed = modelResult == null ? null : briefResultSchema.safeParse(modelResult)
  const plain = !parsed || !parsed.success

  if (Array.isArray(groups)) {
    const docGroups = cleanGroups(groups)
    const items = groupedItems(list, docGroups, plain ? null : parsed.data.items)
    const report = layout?.report === true
    return {
      ...head,
      empty: report ? false : items.length === 0,
      plain: report ? false : plain,
      ...(report ? { report: true } : {}),
      summary: plain ? null : cleanModelText(parsed.data.summary),
      groups: docGroups,
      items,
      // SALESBRIEF.2 — only a kind that hands over a layout stores one.
      ...(layout && typeof layout === 'object'
        ? { headline: cleanLabel(layout.headline), stats: cleanStats(layout.stats), sections: cleanSections(layout.sections) }
        : {}),
    }
  }

  const base = { ...head, empty: list.length === 0 }
  if (plain) {
    return {
      ...base,
      plain: true,
      summary: null,
      groups: [],
      items: list.map((fact) => itemFromFact(fact, null)),
    }
  }

  const factById = new Map()
  for (const fact of list) {
    if (!factById.has(fact.id)) factById.set(fact.id, fact)
  }

  const used = new Set()
  const items = []
  for (const entry of parsed.data.items) {
    const fact = factById.get(entry.id)
    if (!fact || used.has(entry.id)) continue
    used.add(entry.id)
    items.push(itemFromFact(fact, cleanModelText(entry.advice)))
  }
  for (const fact of list) {
    if (used.has(fact.id)) continue
    used.add(fact.id)
    items.push(itemFromFact(fact, null))
  }

  return {
    ...base,
    plain: false,
    summary: cleanModelText(parsed.data.summary),
    groups: [],
    items,
  }
}
