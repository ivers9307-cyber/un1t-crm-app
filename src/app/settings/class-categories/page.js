import { createServerClient } from '@/lib/supabase'
import { getCurrentUser } from '@/lib/auth'
import { redirect } from 'next/navigation'
import { MANAGER_ROLES } from '@/lib/schemas'
import { readSeenClassCategories } from '@/lib/class-categories'
import ClassCategoriesManager from '@/components/ClassCategoriesManager'
import LoadProblem from '@/components/LoadProblem'
import SettingsPage from '@/components/settings/SettingsPage'
import { logError } from '@/lib/log'

export const dynamic = 'force-dynamic'

export default async function ClassCategoriesSettingsPage() {
  const user = await getCurrentUser()
  if (!user || !MANAGER_ROLES.includes(user.role)) redirect('/')
  const locationId = user.activeLocation?.id
  if (!locationId) redirect('/settings')

  const db = createServerClient()
  const { seen, error } = await readSeenClassCategories(db, locationId)
  if (error) logError('settings-class-categories', 'class categories unreadable', { locationId, code: error.code ?? null })

  return (
    <SettingsPage
      title="Class categories"
      context="Tag each class as cardio, strength or conditioning. Members' post-class reports use this to compare a session to their typical classes of the same kind."
    >
      {/* A save writes every row on screen and clears the ones with no category,
          so a list that did not load in full is never put on screen to save. */}
      {error
        ? <LoadProblem title="The classes could not be loaded." />
        : <ClassCategoriesManager locationId={locationId} initialSeen={seen} />}
    </SettingsPage>
  )
}
