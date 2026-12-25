// MCPAGENT.2 — /briefs/[id]: one stored brief, the same content as the email
// (spec 2.5). This is where the email's "Open in the CRM" button lands.
//
// Gate: Contacts at the active studio. getBrief scopes the read to that
// studio in code; a run elsewhere, a run with no brief and a brief this
// person may not see are all "not found", never "forbidden".

import { notFound, redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { uuidLike } from '@/lib/schemas'
import { createServerClient } from '@/lib/supabase'
import { getBrief, listBriefs } from '@/lib/studio-agents/briefs'
import BriefView from '@/components/briefs/BriefView'
import BriefsFrame from '@/components/briefs/BriefsFrame'
import BriefShare from '@/components/briefs/BriefShare'
import { briefShareText } from '@shared/brief-view'

export const dynamic = 'force-dynamic'

export default async function BriefPage({ params }) {
  const { id } = await params
  const user = await getCurrentUser()
  // Only a well-formed id rides the sign-in round trip.
  if (!user) redirect(uuidLike.safeParse(id).success ? `/login?redirect=/briefs/${id}` : '/login?redirect=/briefs')
  if (!hasPermission(user, 'contacts')) redirect('/')

  const db = createServerClient()
  const brief = await getBrief(db, user, id)
  if (!brief) notFound()
  // The dates beside it, by the same rules as /briefs. The brief itself still
  // opens when they cannot be read; null makes the list say so.
  const briefs = await listBriefs(db, user).catch((error) => {
    console.error('briefs: the dates beside a brief could not be read', error)
    return null
  })
  // BRIEFSHARE.1 — only a report brief (numbers, no people) has a text to share.
  const shareText = briefShareText(brief)

  return (
    <BriefsFrame briefs={briefs} currentId={brief.id ?? id}>
      <BriefView brief={brief} />
      {shareText && <BriefShare text={shareText} />}
    </BriefsFrame>
  )
}
