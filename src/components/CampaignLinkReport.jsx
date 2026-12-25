'use client'

// COMMSFIX.F.4 (mig 510) — per-link click report for a sent campaign.
//
// Lives in its own file rather than inline in CampaignDetail so the panel is
// testable on its own and so CampaignDetail's diff stays three lines (there is
// an open PR rewriting that file's header and controls).
//
// UNIQUE CLICKERS IS THE HEADLINE, deliberately. One enthusiastic person
// clicking a link five times is not five people, and total clicks is the
// number that flatters. Total sits beside it in a quieter weight, and the
// share bar is scaled against the top link — the panel answers "which of these
// links won", not "what share of recipients clicked".

import { useEffect, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { EmptyState, Loading } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'

const MAX_URL_CHARS = 60

/** Display form: drop the scheme noise, cap the length. `title` keeps it all. */
function shortenUrl(url) {
  const bare = String(url).replace(/^https?:\/\//, '')
  return bare.length > MAX_URL_CHARS ? `${bare.slice(0, MAX_URL_CHARS - 1)}…` : bare
}

export default function CampaignLinkReport({ campaignId }) {
  const [state, setState] = useState({ status: 'loading', rows: [] })

  useEffect(() => {
    let live = true
    setState({ status: 'loading', rows: [] })

    ;(async () => {
      try {
        const res = await fetch(`/api/campaigns/${campaignId}/links`)
        const body = await res.json()
        if (!live) return
        if (!res.ok || !body.success) {
          setState({ status: 'error', rows: [] })
          return
        }
        setState({ status: 'ready', rows: body.data || [] })
      } catch {
        // No retry button: this panel is one of several on the page and a
        // refresh is the honest recovery. Failing loudly beats a spinner that
        // never resolves, which is the state this replaces.
        if (live) setState({ status: 'error', rows: [] })
      }
    })()

    return () => { live = false }
  }, [campaignId])

  const { status, rows } = state
  const topUnique = rows.reduce((max, r) => Math.max(max, r.unique_clickers || 0), 0)

  return (
    <section>
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-lg font-bold text-un1t-text">Link clicks</h3>
        {status === 'ready' && rows.length > 0 && (
          <span className="text-sm text-un1t-subtle">{rows.length} {rows.length === 1 ? 'link' : 'links'}</span>
        )}
      </div>

      {status === 'loading' && <Loading label="Loading link report…" />}

      {status === 'error' && (
        <NoteStrip>Couldn&apos;t load the link report. Refresh the page to try again.</NoteStrip>
      )}

      {status === 'ready' && rows.length === 0 && <EmptyState padding="md" title="No link clicks recorded yet." />}

      {status === 'ready' && rows.length > 0 && (
        <>
          <div className="flex items-center justify-end gap-4 border-b border-un1t-border pb-2 text-sm text-un1t-subtle">
            <span className="w-14 text-right">People</span>
            <span className="w-14 text-right">Clicks</span>
          </div>
          <div className="divide-y divide-un1t-border border-b border-un1t-border">
            {rows.map((row) => {
              const unique = row.unique_clickers || 0
              const share = topUnique > 0 ? Math.round((unique / topUnique) * 100) : 0
              return (
                <div key={row.url} data-link-row className="space-y-2 py-3">
                  <div className="flex items-center justify-between gap-4">
                    <a
                      href={row.url}
                      title={row.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex min-w-0 items-center gap-1.5 text-sm font-semibold text-un1t-text hover:underline max-md:min-h-[44px] green:text-[15px]"
                    >
                      <ExternalLink size={14} className="shrink-0 text-un1t-subtle" aria-hidden="true" />
                      <span className="truncate">{shortenUrl(row.url)}</span>
                    </a>
                    <div className="flex shrink-0 items-center gap-4 text-sm tabular-nums">
                      <span className="w-14 text-right font-semibold text-un1t-text">{unique}</span>
                      <span className="w-14 text-right text-un1t-subtle">{row.clicks || 0}</span>
                    </div>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-un1t-control">
                    <div data-share-bar className="h-full rounded-full bg-un1t-accent" style={{ width: `${share}%` }} />
                  </div>
                </div>
              )
            })}
          </div>

          <p className="mt-4 max-w-3xl text-sm text-un1t-subtle">
            People = how many different contacts clicked that link. Clicks counts every click,
            including repeats.
          </p>
        </>
      )}
    </section>
  )
}
