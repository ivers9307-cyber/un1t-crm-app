// /admin/design: the look switch and every shared part on one page (LOOK.1).
// Masters only, like the other platform pages. The people shown are made up.
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { readPersonalLook, resolveLook } from '@/lib/staff-look'
import { excludeNonPeople } from '@/lib/staff-tombstone'
import DesignSamples from '@/components/design/DesignSamples'
import LookSwitch from '@/components/design/LookSwitch'

export const dynamic = 'force-dynamic'

export default async function DesignPage() {
  const user = await getCurrentUser()
  if (!user || user.profileRole !== 'master') redirect('/')

  const db = createServerClient()
  const [personal, { data: organizations, error }, { data: people, error: peopleError }] = await Promise.all([
    readPersonalLook(db, user.id),
    db.from('organizations').select('id, name, staff_look').eq('active', true).order('name'),
    excludeNonPeople(db.from('profiles').select('id, full_name, email, staff_look')).eq('active', true).order('full_name'),
  ])

  return (
    <div className="mx-auto max-w-5xl p-4 md:p-8">
      <LookSwitch
        personal={personal}
        look={resolveLook({ personal, organization: user.activeOrganization?.staff_look })}
        organizations={error ? null : organizations}
        people={peopleError ? null : people.filter((p) => p.id !== user.id)}
        viewingAs={!!user.impersonatingFrom}
      />
      <DesignSamples />
    </div>
  )
}
