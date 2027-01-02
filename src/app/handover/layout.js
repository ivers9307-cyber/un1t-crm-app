// Pass-through layout for /handover: it only names the active studio in
// the tab, as the other staff routes do (src/lib/staff-tab-title.js).
import { staffTabMetadata } from '@/lib/staff-tab-title'

export const dynamic = 'force-dynamic'

export async function generateMetadata() {
  return staffTabMetadata()
}

export default function HandoverTabTitleLayout({ children }) {
  return children
}
