// APPLOOK.2: More went from tiles to grouped rows, and part of it moved to App
// settings. Who sees what did not change: these are the conditions of more.jsx
// as they stood on main before the restyle, copied as text.
import fs from 'node:fs'
import { describe, it, expect } from 'vitest'
import { stripComments } from './helpers/js-code.js'

const read = (f) => stripComments(fs.readFileSync(`mobile/app/(staff)/${f}`, 'utf8'), 'screen.jsx').replace(/\s+/g, ' ')
const more = read('(tabs)/more.jsx')
const settings = read('settings/app.jsx')

// [the condition, the item's key, where a press goes]
const ITEMS = [
  ["if (inMore.has('schedule'))", 'schedule', "router.push('/schedule')"],
  ["if (inMore.has('whatsapp'))", 'whatsapp', "router.push('/whatsapp')"],
  ["if (inMore.has('email'))", 'email', "router.push('/email')"],
  ["if (inMore.has('studio'))", 'studio', "router.push('/studio')"],
  ["if (inMore.has('tasks'))", 'tasks', "router.push('/tasks')"],
  ["if (inMore.has('bookings'))", 'bookings', "router.push('/bookings')"],
  ["if (inMore.has('pipeline'))", 'pipeline', "router.push('/pipeline')"],
  ["if (canMobile(profile, 'contacts', activeLocation))", 'contacts', "router.push('/contacts')"],
  // NOTIFCENTRE.1 — everybody has a list, so the row has no condition.
  ['', 'notifications', "router.push('/notifications')"],
  ["if (canDashboard(profile, 'contacts', activeLocation))", 'briefs', "router.push('/briefs')"],
  ['if (planLabel)', 'plan', "router.push('/plan')"],
  ['if (accLanding) {', 'accounting', 'router.push(ACCOUNTING_ROUTES[accLanding])'],
  ["if (inMore.has('radar'))", 'radar', "router.push('/radar')"],
  // PHONEMKT.1
  ["if (canDashboard(profile, 'dashboard_ads', activeLocation))", 'ads', "router.push('/ads')"],
  ["if (canDashboard(profile, 'email', activeLocation))", 'email-results', "router.push('/email-results')"],
  ["if (inMore.has('issues') || canMobile(profile, 'issue_triage', activeLocation)) {", 'reports', "router.push('/issues/hub')"],
  ['if (setup && !setup.hereBefore)', 'setup', 'router.push(SETUP_HOME)'],
  ["if (inMore.has('contracts'))", 'contracts', "router.push('/contracts')"],
  ["if (inMore.has('policies'))", 'policies', "router.push('/policies')"],
  ["if (canMobile(profile, 'approvals', activeLocation))", 'approvals', "router.push('/approvals')"],
  ["if (canMobile(profile, 'hyrox', activeLocation))", 'hyrox', "router.push('/hyrox')"],
  ["if (canMobile(profile, 'staff_management', activeLocation))", 'staff', "router.push('/staff')"],
  ["if (canMobile(profile, 'races', activeLocation) || host?.id) {", 'events', "router.push('/events')"],
  ["if (canMobile(profile, 'car_processing', activeLocation))", 'cars', "router.push('/cars')"],
  ["if (profile?.isMaster || profile?.role === 'master')", 'features', "router.push('/location-features')"],
  ['if (canImpersonate)', 'impersonate', "router.push('/impersonate')"],
]
const SETTINGS_ITEMS = [
  ['if (canManageWidgets(profile, activeLocation))', 'widgets', "router.push('/settings/widgets')"],
  ['if (allowed.length > 0)', 'customise', "router.push('/customise-bar')"],
]

function itemsIn(code) {
  return [...code.matchAll(/tiles\.push\(\{ key: '([^']+)'/g)].map((m) => m[1]).sort()
}
function expectItem(code, [condition, key, target]) {
  const start = code.indexOf(`${condition} tiles.push({ key: '${key}'`)
  expect(start, `${key}: ${condition}`).toBeGreaterThan(-1)
  expect(code.slice(start, code.indexOf(' })', start))).toContain(target)
}

describe('More: who sees what', () => {
  it.each(ITEMS)('%s shows %s', (...item) => expectItem(more, item))
  it.each(SETTINGS_ITEMS)('App settings: %s shows %s', (...item) => expectItem(settings, item))
  it('no item was added or lost', () => {
    expect(itemsIn(more)).toEqual(ITEMS.map(([, key]) => key).sort())
    expect(itemsIn(settings)).toEqual(SETTINGS_ITEMS.map(([, key]) => key).sort())
  })
  it('the values those conditions read are worked out as before', () => {
    for (const line of [
      "const canImpersonate = profile?.role === 'master' || profile?.isMaster || !!impersonatingFrom",
      'resolveLayoutForUser(profile, activeLocation)',
      'const inMore = new Set(more)',
      'const planLabel = shownPlanLabel(planTile, profile?.id)',
      "const accLanding = accountingLanding({ canExpenses: inMore.has('expenses'), canInvoices: inMore.has('invoices'), canInbox: canMobile(profile, 'invoices_inbox', activeLocation), canCardReceipts: canMobile(profile, 'card_receipts', activeLocation), canOrders: canMobile(profile, 'orders', activeLocation), canQueue: canMobile(profile, 'bookkeeper', activeLocation), })",
    ]) expect(more, line).toContain(line)
    expect(settings).toContain('const { allowed } = resolveLayoutForUser(profile, activeLocation)')
  })
  it('the counts are read by the same people and shown on the same items', () => {
    for (const line of [
      "if (!profile || !activeLocation?.id || !canMobile(profile, 'approvals', activeLocation)) return",
      "if (!profile || !canMobile(profile, 'issue_triage', activeLocation)) return",
      "if (!profile || !canMobile(profile, 'invoices_inbox', activeLocation)) return",
      'badge: outstandingApprovals > 0 ? String(outstandingApprovals) : null',
      'badge: outstandingIssues > 0 ? String(outstandingIssues) : null',
      'badge: outstandingInvoices > 0 ? String(outstandingInvoices) : null',
      'badge: outstandingPolicies > 0 ? String(outstandingPolicies) : null',
    ]) expect(more, line).toContain(line)
  })
})

describe('More and App settings: the shared phone, Face ID and signing out', () => {
  it('Return to PIN stays on More, for a paired phone', () => {
    expect(more).toMatch(/\{paired && \( <\w+ [^>]*onPress=\{studioLock\}/)
    expect(more).toContain('Return to PIN')
  })
  it('Forget this studio device asks first, in the same words', () => {
    expect(settings).toMatch(/\{paired && \( <\w+ [^>]*onPress=\{confirmUnpair\}/)
    expect(settings).toContain("Alert.alert( 'Forget this studio device?', 'This iPad will go back to normal email + password sign-in. Staff PINs will no longer work here until it is paired again.', [ { text: 'Cancel', style: 'cancel' }, { text: 'Forget device', style: 'destructive', onPress:")
  })
  it('signing out asks first, in the same words', () => {
    expect(settings).toMatch(/onPress=\{confirmSignOut\}/)
    expect(settings).toContain("Alert.alert('Sign out?', 'You can sign back in any time with your email and password.', [ { text: 'Cancel', style: 'cancel' }, { text: 'Sign out', style: 'destructive', onPress:")
  })
  // The sign-in page comes up from the tabs, and only while they are in front.
  it('both go back to More before the session ends', () => {
    expect(settings).toMatch(/router\.dismissTo\('\/\(tabs\)\/more'\) signOut\(\)/)
    expect(settings).toMatch(/router\.dismissTo\('\/\(tabs\)\/more'\) unpair\(\)/)
  })
  it('Face ID shows only on a phone that has it', () => {
    expect(settings).toContain('{biometric.available && (')
    expect(settings).toContain('value={biometric.enabled} onValueChange={onToggleBiometric}')
  })
  it('the studio name opens the list only for a person with more than one', () => {
    expect(more).toContain('locations.length > 1 ? (')
    expect(more).toContain('onPress={pickLocation}')
  })
  it('More opens App settings, which is always reachable', () => {
    expect(more).toMatch(/onPress=\{\(\) => router\.push\('\/settings\/app'\)\}/)
  })
})
