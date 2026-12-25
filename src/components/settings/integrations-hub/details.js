// What each hub card's rows say, worked out from the assembled payload. Pure.
import { SECRET_MASK } from '@/lib/secret-keys'
import { fmtDate } from './parts'

// ── Shelly plugs (SHELLY-UI.7) — per-location connection + device counts ──
//
// Every row deep-links to /automations/shelly, the ACTIVE-LOCATION page:
// by decision there is no per-location Shelly tab, so managing another
// studio's plugs means switching location first. The href is therefore
// identical on every row, and the location NAME on the row is what says
// which studio the numbers describe.

// "last OK" is measured against the payload's own generatedAt, never
// Date.now(). Two reasons, and both matter: both timestamps are then
// server-minted, so a skewed browser clock cannot invent a gap (the Sonos
// lesson — never compare a client clock to a server time); and the string
// is identical on the server render and on hydration, so it cannot trip a
// mismatch. Anything unmeasurable or older than a day falls back to the date.
function fmtAgo(iso, sinceIso) {
  if (!iso) return null
  const t = new Date(iso).getTime()
  const since = new Date(sinceIso || '').getTime()
  if (Number.isNaN(t) || Number.isNaN(since)) return fmtDate(iso)
  const mins = Math.floor((since - t) / 60000)
  if (mins < 1) return 'just now' // includes a future stamp (clock skew)
  if (mins < 60) return `${mins} min ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours} h ago`
  return fmtDate(iso)
}

function plugs(n) {
  return `${n} plug${n === 1 ? '' : 's'}`
}

// null when the assembler could not READ the devices (countsKnown: false) —
// and the callers below drop the clause entirely rather than substituting a
// zero. "no plugs adopted" printed under "Could not read Shelly state" is a
// fact we do not have, sitting next to the admission that we could not get it.
function plugSummary(r) {
  if (!r.countsKnown || r.deviceCount == null) return null
  if (r.deviceCount === 0) return 'no plugs adopted'
  // "scheduled" is `enabled` — the per-device schedule switch. A plug can be
  // online and unscheduled (it just sits where it was last set), which is
  // exactly the state worth showing next to the online count.
  return `${plugs(r.deviceCount)} (${r.onlineCount} online, ${r.enabledCount} scheduled)`
}

export function shellyDetail(r, generatedAt) {
  // A never-connected location is the ordinary case; a DISCONNECTED one
  // that still has plugs adopted is not, and the count is the only thing
  // that tells them apart (the relays hold wherever they were left).
  if (r.status === 'not_connected') {
    return r.countsKnown && r.deviceCount > 0
      ? `Not connected — ${plugs(r.deviceCount)} still adopted`
      : 'Not connected'
  }
  if (r.status !== 'connected') return r.message || 'Needs attention'
  const ago = fmtAgo(r.lastOkAt, generatedAt)
  return [r.host, plugSummary(r), ago ? `last OK ${ago}` : null].filter(Boolean).join(' · ')
}

// Secondary line for a row that IS connected in the DB but needs hands:
// which account, and that a key is stored, plus
// when the cron last TRIED. "last checked" is lastAttemptAt (stamped on
// every reconcile tick, success or failure) — the answer to the only
// question a red badge raises: is it still retrying, or has nothing
// touched this in days? The key shows as presence only (SECRETTAILS.1): a
// row that exists has one (mig 562).
export function shellyContext(r, generatedAt) {
  if (r.status === 'connected' || r.status === 'not_connected' || !r.host) return null
  const checked = fmtAgo(r.lastAttemptAt, generatedAt)
  return [
    r.host,
    r.hasAuthKey ? `key ${SECRET_MASK}` : null,
    plugSummary(r),
    checked ? `last checked ${checked}` : null,
  ].filter(Boolean).join(' · ')
}

// ── Email delivery (INTEG-B3) — per-org tenant sending-domain state ──
// The assembler grades each org into these statuses; the card reflects them.
export const EMAIL_CHIP_LABELS = {
  platform: 'Platform email',
  connected: 'Custom domain',
  action_needed: 'Setup in progress',
  error: 'Attention',
  unknown: 'Could not load',
}

const EMAIL_RANK = { unknown: 4, error: 3, action_needed: 2, connected: 1, platform: 0 }
export function emailCardStatus(entries) {
  let best = 'platform'
  for (const e of entries) {
    if ((EMAIL_RANK[e.status] ?? 0) > (EMAIL_RANK[best] ?? 0)) best = e.status
  }
  return best
}

export function emailDetail(e) {
  switch (e.status) {
    case 'connected':
      return e.fromEmail
        ? `Sending from ${e.fromEmail}`
        : (e.sendingDomain ? `Custom domain ${e.sendingDomain} live` : 'Custom sending domain live')
    case 'action_needed':
      return `Custom domain setup in progress${e.sendingDomain ? ` · ${e.sendingDomain}` : ''}`
    case 'error':
      return 'Custom sending domain needs attention'
    default:
      return 'Sending via the platform email account'
  }
}

// ── Membership source + Payments (INTEGONE.1) ──
const SOURCE_LABELS = { glofox: 'Glofox', un1t_online: 'un1t.online', un1t: 'un1t', none: 'None' }
export const MEMBERSHIP_CHIP_LABELS = {
  connected: 'Configured',
  action_needed: 'Action needed',
  not_connected: 'None set',
  unknown: 'Could not load',
}

export function membershipDetail(r) {
  const label = SOURCE_LABELS[r.source] || r.source || 'Unknown'
  switch (r.state) {
    case 'configured': return `${label} · configured`
    case 'unconfigured':
      return r.missing?.includes('provider')
        ? `${label} · not available yet`
        : `${label} · missing ${(r.missing || []).join(', ') || 'setup'}`
    case 'none': return 'None (lead CRM only)'
    default: return 'Could not load just now'
  }
}

export function paymentsDetail(r) {
  if (r.provider === 'stripe_connect') {
    return r.hasStripeAccount ? 'Stripe Connect · account connected' : 'Stripe Connect · onboarding not finished'
  }
  return 'Revolut · platform merchant, no setup needed'
}
