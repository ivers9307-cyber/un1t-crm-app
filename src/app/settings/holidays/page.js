import { createServerClient } from '@/lib/supabase'
import { getCurrentUser } from '@/lib/auth'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { mergeHolidays, countryName, SUPPORTED_HOLIDAY_COUNTRIES } from '@/lib/bank-holidays'
import HolidayManager from '@/components/HolidayManager'
import { MANAGER_ROLES } from '@/lib/schemas'
import NoteStrip from '@/components/NoteStrip'
import LoadProblem from '@/components/LoadProblem'
import SettingsPage from '@/components/settings/SettingsPage'
import { logError } from '@/lib/log'

export const dynamic = 'force-dynamic'

export default async function HolidaysSettingsPage() {
  const user = await getCurrentUser()
  if (!user || !MANAGER_ROLES.includes(user.role)) {
    redirect('/')
  }
  const locationId = user.activeLocation?.id
  if (!locationId) redirect('/settings')

  const db = createServerClient()
  const [{ data: locRow, error: locError }, { data: customRows, error: rowsError }] = await Promise.all([
    db.from('locations').select('country').eq('id', locationId).single(),
    db.from('location_holidays')
      .select('id, location_id, date, name')
      .eq('location_id', locationId)
      .order('date', { ascending: true }),
  ])

  // Unread is not "no closures", and an unread country is not Ireland.
  const unread = locError || rowsError
  if (unread) logError('settings-holidays', 'holidays unreadable', { locationId, code: unread.code ?? null })

  const country = locRow?.country || 'IE'
  const merged = mergeHolidays(customRows || [], { country })
  const isSupportedCountry = SUPPORTED_HOLIDAY_COUNTRIES.includes(country)

  return (
    <SettingsPage
      title="Bank holidays"
      context={(
        <>
          Public holidays for <span className="font-medium text-un1t-text">{user.activeLocation?.name}</span>
          {!unread && ` (${countryName(country)})`} are highlighted on the schedule. Add custom holidays
          here for closures specific to this location.
        </>
      )}
    >
      {unread ? (
        <LoadProblem title="The holidays could not be loaded." />
      ) : (
        <>
          {!isSupportedCountry && (
            <NoteStrip tone="apricot" className="mb-5">
              We don&apos;t have a built-in public-holiday list for{' '}
              <span className="font-medium">{countryName(country)}</span> yet, so
              add the dates below as custom holidays. (Set the country on{' '}
              <Link href={`/settings/locations/${locationId}`} className="underline underline-offset-2">
                the location settings page
              </Link>{' '}
              if this isn&apos;t right.)
            </NoteStrip>
          )}
          <HolidayManager locationId={locationId} initialHolidays={merged} />
        </>
      )}
    </SettingsPage>
  )
}
