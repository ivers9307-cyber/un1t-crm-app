// MCPAGENT.4 — the push that says a brief is ready.
//
// Sent by the run-agent-jobs cron AFTER it has stamped the run, and only when
// the delivery step ran and the stamp is a status the Briefs page serves
// (BRIEF_VISIBLE_STATUSES): the tap must open a brief. A run stamped `failed`
// (every email failed, or the delivery threw) pushes nothing; its
// delivery-only retry pushes when it ends in a visible status. Once per run:
// the claim key is `brief_ready:<run id>` (push_event_sends, through
// sendPushOnce), so no second attempt of the same run pushes anybody twice.
//
// WHO: the job's list, judged at send time exactly as the email's (assigned at
// the studio, active, not a tombstone or service account, holding Contacts
// there: recipients.js), without the email-address filter. Then sendPush's own
// gates apply, judged AT this studio: the master push switch and the personal
// `notify_brief_ready` switch.
//
// WHAT: the brief's title and counts. Never an item's title, tag, meta line or
// advice, and never the summary: a brief names customers and a lock screen is
// not private. Everything a push shows is built here, from numbers.
//
// WHEN: as soon as the brief is ready, at any hour. This deliberately does not
// check staff push hours (src/lib/staff-push-hours.js, the second exception):
// an admin set the job's time and its list, and each person can switch the
// notification off (Richard, 1 Dec 2026).
//
// Never throws. A failure is logged and counted as nothing pushed; it must
// never fail a brief that was stored and emailed.

import { logError } from '@/lib/log'
import { sendPushOnce } from '@/lib/push-dedup'
import { isBriefNotesGroup } from '@shared/brief-view'
import { qualifyingRecipientIds } from './recipients'

/** The bare category: sendPush adds `notify_` itself. */
export const BRIEF_READY_PUSH_CATEGORY = 'brief_ready'
/** data.type, read by mobile/lib/notification-nav.js. */
export const BRIEF_READY_PUSH_TYPE = 'brief_ready'

const MODULE = 'studio-agents/brief-push'
const NOTHING = Object.freeze({ pushed: 0, skipped: 0 })
const FALLBACK_TITLE = 'Brief ready'

const oneLine = (value) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '')
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`

// The sentence after the studio's name, from counts alone.
function countsLine(doc) {
  const items = Array.isArray(doc?.items) ? doc.items : []
  const groups = Array.isArray(doc?.groups) ? doc.groups : []
  // BIZBRIEF.1 — a report has no people to count: its own headline (counts
  // only, never a name), else that it is ready.
  if (doc?.report === true) {
    const headline = oneLine(doc.headline)
    return headline ? `${headline}.` : 'ready to read.'
  }
  if (doc?.empty === true || items.length === 0) {
    // A notes group says part of the CRM could not be read: "nobody" is then
    // true only of what was read (the page says the same: briefSections).
    return groups.some((group) => isBriefNotesGroup(group, 0))
      ? 'nobody to flag from what could be read today.'
      : 'nobody to flag today.'
  }

  const groupIds = new Set(groups.map((group) => group?.id).filter(Boolean))
  // Classes with at least one person in them.
  const filled = new Set(items.map((item) => item?.group_id).filter((id) => groupIds.has(id)))
  // No groups, or no item under any group on the brief: never "across 0 classes".
  if (filled.size === 0) return `${count(items.length, 'item', 'items')}.`

  return `${count(items.length, 'person', 'people')} to speak to across ${count(filled.size, 'class', 'classes')}.`
}

/**
 * The push for one brief. Pure.
 * @param {object} args
 * @param {object} args.doc the BriefDoc
 * @param {{ id: string }} args.run the agent_runs row the brief is stored on
 * @param {{ id: string, name?: string }} args.studio
 * @returns {{ title: string, body: string, category: string, data: { type: string, run_id: string, location_id: string } }}
 */
export function buildBriefPushPayload({ doc, run, studio }) {
  const name = oneLine(studio?.name) || oneLine(doc?.studio_name)
  const line = countsLine(doc)
  return {
    title: oneLine(doc?.title) || FALLBACK_TITLE,
    body: name ? `${name}: ${line}` : line.charAt(0).toUpperCase() + line.slice(1),
    category: BRIEF_READY_PUSH_CATEGORY,
    data: { type: BRIEF_READY_PUSH_TYPE, run_id: run.id, location_id: studio.id },
  }
}

/**
 * Tell the job's list that the brief is ready, at most once per run.
 * @param {object} db service-role client
 * @param {object} args
 * @param {{ id: string }} args.run
 * @param {object} args.doc the BriefDoc
 * @param {{ id: string }} args.job
 * @param {{ id: string, name?: string, features?: object }} args.studio
 * @param {{ sendOnce?: Function }} [args.deps] for tests: `sendOnce` in place of sendPushOnce
 * @returns {Promise<{ pushed: number, skipped: number }>} `pushed` is messages
 *          sent; `skipped` is people the sender refused (their own switches).
 *          Never throws.
 */
export async function pushBriefReady(db, { run, doc, job, studio, deps = {} } = {}) {
  try {
    if (!run?.id || !job?.id || !studio?.id || !doc) return { ...NOTHING }

    const ids = await qualifyingRecipientIds(db, { jobId: job.id, studio })
    if (ids.length === 0) return { ...NOTHING }

    const sendOnce = deps?.sendOnce || sendPushOnce
    const result = await sendOnce(
      db,
      `${BRIEF_READY_PUSH_CATEGORY}:${run.id}`,
      ids,
      buildBriefPushPayload({ doc, run, studio }),
      { locationId: studio.id },
    )
    return { pushed: result?.sent || 0, skipped: result?.skipped || 0 }
  } catch (err) {
    logError(MODULE, 'brief push failed', { run_id: run?.id ?? null, job_id: job?.id ?? null, error: err?.message })
    return { ...NOTHING }
  }
}
