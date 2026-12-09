import { defineCron } from '@/lib/define-cron'
import { runAgentReview, reviewRunOk } from '@/lib/agent/review'

// MIA-BOARD.4 — nightly at 03:00 (vercel.json): review yesterday's
// agent-touched conversations into agent_conversation_reviews (mig 569).
// Reruns are idempotent (unique (channel, conversation_id, review_date)).
// Mondays additionally push managers the 7-day flagged digest.
//
// MIAREVIEW.1 — a run that could not start (no key, no zones), or in which
// every review it tried failed, is a failed run: its heartbeat is not stamped,
// so a reviewer that has stopped working (a retired model, a refused request)
// shows as a stale job and not as a quiet night.
export const maxDuration = 300

export const GET = defineCron({ heartbeat: 'agent-review' }, async ({ db }) => {
  const results = await runAgentReview(db)
  return { ok: reviewRunOk(results), body: { results }, outcome: results }
})
