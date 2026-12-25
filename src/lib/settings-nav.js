// LOOK.7.1: what the frame around the settings pages needs from the tree: the
// groups this person sees, and which group each settings address belongs to.
// Server side only: it reads SETTINGS_TREE and hands the client plain data.
import { SETTINGS_TREE, visibleSettingsTree } from './settings-tree'

/** Addresses with no row of their own in the tree, by the group they sit in. */
const UNLISTED = {
  '/settings/locations': 'workspace',
  '/settings/shifts': 'workspace',
  '/settings/whatsapp-numbers': 'integrations',
  '/settings/integration-health': 'integrations',
  '/settings/integrations': 'integrations',
}

/** address -> group id, for every settings page. */
export function settingsPathGroups() {
  const paths = { ...UNLISTED }
  for (const group of SETTINGS_TREE) {
    for (const row of group.rows) {
      if (row.href?.startsWith('/settings/')) paths[row.href] = group.id
    }
  }
  return paths
}

/** The groups for the column on the left. Workspace always shows: it holds the studios. */
export function settingsNavGroups(user, hasPerm) {
  const groups = visibleSettingsTree(user, hasPerm).map(({ id, label }) => ({ id, label }))
  return groups.some((g) => g.id === 'workspace') ? groups : [{ id: 'workspace', label: 'Workspace' }, ...groups]
}
