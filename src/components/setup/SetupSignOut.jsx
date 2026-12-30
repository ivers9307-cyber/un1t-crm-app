'use client'
import { useRouter } from 'next/navigation'
import { createBrowserClient } from '@/lib/supabase'
import { Button } from '@/components/ui'
import { WIDE } from './parts'

export default function SetupSignOut() {
  const router = useRouter()
  async function signOut() {
    // This browser only: the default would sign the phone app out too.
    try { await createBrowserClient().auth.signOut({ scope: 'local' }) } catch { /* the sign-in page still opens */ }
    router.push('/login?welcome=1')
    router.refresh()
  }
  return <Button variant="ghost" size="lg" className={WIDE} onClick={signOut}>Sign out</Button>
}
