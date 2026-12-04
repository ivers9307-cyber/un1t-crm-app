// BIZBRIEF.1 — the weekly business brief: how one studio's member base,
// pauses, late payments and activity moved over the last seven complete days
// against the seven before. Meant for a Monday (the job's own days and time
// are the owner's choice): then it is Monday to Sunday against the week
// before.
//
// It is a REPORT: numbers under headings, no people. Every number and every
// line here is code's, built from one answer of get_business_metrics; the
// model writes only the short summary on top, from these same lines. There is
// no name, no contact detail and no money anywhere in it (Richard, 2 Dec
// 2026: quantities and whether each is up or down, no names, no revenue).
//
// UNKNOWN IS NEVER ZERO. A number that could not be read has no line and no
// tile, and the brief says so in a notes group; a figure with nothing to
// compare it with yet says "no figure for last week yet".

import { BUSINESS_METRICS_PERMISSION } from '@/lib/agent-tools/get-business-metrics.js'
import { defineJobKind, GatherError } from './define-job-kind.js'

const TOOL = 'get_business_metrics'

export const WEEK_SECTION_ID = 'week'
export const MEMBERS_GROUP_ID = '_members'
export const PAUSES_GROUP_ID = '_pauses'
export const PAYMENTS_GROUP_ID = '_payments'
export const STUDIO_GROUP_ID = '_studio'

export const BUSINESS_UNKNOWN_GROUP = Object.freeze({
  id: '_notes',
  title: 'Not everything could be read today',
  note: 'Some numbers are missing because part of the CRM could not be read. A missing number is unknown, not zero.',
})

const NO_COMPARISON = 'no figure for last week yet'

const whole = (value) => (Number.isInteger(value) && value >= 0 ? value : null)
const num = (n) => n.toLocaleString('en-IE')

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** 'YYYY-MM-DD' as "Mon 30 Nov"; anything else is handed back as text. */
export function shortDay(localDate) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(localDate ?? ''))
  if (!match) return String(localDate ?? '')
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
  return `${DAYS[date.getUTCDay()]} ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`
}

/** "up 3", "down 2" or "no change", or null when either side is unknown. */
export function direction(now, before) {
  if (whole(now) === null || whole(before) === null) return null
  if (now === before) return 'no change'
  return now > before ? `up ${num(now - before)}` : `down ${num(before - now)}`
}

// A count as it stands now against a week ago: "183, up 3 on last week (180)".
function standingLine(label, pair) {
  const now = whole(pair?.now)
  if (now === null) return null
  const before = whole(pair?.last_week)
  if (before === null) return `${label}: ${num(now)} (${NO_COMPARISON})`
  const moved = direction(now, before)
  return moved === 'no change'
    ? `${label}: ${num(now)}, no change on last week`
    : `${label}: ${num(now)}, ${moved} on last week (${num(before)})`
}

// Events in each week: "Joined: 6 (4 the week before)".
function flowLine(label, pair) {
  const now = whole(pair?.this_week)
  if (now === null) return null
  const before = whole(pair?.last_week)
  return before === null ? `${label}: ${num(now)}` : `${label}: ${num(now)} (${num(before)} the week before)`
}

// A tile: the number, and in its label whether it is up or down on last week.
function tile(label, pair) {
  const now = whole(pair?.now ?? pair?.this_week)
  if (now === null) return null
  const moved = direction(now, pair?.last_week)
  return { value: now, label: moved ? `${label}, ${moved}` : label }
}

function netLine(joined, cancelled) {
  const j = whole(joined?.this_week)
  const c = whole(cancelled?.this_week)
  if (j === null || c === null) return null
  const net = j - c
  const moved = net === 0 ? 'no change' : net > 0 ? `up ${num(net)}` : `down ${num(-net)}`
  return `Net this week: ${moved} (${num(j)} joined, ${num(c)} cancelled)`
}

function trendLine(trend) {
  const points = (Array.isArray(trend) ? trend : []).map((point) => whole(point?.active))
  // A trend needs every point: a gap would read as a week that did not happen.
  if (points.length < 2 || points.some((value) => value === null)) return null
  return `Active members, last ${points.length} weeks: ${points.map(num).join(', ')}`
}

function allInLine(members) {
  const parts = [members?.active?.now, members?.paused?.now, members?.behind?.now].map(whole)
  if (parts.some((value) => value === null)) return null
  return `On a membership in all: ${num(parts[0] + parts[1] + parts[2])} (active, paused and behind on payment)`
}

const group = (id, title, lines, stats = []) => {
  const shownLines = lines.filter(Boolean)
  const shownStats = stats.filter(Boolean)
  if (shownLines.length === 0 && shownStats.length === 0) return null
  return { id, section_id: WEEK_SECTION_ID, title, lines: shownLines, ...(shownStats.length > 0 ? { stats: shownStats } : {}) }
}

export default defineJobKind({
  key: 'business_brief',
  label: 'Weekly business brief',
  description: 'How the studio moved week over week: active members, who joined and cancelled, pauses, members behind on payment, class visits, trials and new contacts. Numbers only.',
  instructions: 'You are given one studio\'s business numbers for the last seven days, as lines under headings. Each '
    + 'line compares this week with the week before. Write a summary of at most three short plain sentences saying '
    + 'what changed most, biggest change first, using the numbers exactly as the lines give them. '
    + 'Say only what the lines say. Never a cause, a guess at why, a forecast, a target, advice, a price or money, '
    + 'or a person\'s name. A line that says there is no figure for last week yet is not a change: do not call it '
    + 'up or down. If nothing changed, say so in one sentence. Submit an empty list of items.',
  tools: [TOOL],
  // The numbers are the Business dashboard's, so the brief is read by, listed
  // for and sent to only people who hold that dashboard at the studio.
  readerPermission: BUSINESS_METRICS_PERMISSION,
  title: () => 'Weekly business brief',
  gather: async ({ call, today }) => {
    const result = await call(TOOL, {})
    if (!result?.ok) throw new GatherError(result?.code || 'tool_failed', `${TOOL}: ${result?.message || 'no answer'}`)
    const data = result.data
    const members = data?.members
    const activity = data?.activity
    // A missing block is a failed gather, never a quiet week read out as nothing.
    if (!members || typeof members !== 'object' || !activity || typeof activity !== 'object') {
      throw new GatherError('bad_tool_result', `${TOOL} answered without its numbers`)
    }
    if (data.date !== today) {
      throw new GatherError('wrong_day', `${TOOL} answered for ${data.date || 'no date'}, and this brief is for ${today}`)
    }

    const groups = [
      group(MEMBERS_GROUP_ID, 'Members', [
        standingLine('Active members', members.active),
        netLine(members.joined, members.cancelled),
        trendLine(members.trend),
        allInLine(members),
        standingLine('Class pack holders', members.pack_holders),
      ], [
        tile('joined this week', { this_week: members.joined?.this_week, last_week: members.joined?.last_week }),
        tile('cancelled this week', { this_week: members.cancelled?.this_week, last_week: members.cancelled?.last_week }),
      ]),
      group(PAUSES_GROUP_ID, 'Pauses', [
        standingLine('Paused now', members.paused),
        flowLine('Pauses started this week', members.pauses_started),
        flowLine('Back from a pause this week', members.pauses_ended),
      ]),
      group(PAYMENTS_GROUP_ID, 'Behind on payment', [
        standingLine('Behind on payment now', members.behind),
        flowLine('Fell behind this week', members.newly_behind),
        flowLine('Cleared this week', members.cleared),
      ]),
      group(STUDIO_GROUP_ID, 'In the studio', [
        flowLine('Class visits', activity.class_visits),
        flowLine('Classes run', activity.classes_run),
        flowLine('Trials bought on the website', activity.trials_bought),
        flowLine('New contacts', activity.new_contacts),
      ]),
    ].filter(Boolean)

    const readsFailed = Array.isArray(data.unknown_reads) && data.unknown_reads.length > 0
    // Nothing at all could be read: that is a failed brief, not an empty one.
    if (groups.length === 0) throw new GatherError('nothing_read', `${TOOL} answered with no number that could be read`)
    // Which readers failed is internal: the brief says only that something was unreadable.
    if (readsFailed) groups.push({ ...BUSINESS_UNKNOWN_GROUP })

    const active = whole(members.active?.now)
    const moved = direction(active, members.active?.last_week)
    const from = data.this_week?.from
    const to = data.this_week?.to
    const layout = {
      // A report: it has no people, and is never "nobody to flag" (../brief-doc.js).
      report: true,
      // Counts only: a subject line never carries a name.
      headline: active === null ? null : `${num(active)} active members${moved ? `, ${moved}` : ''}`,
      stats: [
        tile('active members', members.active),
        tile('paused', members.paused),
        tile('behind on payment', members.behind),
        tile('class visits this week', activity.class_visits),
      ].filter(Boolean),
      sections: [{
        id: WEEK_SECTION_ID,
        title: from && to ? `Week of ${shortDay(from)} to ${shortDay(to)}` : 'This week',
        sub: 'Each number against the week before.',
      }],
    }

    return { facts: [], groups, layout }
  },
})
