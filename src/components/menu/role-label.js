const ROLE_LABELS = {
  master: 'Master',
  owner: 'Owner',
  manager: 'Manager',
  head_coach: 'Head coach',
  staff: 'Staff',
}

export const roleLabel = (role) => ROLE_LABELS[role] || role || ''
