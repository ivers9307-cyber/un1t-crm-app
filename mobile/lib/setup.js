// ONBOARD.6 — a new person's setup in the app: which screens wait for it, and
// what the list says. No native imports, so it is tested in Node. The rule for
// what is done and what is held back is the server's (src/lib/my-setup.js,
// through GET /api/me/setup); nothing here decides it again.

export const SETUP_HOME = '/setup'
const HOME = '/(tabs)'

// Their own work, open while the rest waits. The same list as the website's
// SETUP_KEEPS_OPEN (src/components/AppShell.jsx), and the phone's own location
// page. The rota is not on it.
export const OPEN_WHILE_HELD = [SETUP_HOME, '/location', '/contracts', '/policies', '/invoices', '/expenses', '/schedule/my-leave', '/schedule/time-off-new']
// The studio's invoices, which only share an address with a person's own.
const NOT_OPEN = ['/invoices/inbox', '/invoices/queue']

const under = (path, list) => list.some((p) => path === p || path.startsWith(`${p}/`))

/** @param {string[]} list  addresses; each keeps its sub-pages open too */
export const isKeptOpen = (pathname, list) => under(pathname || '/', list) && !under(pathname || '/', NOT_OPEN)

/** Must this screen give way to the setup? `segments`: expo-router's useSegments(). */
export function setupHolds({ setup, segments, pathname }) {
  if (setup?.locked !== true || segments?.[0] !== '(staff)' || segments[1] === '(auth)') return false
  return !isKeptOpen(pathname, OPEN_WHILE_HELD)
}

const NOTIFICATIONS = {
  granted: ['done', 'On'],
  denied: ['wait', 'Off. You can turn them on in your phone’s settings'],
}

const LOCATION = {
  on: ['done', 'Set to Always'],
  by_hand: ['done', 'You clock in by hand'],
  off: ['todo', 'Needed for your shifts'],
}

/**
 * The list as the app shows it: they have the app, so that step becomes its
 * notifications. `permission`: expo-notifications' status, or null when it is
 * not theirs to answer (their studio has them off, or it could not be read).
 * `location`: locationState(), null when nothing is asked of their phone.
 */
export function appSteps(setup, permission, location = null) {
  const steps = setup.steps.filter((s) => s.key !== 'app')
  // Asked for one step, they are shown that and nothing else (ONEASK.1).
  if (setup.hereBefore) return steps
  if (permission) {
    const [state, words] = NOTIFICATIONS[permission] || ['todo', 'Rota changes and messages']
    steps.push({ key: 'notifications', label: 'Notifications', state, words })
  }
  if (location) {
    const [state, words] = LOCATION[location]
    steps.push({ key: 'location', label: 'Location', state, words })
  }
  return steps
}

export const nextStep = (steps) => steps.find((s) => s.state === 'todo') || null

/** Where a step opens, or null when there is nothing to open yet. */
export function stepPath(step, setup) {
  if (step.key === 'contract') return setup.contractId ? `/contracts/${setup.contractId}` : null
  if (step.key === 'location') return '/location'
  return `${SETUP_HOME}/${step.key}`
}

/**
 * Where /setup leads somebody asked for one step (ONEASK.1): to it, or Home when
 * there is nothing left. Null for a new person, who has the list.
 */
export function oneStepPath(setup) {
  if (setup && !setup.hereBefore) return null
  const next = setup && nextStep(appSteps(setup, null))
  return next ? stepPath(next, setup) : HOME
}

/**
 * The step the reminder on the tabs names, or null. Never notifications or
 * location: the tabs, and the location page, ask about those.
 */
export const reminderStep = (setup) => (setup ? nextStep(appSteps(setup, null)) : null)

/** How many things on the list are still theirs to do, for its row on More. */
export const stepsLeft = (setup) => (setup ? appSteps(setup, null).filter((s) => s.state === 'todo').length : 0)

/** This policy, when they still have to agree to it. */
export const policyToAgree = (setup, slug) => setup?.policies.find((p) => p.slug === slug && !p.agreed_at) || null
