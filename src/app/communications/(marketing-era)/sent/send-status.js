// COMMSFIX.C.5 — how one send's status is drawn in the Sent list.
//
// A plain module because 'failed' needs a colour AND a reason
// (campaigns.last_error, mig 509), which makes it a decision rather than a
// lookup, and one worth testing without the page.
//
// `tone` is a Tag tone (components/ui): apricot is on its way or stuck in the
// queue, rose is a problem, plum is waiting for its time.

const STATUS_TONE = {
  draft: 'neutral',
  scheduled: 'plum',
  queued: 'apricot',
  sending: 'apricot',
  sent: 'mint',
  cancelled: 'rose',
  // Was missing entirely, so a dead campaign rendered in the grey 'draft'
  // style — indistinguishable from one nobody has sent yet.
  failed: 'rose',
}

/**
 * @param {{ status?: string, last_error?: string|null }} row
 * @returns {{ tone: string, title: string|undefined }}
 */
export function sendStatusChip(row) {
  return {
    tone: STATUS_TONE[row?.status] || STATUS_TONE.draft,
    // Shown on hover for ANY status that carries an error — a campaign is
    // still 'queued' while it retries inside the grace window, and that is
    // exactly when an operator most wants to know something is wrong.
    title: row?.last_error || undefined,
  }
}
