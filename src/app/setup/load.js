// What every setup page starts from. Nobody without a setup gets past it.
import { cache } from 'react'
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { loadMySetup } from '@/lib/my-setup'

export const loadSetupPage = cache(async () => {
  const user = await getCurrentUser()
  if (!user) redirect('/login?welcome=1')
  const db = createServerClient()
  const setup = await loadMySetup({ db, user })
  if (!setup) redirect('/')
  return { user, db, setup }
})

/** Where "Continue" leads from a step: the next thing to do after it, or the list. */
export function after(setup, key) {
  const at = setup.steps.findIndex((s) => s.key === key)
  return setup.steps.slice(at + 1).find((s) => s.state === 'todo')?.href || '/setup'
}
