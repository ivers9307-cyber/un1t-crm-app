// UN1TREAD.1 — the Glofox adapter for the membership read seam.
//
// A pure pass-through. Each read forwards EVERY argument it was given to the
// existing function and returns its value (or rejection) untouched, so a
// Glofox studio's numbers cannot move because a surface now asks the seam.
// Rest-args, not named parameters, on purpose: the wrapper can then never add,
// drop or default an argument (same args, same call).
import { computeMembershipCounts } from '@/lib/membership-snapshot'
import { fetchMembershipFlows } from '@/lib/membership-flows'
import { fetchMrr, fetchGrowth, fetchEngagement } from '@shared/studio-kpis'
import { fetchRevenueMTD, fetchArrearsSummary } from '@shared/dashboard-data'
import { fetchGlofoxActiveMemberContactIds } from '@/lib/membership/glofox-active-members'
import { glofoxMemberStanding, glofoxMemberWeekFlows } from '@/lib/membership/member-standing'
import { glofoxMemberDayRows } from './glofox-member-days'
// UN1TRADAR.1 — the radar reads load churn-radar-data at
// CALL time: those modules import the seam (reads/index → state-for-page →
// registry → this file), so a static import would close a module cycle.
const churnData = () => import('@/lib/churn-radar-data')

export const glofoxReads = Object.freeze({
  membershipCounts: (...args) => computeMembershipCounts(...args),
  mrr: (...args) => fetchMrr(...args),
  membershipFlows: (...args) => fetchMembershipFlows(...args),
  growth: (...args) => fetchGrowth(...args),
  engagement: (...args) => fetchEngagement(...args),
  revenueMtd: (...args) => fetchRevenueMTD(...args),
  arrears: (...args) => fetchArrearsSummary(...args),
  // UN1TRADAR.1 — the radar row fetches: today's contacts / glofox_invoices readers
  radarMembers: async (...args) => (await churnData()).fetchMembers(...args),
  winbackContacts: async (...args) => (await churnData()).fetchWinbackContacts(...args),
  radarPastDue: async (...args) => (await churnData()).fetchPastDue(...args),
  // PIPEEXCL.1 — active members, for other studios' acquisition boards
  activeMemberContactIds: (...args) => fetchGlofoxActiveMemberContactIds(...args),
  // BIZBRIEF.1 — active / paused / behind now, and what moved in a window
  memberStanding: (...args) => glofoxMemberStanding(...args),
  memberWeekFlows: (...args) => glofoxMemberWeekFlows(...args),
  // RETAIN.2 — who is a member today and on what terms, for the daily member record
  memberDayRows: (...args) => glofoxMemberDayRows(...args),
})
