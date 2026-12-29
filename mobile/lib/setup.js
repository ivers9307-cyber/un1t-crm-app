// ONBOARD.6 — a new person's setup in the app: which screens wait for it, and
// what the list says. No native imports, so it is tested in Node. The rule for
// what is done and what is held back is the server's (src/lib/my-setup.js,
// through GET /api/me/setup); nothing here decides it again.

export const SETUP_HOME = '/setup'

// Their own work, open while the rest waits. The same list as the website's
// SETUP_KEEPS_OPEN (src/components/AppShell.jsx). The rota is not on it.
const OPEN = [SETUP_HOME, '/contracts', '/policies', '/invoices', '/expenses', '/schedule/my-leave', '/schedule/time-off-new']
// The studio's invoices, which only share an address with a person's own.
const NOT_OPEN = ['/invoices/inbox', '/invoices/queue']

const under = (path, list) => list.some((p) => path === p || path.startsWith(`${p}/`))

/** Must this screen give way to the setup? `segments`: expo-router's useSegments(). */
export function setupHolds({ setup, segments, pathname }) {
  if (setup?.locked !== true || segments?.[0] !== '(staff)' || segments[1] === '(auth)') return false
  const path = pathname || '/'
  return !under(path, OPEN) || under(path, NOT_OPEN)
}

/**
 * Does the location screen wait? Setup comes first: a contract must be readable
 * without answering about location. Not known yet counts as "wait", and that
 * is over in seconds (SetupProvider gives up and answers).
 */
export function locationWaitsForSetup({ setup, loading, pathname }) {
  if (loading || setup?.locked) return true
  return !!setup && under(pathname || '/', [SETUP_HOME, '/contracts', '/policies'])
}

const NOTIFICATIONS = {
  granted: ['done', 'On'],
  denied: ['wait', 'Off. You can turn them on in your phone’s settings'],
}

/**
 * The list as the app shows it: they have the app, so that step becomes its
 * notifications. `permission`: expo-notifications' status, or null when it is
 * not theirs to answer (their studio has them off, or it could not be read).
 */
export function appSteps(setup, permission) {
  const steps = setup.steps.filter((s) => s.key !== 'app')
  if (!permission) return steps
  const [state, words] = NOTIFICATIONS[permission] || ['todo', 'Rota changes and messages']
  return [...steps, { key: 'notifications', label: 'Notifications', state, words }]
}

export const nextStep = (steps) => steps.find((s) => s.state === 'todo') || null

/** Where a step opens, or null when there is nothing to open yet. */
export function stepPath(step, setup) {
  if (step.key === 'contract') return setup.contractId ? `/contracts/${setup.contractId}` : null
  return `${SETUP_HOME}/${step.key}`
}

/** The step the reminder on the tabs names, or null. Never notifications: the tabs ask about those. */
export const reminderStep = (setup) => (setup ? nextStep(appSteps(setup, null)) : null)

/** This policy, when they still have to agree to it. */
export const policyToAgree = (setup, slug) => setup?.policies.find((p) => p.slug === slug && !p.agreed_at) || null
