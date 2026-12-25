// Login page uses its own clean layout, no sidebar. The page is a client
// component, so the web address's look is resolved here.
import HostLook from '@/components/signin/HostLook'

export default function LoginLayout({ children }) {
  return <HostLook>{children}</HostLook>
}
