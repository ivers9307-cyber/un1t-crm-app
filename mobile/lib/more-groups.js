// APPLOOK.2: which group an item of the More screen sits in, and its place
// there. Who sees an item is decided in more.jsx, never here.

const TOP = ['approvals', 'notifications', 'briefs']
const GROUPS = [
  { title: 'Sales and members', keys: ['whatsapp', 'contacts', 'pipeline', 'bookings', 'email', 'radar', 'ads', 'email-results'] },
  { title: 'Team and money', keys: ['schedule', 'staff', 'tasks', 'accounting', 'plan', 'setup', 'contracts', 'policies'] },
  { title: 'Operations', keys: ['studio', 'events', 'hyrox', 'reports', 'cars', 'features', 'impersonate'] },
]
// Shown on App settings (settings/app.jsx).
const SETTINGS = ['customise', 'widgets']
const PLACED = new Set([...TOP, ...GROUPS.flatMap((g) => g.keys), ...SETTINGS])

/**
 * An item with a key not named above goes at the end of Operations, so a new
 * one can never disappear. A group with nothing in it is left out.
 * @template {{ key: string }} T
 * @param {T[]} tiles
 * @returns {{ top: T[], groups: { title: string, items: T[] }[], settings: T[] }}
 */
export function groupMoreItems(tiles) {
  const pick = (keys) => keys.flatMap((key) => tiles.filter((t) => t.key === key))
  const groups = GROUPS.map(({ title, keys }) => ({ title, items: pick(keys) }))
  groups[groups.length - 1].items.push(...tiles.filter((t) => !PLACED.has(t.key)))
  return { top: pick(TOP), groups: groups.filter((g) => g.items.length > 0), settings: pick(SETTINGS) }
}
