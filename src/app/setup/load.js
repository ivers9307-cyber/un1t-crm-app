// What every setup page starts from. Nobody without a setup gets past it, and
// somebody asked for one step gets only that one: an older email leads to it (ONEASK.1).
import { cache } from 'react'
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { loadMySetup } from '@/lib/my-setup'

export const loadSetupPage = cache(async (step) => {
  const user = await getCurrentUser()
  if (!user) redirect('/login?welcome=1')
  const db = createServerClient()
  const setup = await loadMySetup({ db, user })
  if (!setup) redirect('/')
  if (setup.hereBefore && step !== setup.next.key) redirect(setup.next.href)
  return { user, db, setup }
})

/** Where "Continue" leads from a step: the next thing to do after it, or the list. The one step somebody was asked for ends in a thank you. */
export function after(setup, key) {
  if (setup.hereBefore) return '/setup/done'
  const at = setup.steps.findIndex((s) => s.key === key)
  return setup.steps.slice(at + 1).find((s) => s.state === 'todo')?.href || '/setup'
}
