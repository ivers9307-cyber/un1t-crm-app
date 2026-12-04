// MCPAGENT.2 — `todays_classes`: the trivial kind piece 2 ships, for the
// tests and the Test Studio walk-through. Today's timetable at the agent's
// studio, one item per class. Piece 3 adds the morning sales brief.

import { timeLabelIn } from '@/lib/location-time'
import { defineJobKind, GatherError } from './define-job-kind.js'

/** `"<booked> booked of <capacity>"`; a class with no capacity on record has no "of". */
function bookedLine(c) {
  const booked = Number(c.booked) || 0
  const capacity = Number(c.capacity)
  return Number.isFinite(capacity) && capacity > 0 ? `${booked} booked of ${capacity}` : `${booked} booked`
}

export default defineJobKind({
  key: 'todays_classes',
  label: "Today's classes (test)",
  description: "A test brief: today's classes at the studio and how many are booked on each.",
  instructions: 'You are given today\'s classes at one studio, each with an id, its start time and name, and how many '
    + 'people are booked. Put the classes that most need attention first: a class that is nearly full, or one with '
    + 'very few booked. For a class worth a remark, give one short, practical line of advice; leave the advice empty '
    + 'for the others. Write a summary of the day in one or two sentences. Use only the classes you were given.',
  tools: ['get_classes'],
  title: ({ studio }) => `Today's classes at ${studio.name}`,
  gather: async ({ call, today, zone }) => {
    const result = await call('get_classes', { start: today, end: today })
    if (!result?.ok) throw new GatherError(result?.code || 'tool_failed', `get_classes: ${result?.message || 'no answer'}`)
    const classes = result.data?.classes
    // A missing list is a failed gather, never a quiet day read out as "no classes".
    if (!Array.isArray(classes)) throw new GatherError('bad_tool_result', 'get_classes answered without a class list')
    // get_classes answers in start order; the Facts keep it.
    return classes.map((c) => ({
      id: String(c.id),
      title: [timeLabelIn(c.starts_at, zone), c.name || 'Class'].filter(Boolean).join(' '),
      meta: [bookedLine(c)],
    }))
  },
})
