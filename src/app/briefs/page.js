// MCPAGENT.2 — /briefs: the briefs a studio's agents prepared, newest first
// (spec 2.5). The studio is the signed-in person's active one.
//
// Gate: Contacts at the active studio. listBriefs (src/lib/studio-agents/
// briefs.js) scopes the read to that studio in code and keeps only the briefs
// this person may read: a job whose list they are on, or every job when they
// hold an admin role there.

import { redirect } from 'next/navigation'
import { Newspaper } from 'lucide-react'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { createServerClient } from '@/lib/supabase'
import { EmptyState, PageHeader } from '@/components/ui'
import { listBriefs } from '@/lib/studio-agents/briefs'
import BriefsFrame from '@/components/briefs/BriefsFrame'

export const dynamic = 'force-dynamic'

export default async function BriefsPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login?redirect=/briefs')
  if (!hasPermission(user, 'contacts')) redirect('/')

  const briefs = await listBriefs(createServerClient(), user)

  // Nothing to open yet: one plain page, not a list beside an empty half.
  if (briefs.length === 0) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-5 md:px-7">
        <PageHeader title="Briefs" context="What this studio's agents prepared, newest first." />
        <EmptyState
          icon={<Newspaper className="h-6 w-6" aria-hidden="true" />}
          title="No briefs yet."
          description="A brief shows up here on the day one is prepared for you."
        />
      </div>
    )
  }

  return (
    <BriefsFrame briefs={briefs}>
      <EmptyState
        icon={<Newspaper className="h-6 w-6" aria-hidden="true" />}
        title="No brief open"
        description="Pick a date on the left to read its brief."
      />
    </BriefsFrame>
  )
}
