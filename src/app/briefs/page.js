// MCPAGENT.2 — /briefs: the briefs a studio's agents prepared, newest first
// (spec 2.5). The studio is the signed-in person's active one.
//
// Gate: Contacts at the active studio. listBriefs (src/lib/studio-agents/
// briefs.js) scopes the read to that studio in code and keeps only the briefs
// this person may read: a job whose list they are on, or every job when they
// hold an admin role there.

import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { createServerClient } from '@/lib/supabase'
import { EmptyState } from '@/components/ui'
import { listBriefs } from '@/lib/studio-agents/briefs'
import { formatBriefDate } from '@/lib/studio-agents/brief-email'

export const dynamic = 'force-dynamic'

function briefNote(brief) {
  if (brief.empty) return 'Nobody to flag'
  const count = `${brief.item_count} ${brief.item_count === 1 ? 'item' : 'items'}`
  return brief.plain ? `${count}, plain list` : count
}

export default async function BriefsPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login?redirect=/briefs')
  if (!hasPermission(user, 'contacts')) redirect('/')

  const briefs = await listBriefs(createServerClient(), user)

  return (
    <div className="p-6 md:p-8 max-w-3xl">
      <h2 className="text-2xl font-bold mb-1">Briefs</h2>
      <p className="text-sm text-un1t-subtle mb-6">
        What this studio&apos;s agents prepared, newest first.
      </p>

      {briefs.length === 0 ? (
        <EmptyState title="No briefs yet." />
      ) : (
        <ul className="divide-y divide-un1t-border rounded-lg border border-un1t-border bg-un1t-bg">
          {briefs.map((brief) => (
            <li key={brief.id}>
              <Link href={`/briefs/${brief.id}`} className="block px-4 py-3 hover:bg-un1t-surface">
                <span className="block text-sm font-semibold text-un1t-text break-words">{brief.title}</span>
                <span className="block text-xs text-un1t-subtle mt-0.5">
                  {[formatBriefDate(brief.local_date, { year: true }), briefNote(brief), brief.agent_name ? `Prepared by ${brief.agent_name}` : null]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
