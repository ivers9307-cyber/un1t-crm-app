// MCPAGENT.2 — a stored brief goes to its list (spec 2.5).
//
// The recipients are read by code from the job's list and judged at send
// time (recipients.js); nothing here comes from the model. One email per
// person, as a transactional send from the studio. One person's send failing
// is logged and counted and never stops the rest.
//
// A day with nothing to report stays quiet unless the job says to send it.
//
// The caller (the run-agent-jobs cron) reads the three counts: when every
// send failed nobody has the brief, so the run is failed and the stored brief
// is sent again on the next pass; when only some failed the run stands and
// the number is kept on it (a retry would email the others twice).
//
// MCPAGENT.4 — nothing here pushes. The `brief_ready` push (brief-push.js) is
// the caller's, sent after it has stamped the run and only when the stamp is
// one the Briefs page serves: a push sent from here went out before the stamp,
// and for a run about to be stamped `failed`, so its tap opened "This brief is
// not available". `attempted` tells the caller whether the delivery step ran
// at all: false only for a quiet empty day, when nobody is told anything.

import { getAppUrl } from '@/lib/app-url'
import { getLocationBranding } from '@/lib/location-branding'
import { logError } from '@/lib/log'
import { sendTransactionalEmail } from '@/lib/postmark'
import { renderBriefEmail } from './brief-email'
import { qualifyingRecipients } from './recipients'

export const BRIEF_EMAIL_TAG = 'agent-brief'

const MODULE = 'studio-agents/deliver'

// The CRM's own address, from the helper every emailed CRM link uses. With
// none configured the brief still goes, without its button: a missing link
// is not a reason to lose the morning's brief.
function briefUrlFor(runId, origin) {
  try {
    const base = String(origin ?? getAppUrl()).replace(/\/+$/, '')
    return base ? `${base}/briefs/${runId}` : null
  } catch (err) {
    logError(MODULE, 'no app address for the brief link; sending without the button', { run_id: runId, error: err?.message })
    return null
  }
}

/**
 * @param {object} db service-role client
 * @param {object} args
 * @param {{ id: string }} args.run the agent_runs row the brief is stored on
 * @param {object} args.doc the BriefDoc
 * @param {{ id: string, send_when_empty?: boolean }} args.job
 * @param {{ id: string, features?: object }} args.studio the agent's studio (a locations row with `features`)
 * @param {{ send?: Function, branding?: Function, origin?: string }} [args.deps] for tests:
 *        `send` in place of sendTransactionalEmail, `branding(db, locationId)` in
 *        place of getLocationBranding, `origin` in place of the configured app address
 * @returns {Promise<{ emailed: number, skipped: number, failed: number, attempted: boolean }>}
 *          `skipped` is people on the list who no longer qualify for the email.
 *          `attempted` is whether the delivery step ran: false only for an
 *          empty brief the job keeps quiet, true otherwise (also when nobody
 *          on the list had an address). Throws only when the list itself
 *          cannot be read (nothing was sent).
 */
// The one email every send of a brief uses: the scheduled send to the list
// and a resend to one person carry the same subject and body.
async function briefEmail(db, { run, doc, studio, deps }) {
  const loadBranding = deps.branding || getLocationBranding
  let branding = null
  try {
    branding = await loadBranding(db, studio.id)
  } catch (err) {
    logError(MODULE, 'branding read failed; sending with the studio name', { run_id: run.id, error: err?.message })
  }
  return renderBriefEmail(doc, { branding, briefUrl: briefUrlFor(run.id, deps.origin) })
}

export async function deliverBrief(db, { run, doc, job, studio, deps = {} }) {
  if (doc?.empty && job?.send_when_empty !== true) return { emailed: 0, skipped: 0, failed: 0, attempted: false }

  const { send: people, skipped } = await qualifyingRecipients(db, { jobId: job.id, studio })

  let emailed = 0
  let failed = 0
  if (people.length > 0) {
    const send = deps.send || sendTransactionalEmail
    const { subject, htmlBody } = await briefEmail(db, { run, doc, studio, deps })

    for (const person of people) {
      try {
        await send({ to: person.email, subject, htmlBody, locationId: studio.id, tag: BRIEF_EMAIL_TAG })
        emailed += 1
      } catch (err) {
        failed += 1
        logError(MODULE, 'brief email failed', { run_id: run.id, job_id: job.id, profile_id: person.id, error: err?.message })
      }
    }
  }

  return { emailed, skipped, failed, attempted: true }
}

/**
 * BRIEFRESEND.1 — a stored brief, sent again to ONE person on its job's list.
 *
 * The person is judged exactly as the scheduled send judges them, now: on the
 * list, assigned at the studio, active, holding what the job's kind asks for,
 * with an address. Anyone else is refused, so this can never reach a person
 * the brief would not have gone to. An empty brief is sent as it is: a person
 * asked for it. Nothing is counted on the run and nothing is pushed.
 *
 * @param {object} db service-role client
 * @param {object} args
 * @param {{ id: string }} args.run the agent_runs row the brief is stored on
 * @param {object} args.doc the stored BriefDoc
 * @param {{ id: string }} args.job
 * @param {{ id: string, features?: object }} args.studio
 * @param {string} args.profileId who to send it to
 * @param {{ send?: Function, branding?: Function, origin?: string }} [args.deps] as deliverBrief
 * @returns {Promise<{ ok: true, full_name: string | null } | { ok: false, code: 'not_on_list' | 'send_failed' }>}
 *          Throws only when the list itself cannot be read (nothing was sent).
 */
export async function sendBriefToOne(db, { run, doc, job, studio, profileId, deps = {} }) {
  const { send: people } = await qualifyingRecipients(db, { jobId: job.id, studio })
  const person = people.find((candidate) => candidate.id === profileId)
  if (!person) return { ok: false, code: 'not_on_list' }

  const { subject, htmlBody } = await briefEmail(db, { run, doc, studio, deps })
  try {
    await (deps.send || sendTransactionalEmail)({ to: person.email, subject, htmlBody, locationId: studio.id, tag: BRIEF_EMAIL_TAG })
  } catch (err) {
    logError(MODULE, 'brief resend failed', { run_id: run.id, job_id: job.id, profile_id: person.id, error: err?.message })
    return { ok: false, code: 'send_failed' }
  }
  return { ok: true, full_name: person.full_name ?? null }
}
