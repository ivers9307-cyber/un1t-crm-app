// HANDOVER.2 — /handover: the handover notes at the active studio. Anybody who
// works there reads them, so the page has no permission key; who may leave,
// change and sort one is judged in src/lib/shift-handovers.js.
import { redirect } from 'next/navigation'
import { NotebookPen } from 'lucide-react'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { listHandovers } from '@/lib/shift-handovers'
import { EmptyState } from '@/components/ui'
import HandoverPage from '@/components/handover/HandoverPage'

export const dynamic = 'force-dynamic'

export default async function Page() {
  const user = await getCurrentUser()
  if (!user) redirect('/login?redirect=/handover')
  const studio = user.activeLocation
  if (!studio) {
    return <EmptyState icon={<NotebookPen className="h-6 w-6" aria-hidden="true" />} title="No studio yet" description="Handover notes belong to a studio. Ask a manager to add you to one." />
  }
  // A failed read is null: HandoverPage reads again and says so if that fails too.
  const initial = await listHandovers(createServerClient(), user, studio.id, { earlier: true }).then((r) => r.data || null).catch(() => null)
  return <HandoverPage key={studio.id} studio={{ id: studio.id, name: studio.name }} initial={initial} />
}
