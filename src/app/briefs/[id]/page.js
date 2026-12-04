// MCPAGENT.2 — /briefs/[id]: one stored brief, the same content as the email
// (spec 2.5). This is where the email's "Open in the CRM" button lands.
//
// Gate: Contacts at the active studio. getBrief scopes the read to that
// studio in code; a run elsewhere, a run with no brief and a brief this
// person may not see are all "not found", never "forbidden".

import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { uuidLike } from '@/lib/schemas'
import { createServerClient } from '@/lib/supabase'
import { getBrief } from '@/lib/studio-agents/briefs'
import BriefView from '@/components/briefs/BriefView'
import BriefShare from '@/components/briefs/BriefShare'
import { briefShareText } from '@shared/brief-view'

export const dynamic = 'force-dynamic'

export default async function BriefPage({ params }) {
  const { id } = await params
  const user = await getCurrentUser()
  // Only a well-formed id rides the sign-in round trip.
  if (!user) redirect(uuidLike.safeParse(id).success ? `/login?redirect=/briefs/${id}` : '/login?redirect=/briefs')
  if (!hasPermission(user, 'contacts')) redirect('/')

  const brief = await getBrief(createServerClient(), user, id)
  if (!brief) notFound()
  // BRIEFSHARE.1 — only a report brief (numbers, no people) has a text to share.
  const shareText = briefShareText(brief)

  return (
    <div className="p-6 md:p-8 max-w-3xl">
      <p className="mb-4">
        <Link href="/briefs" className="text-sm text-un1t-subtle hover:text-un1t-text">All briefs</Link>
      </p>
      <BriefView brief={brief} />
      {shareText && <BriefShare text={shareText} />}
    </div>
  )
}
