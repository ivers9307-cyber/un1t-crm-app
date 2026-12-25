// /communications/segments — moved from top-level /segments. Mig 085
// retargeting tags. Renders the same SegmentsGrid component; the
// /communications layout adds the header + tab strip.
//
// SEGPICK.1 — plus a second, deliberately separate group: the location's own
// saved audience filters (contact_segments, saved from /contacts). Only the
// tag cards used to render here, so a saved segment appeared nowhere in
// Communications and operators concluded the save had failed. The word
// "segment" is overloaded in this product; the two groups are kept apart and
// labelled rather than merged.

import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { MANAGER_ROLES } from '@/lib/schemas'
import { canUseCommunicationsHere } from '@/lib/communications-access'
import { PageHeader } from '@/components/ui'
import SegmentsGrid from '@/components/SegmentsGrid'
import SavedSegmentsList from '@/components/SavedSegmentsList'

export const dynamic = 'force-dynamic'

export default async function SegmentsTabPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  // COMMSLAYOUT.3 — this manager gate is the correct one (the tag cards are fed
  // by GET /api/segments, which is Manager+ itself), so the Segments TAB now
  // matches it instead of rendering for anyone with a channel permission. A
  // direct hit by someone who slipped past still has to be turned away, but it
  // lands back on the Communications hub rather than `/`, which threw the user
  // out of the section they were working in.
  // GATES-2 — the active studio's page: keep the layout's old rule here.
  if (!canUseCommunicationsHere(user)) redirect('/')
  if (!MANAGER_ROLES.includes(user.role)) redirect('/communications')

  const locationId = user.activeLocation?.id

  return (
    <div>
      <PageHeader title="Segments" context="Groups of people you can send to" />
      <div className="space-y-10">
        <section>
          <h2 className="mb-1 text-lg font-bold text-un1t-text">Saved segments</h2>
          {locationId
            ? <SavedSegmentsList locationId={locationId} />
            : <p className="text-sm text-un1t-subtle">Pick a location to see its saved segments.</p>}
        </section>

        <section>
          <h2 className="mb-1 text-lg font-bold text-un1t-text">Tag audiences</h2>
          <p className="mb-3 max-w-3xl text-sm text-un1t-subtle">
            Tag-defined audiences for retargeting. Tags update automatically as orders complete and races run.
          </p>
          <SegmentsGrid />
        </section>
      </div>
    </div>
  )
}
