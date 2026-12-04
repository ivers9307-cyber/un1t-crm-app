// MCPAGENT.4 — a brief's words and its display rules, once, for the email
// (src/lib/studio-agents/brief-email.js), the web page
// (src/components/briefs/BriefView.jsx) and the phone screen
// (mobile/app/(staff)/briefs/[id].jsx).
//
// Pure and import-free: the phone bundles this file. The copy constants,
// formatBriefDate and isBriefNotesGroup moved here from brief-email.js, which
// re-exports them. briefSections turns a BriefDoc into what a renderer shows,
// in order, so no renderer decides anything: grouped or not, plain, empty,
// partly read (a notes group), an item whose group is missing.

export const BRIEF_PLAIN_NOTICE = "Today's brief is the plain list: the suggestions could not be prepared."
export const BRIEF_EMPTY_BODY = 'Nobody to flag today.'
/** Under a group that has no items. */
export const BRIEF_GROUP_EMPTY = 'Nobody to flag'
/** SALESBRIEF.2 — opens the one line that names every group of a section with nobody under it. */
export const BRIEF_QUIET_STEM = 'Nobody to flag: '
/** On top of an empty grouped brief, above its groups. */
export const BRIEF_GROUPED_EMPTY_BODY = "Nobody to flag in today's classes."
/** On top of an empty grouped brief that also carries a notes group: part of the CRM was not read. */
export const BRIEF_GROUPED_EMPTY_PARTIAL_BODY = 'Nobody to flag from what could be read today.'
export const BRIEF_FOOTER_LIST = "Sent to the people on this brief's list."
export const BRIEF_BUTTON_LABEL = 'Open in the CRM'
/** The label on the grey panel that holds the agent's summary. */
export const BRIEF_SUMMARY_LABEL = 'Summary'
/** The label on the grey panel under an item that holds the agent's advice. */
export const BRIEF_ADVICE_LABEL = 'Suggested approach'
/** Followed by a space and the agent's name. */
export const BRIEF_PREPARED_BY = 'Prepared by'

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/**
 * 'YYYY-MM-DD' as "Wednesday 2 December" (with `year`, "Wednesday 2 December
 * 2026"). The date is the studio's own calendar day already, so it is read
 * from the string and never moved through a timezone. A string that is not a
 * real date is handed back unchanged.
 */
export function formatBriefDate(localDate, { year = false } = {}) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(localDate ?? ''))
  if (!match) return String(localDate ?? '')
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const date = new Date(Date.UTC(y, m - 1, d))
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return String(localDate)
  const text = `${WEEKDAYS[date.getUTCDay()]} ${d} ${MONTHS[m - 1]}`
  return year ? `${text} ${y}` : text
}

const oneLine = (value) => String(value == null ? '' : value).replace(/\s+/g, ' ').trim()
const text = (value) => (typeof value === 'string' ? value : '')

/**
 * A notes group: a group the kind added to say something about the brief
 * itself (an id beginning with `_`, a note, nobody under it). It shows its
 * heading and its note, never "Nobody to flag": it is not a class.
 *
 * @param {{ id?: unknown, note?: unknown }} group
 * @param {number} itemCount how many items sit under it
 */
export function isBriefNotesGroup(group, itemCount = 0) {
  return itemCount === 0 && typeof group?.id === 'string' && group.id.startsWith('_') && Boolean(oneLine(group.note))
}

// An item as a renderer shows it: only the strings that have something in them.
function shownItem(item) {
  const advice = text(item.advice).trim()
  return {
    id: typeof item.id === 'string' ? item.id : null,
    group_id: typeof item.group_id === 'string' ? item.group_id : null,
    title: text(item.title),
    tags: (Array.isArray(item.tags) ? item.tags : []).filter((tag) => text(tag).trim()),
    meta: (Array.isArray(item.meta) ? item.meta : []).filter((line) => text(line).trim()),
    advice: advice || null,
  }
}

/**
 * What a renderer shows for a brief, top to bottom: `notice`, `summary`,
 * `emptyBody`, each of `groups` (heading, `emptyLine` or its items, then its
 * note), then `loose`. A null is left out.
 *
 * - `notice`: the plain-list notice, for a plain brief that has something in it.
 * - `summary`: the agent's summary; never on a plain or an empty brief.
 * - `emptyBody`: the one line an empty brief opens with. An empty brief shows
 *   no items, whatever is stored.
 * - `groups`: every group on the brief, in order. `emptyLine` is "Nobody to
 *   flag" for a class with nobody under it and null for a notes group.
 * - `loose`: the items of a brief with no groups, or the items whose group is
 *   not on the brief (shown after the groups).
 *
 * Anything that cannot be read is left out; nothing here throws.
 *
 * @param {object | null | undefined} brief a BriefDoc (src/lib/studio-agents/brief-doc.js)
 * @returns {{
 *   notice: string | null,
 *   summary: string | null,
 *   emptyBody: string | null,
 *   groups: Array<{ id: string, title: string, note: string | null, items: object[], isNotes: boolean, emptyLine: string | null,
 *     section_id: string | null, stats: Array<{ value: number, label: string }>, lines: string[] }>,
 *   loose: object[],
 *   headline: string | null,
 *   stats: Array<{ value: number, label: string }>,
 *   sections: Array<{ id: string | null, title: string, sub: string | null, groups: object[], quietLine: string | null }>,
 * }}
 * `sections` (SALESBRIEF.2) is `groups` laid out for a renderer: see sectionsOf.
 */
export function briefSections(brief) {
  const doc = brief && typeof brief === 'object' ? brief : {}
  const empty = Boolean(doc.empty)
  const plain = Boolean(doc.plain)
  const stored = (Array.isArray(doc.groups) ? doc.groups : []).filter((group) => group && typeof group === 'object' && typeof group.id === 'string')
  const items = empty ? [] : (Array.isArray(doc.items) ? doc.items : []).filter((item) => item && typeof item === 'object').map(shownItem)

  const groups = stored.map((group) => {
    const own = items.filter((item) => item.group_id === group.id)
    const isNotes = isBriefNotesGroup(group, own.length)
    return {
      id: group.id,
      title: text(group.title),
      note: text(group.note).trim() || null,
      items: own,
      isNotes,
      emptyLine: own.length === 0 && !isNotes && !isReportGroup(group) ? BRIEF_GROUP_EMPTY : null,
    }
  })
  const known = new Set(groups.map((group) => group.id))
  const loose = groups.length === 0 ? items : items.filter((item) => !known.has(item.group_id))

  let emptyBody = null
  if (empty) {
    emptyBody = groups.length === 0 ? BRIEF_EMPTY_BODY
      : groups.some((group) => group.isNotes) ? BRIEF_GROUPED_EMPTY_PARTIAL_BODY : BRIEF_GROUPED_EMPTY_BODY
  }

  return {
    notice: !empty && plain ? BRIEF_PLAIN_NOTICE : null,
    summary: !empty && !plain ? text(doc.summary).trim() || null : null,
    emptyBody,
    groups,
    loose,
    headline: text(doc.headline).trim() || null,
    stats: shownStats(doc.stats),
    sections: sectionsOf(doc.sections, stored, groups, empty ? [] : (Array.isArray(doc.items) ? doc.items : [])),
  }
}

const shownLines = (lines) => (Array.isArray(lines) ? lines : []).filter((line) => text(line).trim())
// A group that reports numbers or lines is not a class: it is never "Nobody to flag".
const isReportGroup = (group) => shownStats(group?.stats).length > 0 || shownLines(group?.lines).length > 0

// A stat a renderer shows: a whole number of zero or more beside a label.
function shownStats(stats) {
  return (Array.isArray(stats) ? stats : [])
    .filter((stat) => stat && typeof stat === 'object' && Number.isInteger(stat.value) && stat.value >= 0 && text(stat.label).trim())
    .map((stat) => ({ value: stat.value, label: stat.label }))
}

/**
 * SALESBRIEF.2 — the groups laid out in sections, in the brief's own order of
 * sections; a group that names no section on the brief goes in a last,
 * untitled one. A brief with no sections is one untitled section holding
 * every group, each shown as it always was.
 *
 * A group here is `groups`' own entry plus `stats` and `lines`, and each of
 * its items also carries `alerts` (chips shown apart from the tags) and
 * `contact_id` (or null). In a TITLED section, `groups` are the ones with
 * something to show and `quietLine` names the rest in one line ("Nobody to
 * flag: 06:00 HAUL, 07:00 HAUL"), so a quiet day is not a column of empty
 * headings.
 */
function sectionsOf(storedSections, storedGroups, groups, storedItems) {
  const defs = (Array.isArray(storedSections) ? storedSections : [])
    .filter((section) => section && typeof section === 'object' && typeof section.id === 'string')
  const known = new Set(defs.map((section) => section.id))
  const extras = new Map()
  for (const item of storedItems) {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string') continue
    extras.set(item.id, {
      alerts: (Array.isArray(item.alerts) ? item.alerts : []).filter((tag) => text(tag).trim()),
      contact_id: text(item.contact_id).trim() || null,
    })
  }
  const full = groups.map((group, index) => ({
    ...group,
    section_id: typeof storedGroups[index].section_id === 'string' ? storedGroups[index].section_id : null,
    stats: shownStats(storedGroups[index].stats),
    lines: shownLines(storedGroups[index].lines),
    items: group.items.map((item) => ({ ...item, ...(extras.get(item.id) ?? { alerts: [], contact_id: null }) })),
  }))

  const lay = (id, title, sub, own, fold) => {
    const quiet = fold ? own.filter((group) => group.emptyLine) : []
    return {
      id,
      title,
      sub,
      groups: fold ? own.filter((group) => !group.emptyLine) : own,
      quietLine: quiet.length > 0 ? `${BRIEF_QUIET_STEM}${quiet.map((group) => group.title).filter(Boolean).join(', ')}` : null,
    }
  }
  const out = defs.map((section) => lay(
    section.id, text(section.title), text(section.sub).trim() || null,
    full.filter((group) => group.section_id === section.id), true,
  ))
  const rest = full.filter((group) => !known.has(group.section_id))
  if (rest.length > 0) out.push(lay(null, '', null, rest, false))
  return out.filter((section) => section.groups.length > 0 || section.quietLine)
}

/** The button that hands a report brief to WhatsApp. */
export const BRIEF_SHARE_LABEL = 'Share to WhatsApp'
/** Beside the button: what the shared text holds. */
export const BRIEF_SHARE_HINT = 'Numbers only, no names. You choose the chat.'
/** The button that copies the same text. */
export const BRIEF_COPY_LABEL = 'Copy text'

// WhatsApp reads *text* as bold. A star inside the words would end it early.
const bold = (value) => `*${oneLine(value).replace(/\*/g, '')}*`

/**
 * BRIEFSHARE.1 — a report brief as a WhatsApp message a person can send to a
 * chat of their choosing: the title, the studio and date, the headline, the
 * summary, then each heading with its lines. Null for any brief that is not a
 * report (`report: true`, numbers under headings and no people): a brief that
 * names customers is never offered for sharing, so a renderer shows the
 * button only when this answers a string.
 *
 * The tiles are left out: each repeats a line under a heading. Built only from
 * briefSections, so the text can say nothing the page does not show.
 *
 * @param {object | null | undefined} brief a BriefDoc
 * @returns {string | null}
 */
export function briefShareText(brief) {
  const doc = brief && typeof brief === 'object' ? brief : {}
  if (doc.report !== true) return null
  const { headline, summary, sections } = briefSections(doc)

  const blocks = []
  const where = [oneLine(doc.studio_name), formatBriefDate(doc.local_date, { year: true })].filter(Boolean).join(' · ')
  blocks.push([oneLine(doc.title) ? bold(doc.title) : null, where || null].filter(Boolean).join('\n'))
  if (headline) blocks.push(oneLine(headline))
  if (summary) blocks.push(oneLine(summary))
  for (const section of sections) {
    if (oneLine(section.title)) blocks.push(bold(section.title))
    for (const group of section.groups) {
      const lines = [...group.lines.map(oneLine), group.note ? oneLine(group.note) : null].filter(Boolean)
      if (lines.length === 0) continue
      blocks.push([oneLine(group.title) ? bold(group.title) : null, ...lines].filter(Boolean).join('\n'))
    }
  }
  const out = blocks.filter(Boolean).join('\n\n')
  return out || null
}

/**
 * WhatsApp's own share link for a message with no recipient: it opens
 * WhatsApp (the app on a phone, WhatsApp Web or the desktop app on a
 * computer) on its chat picker with the text typed in. Nothing is sent until
 * the person picks a chat and presses send.
 * @param {string} message
 * @returns {string}
 */
export function whatsappShareUrl(message) {
  return `https://wa.me/?text=${encodeURIComponent(String(message ?? ''))}`
}
