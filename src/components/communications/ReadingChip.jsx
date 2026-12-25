// REPORT-SOT.1 — the band chip, in one place.
//
// Lifted out of ListHealthTrend so the campaign table and the non-campaign
// panel below it cannot drift into rendering the same reading two different
// ways. It takes a reading object straight from readRate (list-health-trend.js)
// and does nothing but colour it: the WORDS come from the helper, never from
// here, so there is exactly one sentence per level in the codebase.
//
// The tone goes with the words, never instead of them.

import { Tag } from '@/components/ui'

const TONE = { serious: 'rose', warn: 'apricot', ok: 'mint' }

export default function ReadingChip({ reading }) {
  if (!reading) return null
  return <Tag tone={TONE[reading.level] || 'neutral'}>{reading.text}</Tag>
}
