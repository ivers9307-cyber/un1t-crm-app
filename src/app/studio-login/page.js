// STUDIO-PIN.3 — /studio-login
//
// The PIN entry landing for paired studio devices. Mac shell + iPad
// both default to this URL on launch (and on idle-lock). The page
// itself is a thin wrapper around StudioLogin.jsx — no server-side
// auth gate here on purpose: the whole point is to let an
// unauthenticated device prove identity via PIN.

import { headers } from 'next/headers'
import StudioLogin from '@/components/StudioLogin'
import HostLook from '@/components/signin/HostLook'
import { resolveHostBrand } from '@/lib/host-brand'

export const dynamic = 'force-dynamic'

export const metadata = {
  title: 'Repset — Sign in',
}

export default async function StudioLoginPage() {
  // The same per-host brand the login page shows. Never throws; a host with no
  // organisation falls back to the platform's name.
  const { companyName, logoUrl } = await resolveHostBrand({ host: (await headers()).get('host') })
  return (
    <HostLook>
      <StudioLogin brandName={companyName} logoUrl={logoUrl} />
    </HostLook>
  )
}
