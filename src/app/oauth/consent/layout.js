// The person may arrive here with no session, so the page is drawn from the
// web address like the sign-in pages: its look, its logo and its name.
import { headers } from 'next/headers'
import HostLook from '@/components/signin/HostLook'
import SignInFrame from '@/components/signin/SignInFrame'
import { resolveHostBrand } from '@/lib/host-brand'

export default async function OAuthConsentLayout({ children }) {
  const { companyName, logoUrl } = await resolveHostBrand({ host: (await headers()).get('host') })
  return (
    <HostLook>
      <SignInFrame brandName={companyName} logoUrl={logoUrl} wide>{children}</SignInFrame>
    </HostLook>
  )
}
