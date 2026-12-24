'use client'

// HubTabs — the shared hub tab strip (phase-2 consolidation). Server hub
// layouts compute permission-filtered `tabs` ([{ id, label, href, badgeUrl?,
// newTab? }]) and this adds the pathname and the live counts. The strip itself
// (longest match, scrolling, edge fades, nothing below two tabs, hidden in
// print) is Tabs in components/ui.
import { usePathname } from 'next/navigation'
import { Tabs, badgeText } from '@/components/ui'
import { usePolledCount } from './use-polled-count'

// Hooks can't sit in the tabs.map loop, so each badge is its own component.
// Since MAIL-PERF.1 a badge is a subscriber on poll-store.js, not a poller:
// badges sharing a URL (here, in the sidebar, in CommunicationsTabs) share ONE
// visibility-gated request per cadence, and the badge unmounting is what
// releases it. Still keep badge tabs per hub to the few queues that need a
// live count — every distinct badgeUrl is still its own clock and request.
function PolledBadge({ url }) {
  const text = badgeText(usePolledCount({ enabled: true, url }))
  if (text == null) return null
  // Same look as the count Tabs draws from its own `badge`.
  return (
    <span className="ml-1.5 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-un1t-danger px-1 align-middle text-xs font-bold text-white green:h-auto green:min-w-0 green:bg-transparent green:px-0 green:text-[15px] green:text-current">
      {text}
    </span>
  )
}

// `className` replaces the strip's own bottom margin, for a caller that places
// the strip inside a header row (MarketingHeader).
export default function HubTabs({ tabs, className = 'mb-1 max-w-3xl green:max-w-none' }) {
  const pathname = usePathname()
  return (
    <Tabs
      pathname={pathname}
      className={className}
      tabs={tabs?.map(({ badgeUrl, ...t }) => (badgeUrl ? { ...t, badgeNode: <PolledBadge url={badgeUrl} /> } : t))}
    />
  )
}
