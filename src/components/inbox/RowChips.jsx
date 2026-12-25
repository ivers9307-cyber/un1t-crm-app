// INBOXFOLLOW.1 — what a queue row says about time: how long the customer has
// waited on us (or we on them), when the WhatsApp reply window closes, and why
// a thread is where it is. The words come from shared/inbox-row-text.js (the
// phone renders the same ones); this file only dresses them in chips. The
// caller passes the clock (`nowMs`), the studio's follow-up config (`cfg`) and
// the studio's zone for clock times.

import { Tag } from '@/components/ui'
import {
  durationLabel, waitChipInfo, windowChipInfo, stateLineText,
} from '@shared/inbox-row-text'

export { durationLabel, stateLineText }

// The words' own tones, as Tag tones. Being inside the window is no news, so it stays quiet.
const TONE = { amber: 'apricot', slate: 'neutral', gray: 'neutral', emerald: 'neutral' }

// "waiting 2h 10m" when it is our turn; "quiet 2 days" when it is the customer's.
export function WaitChip({ conv, nowMs, cfg }) {
  const info = waitChipInfo(conv, nowMs, cfg)
  if (!info) return null
  return <Tag data-testid="wait-chip" tone={TONE[info.tone]}>{info.text}</Tag>
}

// "closes in 3h" (amber when it closes soon) or "template only". WhatsApp only.
export function WindowChip({ conv, nowMs }) {
  const info = windowChipInfo(conv, nowMs)
  if (!info) return null
  return <Tag data-testid="window-chip" tone={TONE[info.tone]}>{info.text}</Tag>
}

export function StateLine({ conv, nowMs, cfg, zone }) {
  const text = stateLineText({ conv, nowMs, cfg, zone })
  if (!text) return null
  return <span data-testid="state-line" className="text-sm text-un1t-subtle truncate">{text}</span>
}
