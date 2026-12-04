// MCPAGENT.2 — pass-through layout for /briefs. It adds no chrome and no
// gate (each page gates itself); it exists only to name the ACTIVE studio in
// the tab, as the other staff routes do (see src/lib/staff-tab-title.js).

import { staffTabMetadata } from '@/lib/staff-tab-title'

export const dynamic = 'force-dynamic'

export async function generateMetadata() {
  return staffTabMetadata()
}

export default function BriefsTabTitleLayout({ children }) {
  return children
}
