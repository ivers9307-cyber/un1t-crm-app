// /pulse — PULSE-90.4. The Pulse operator hub: the management home for the
// Pulse customer app. v1 content is the first-90-days journey lane (every new
// member scored against the 9-classes-in-6-weeks pace, worst-first, with a
// "Log touch" action). The hub CROSS-LINKS to the engagement dashboard +
// challenges admin rather than duplicating them; future Pulse features
// (cohort leaderboards, seasonal challenge) mount here too.
//
// Gated on the pulse_admin permission (owner + manager + head_coach by
// default — a retention oversight surface). Server-gated + redirect; the
// lane data itself streams into the client component via /api/pulse/journey
// (which re-checks the permission + IDOR-guards the location).

import { redirect } from 'next/navigation'
import Link from 'next/link'
import { BarChart3, Trophy } from 'lucide-react'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { Button, PageHeader } from '@/components/ui'
import JourneyLane from '@/components/pulse/JourneyLane'

export const dynamic = 'force-dynamic'

export default async function PulsePage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login?redirect=/pulse')
  if (!hasPermission(user, 'pulse_admin')) redirect('/dashboard')

  const canEngagement = hasPermission(user, 'engagement_analytics')
  const canChallenges = hasPermission(user, 'challenges')

  return (
    <div className="max-w-6xl px-4 py-5 md:px-8">
      <PageHeader
        title="Pulse"
        context="The first 90 days: every new member paced against their first classes in six weeks. Members drifting off pace come first, so a coach can reach out. Log a touch when you do."
        action={(canEngagement || canChallenges) && (
          <div className="flex flex-wrap items-center gap-2">
            {canEngagement && (
              <Button as={Link} variant="secondary" size="sm" className="max-md:h-11" icon={BarChart3} href="/dashboard/engagement">Engagement analytics</Button>
            )}
            {canChallenges && (
              <Button as={Link} variant="secondary" size="sm" className="max-md:h-11" icon={Trophy} href="/challenges">Challenges</Button>
            )}
          </div>
        )}
      />
      <JourneyLane />
    </div>
  )
}
