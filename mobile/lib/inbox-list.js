// INBOXFOLLOW.4, MSGLIST.1 — what the phone's Messages list shows, as pure
// functions: which rows a tab holds and in what order, and what each row says.
// The rules are shared/inbox-queues.js and the words shared/inbox-row-text.js,
// the same ones the web inbox reads. The screen only draws what this returns.

import { filterByQueue, splitNeedsReply } from 'shared/inbox-queues'
import { rowLabel, rowPreview, rowTimeLabel } from 'shared/inbox-row-text'

// The web opens on Needs reply; so does the phone.
export const defaultQueue = 'needs_reply'

const newestFirst = (list) =>
  [...list].sort((a, b) => new Date(b.last_message_at || 0) - new Date(a.last_message_at || 0))

/**
 * One tab's rows, newest first. `older` is filled on Needs reply alone: the
 * customers it is too late to answer in the ordinary way.
 */
export function rowsForQueue(list, queue, nowMs, cfg) {
  const rows = filterByQueue(list, queue, nowMs, cfg)
  return queue === 'needs_reply' ? splitNeedsReply(rows, nowMs) : { current: newestFirst(rows), older: [] }
}

/** What one row says. `zone` is the studio's zone. */
export function rowDecor(conv, nowMs, cfg, zone) {
  return {
    time: rowTimeLabel(conv.last_message_at, nowMs, zone),
    preview: rowPreview(conv),
    label: rowLabel({ conv, nowMs, cfg, zone }),
  }
}
