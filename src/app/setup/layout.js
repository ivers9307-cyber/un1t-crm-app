// /setup — a new person's own setup, for a phone browser first (ONBOARD.5).
// Signed in, but drawn without the staff menu (AppShell). A person being viewed
// as, or with no setup of their own, has nothing to do here.
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { isViewingAs } from '@/lib/my-setup'
import { readPersonalLook, resolveLook } from '@/lib/staff-look'
import { staffTabMetadata } from '@/lib/staff-tab-title'
import LookScope from '@/components/LookScope'

export const dynamic = 'force-dynamic'
export async function generateMetadata() {
  return staffTabMetadata()
}

export default async function SetupLayout({ children }) {
  const user = await getCurrentUser()
  if (!user) redirect('/login?welcome=1')
  if (isViewingAs(user)) redirect('/')
  const personal = await readPersonalLook(createServerClient(), user.id)
  return (
    <LookScope look={resolveLook({ personal, organization: user.activeOrganization?.staff_look })}>
      <div className="min-h-screen bg-un1t-bg text-un1t-text">
        <main className="mx-auto w-full max-w-[600px] px-4 pb-[calc(40px+env(safe-area-inset-bottom))] pt-[calc(20px+env(safe-area-inset-top))] sm:pt-10">
          {children}
        </main>
      </div>
    </LookScope>
  )
}
