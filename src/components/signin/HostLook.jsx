// LOOK.2: puts the web address's look on a staff page nobody is signed in on.
// Server component; only the look's name reaches the browser. Never use it on
// a page customers or event hosts reach (/reset-password).
import { headers } from 'next/headers'
import LookScope from '@/components/LookScope'
import { lookForHost } from '@/lib/staff-look-host'

export default async function HostLook({ children }) {
  const look = await lookForHost({ host: (await headers()).get('host') })
  return <LookScope look={look}>{children}</LookScope>
}
